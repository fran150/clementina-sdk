// MIA audio: the song compiler and the sound-effect register writes, held to
// clementina-mia's audio.c sample for sample by Clementina Studio's firmware
// cross-check. Studio plays them in its editors through the package's
// "./audio" export. This module and its Studio validator re-export have no
// platform-specific runtime dependencies. Structural parameter types let both
// Studio records and portable assets use the same compiler.
import type {InstrumentAsset, SongAsset, SongFilter, SongNote, SongVoice, SoundAsset, SoundFrame} from './types.js';

/** MIA's sequencer tick rate: song positions and NOTE/TIE/REST durations count these. MIA mixes 2 output samples per tick, at 48 kHz. */
export const AUDIO_SAMPLE_RATE = 24000;
export const AUDIO_VOICE_COUNT = 4;
/** The MIA audio layout songs and sounds are built for: the header's VERSION byte (specs/audio.json layoutVersion). */
export const AUDIO_LAYOUT_VERSION = 3;
/** Sequencer opcodes (clementina-mia docs/audio-sequencer.md). */
export const SEQ_OP = {END: 0, NOTE: 1, REST: 2, SET_WAVE: 3, SET_ADSR: 4, SET_PAN: 5, SET_VOL: 6, SET_PULSE: 7, JUMP: 8, TIE: 9, SET_MOD: 10, SET_FILTER: 11} as const;
/** SET_MOD's flags bit that routes the voice through the filter (SYNC and RING use CONTROL's bits). */
export const SEQ_MOD_FILTER = 16;
/** Offsets in one 16-byte voice record. */
export const VOICE_REG = {FREQ_L: 0, FREQ_H: 1, PULSE_WIDTH: 2, ATTACK_DECAY: 3, SUSTAIN_RELEASE: 4, WAVEFORM: 5, PAN: 6, CONTROL: 7, VOLUME: 8, MOD_SOURCE: 12} as const;
export const VOICE_CONTROL_GATE = 1, VOICE_CONTROL_RESET_PHASE = 2, VOICE_CONTROL_SYNC = 4, VOICE_CONTROL_RING = 8;
/** Offsets in the filter block, which follows the four voice records ($12050). */
export const FILTER_REG = {CUTOFF_L: 0, CUTOFF_H: 1, RESONANCE: 2, MODE: 3, ROUTE: 4} as const;
export const FILTER_MODE_LOW_PASS = 1, FILTER_MODE_BAND_PASS = 2, FILTER_MODE_HIGH_PASS = 4, FILTER_CUTOFF_MAX = 20000;
const MAX_FREQ = 0xFFFF, MAX_EVENT_SAMPLES = 0xFFFFFF, TOP_NOTE = 95;
/** An instrument's start frame lasts 1/60 s, in sequencer ticks. */
export const INSTRUMENT_FRAME_SAMPLES = AUDIO_SAMPLE_RATE / 60;
export const MAX_INSTRUMENT_FRAMES = 8;
/** The filter a song sets when it has filtered instruments but no filter of its own. */
export const DEFAULT_SONG_FILTER: SongFilter = {cutoff: 2000, resonance: 0, mode: FILTER_MODE_LOW_PASS};

export type InstrumentData = Pick<InstrumentAsset, 'id' | 'wave' | 'pulse' | 'attack' | 'decay' | 'sustain' | 'release' | 'volume' | 'sync' | 'ring' | 'filter' | 'frames'>;
export type SongData = Pick<SongAsset, 'bpm' | 'length' | 'loopStart' | 'voices' | 'filter'> & {stepsPerBeat: number};
export type SoundData = Pick<SoundAsset, 'attack' | 'decay' | 'sustain' | 'release' | 'pan' | 'frames'>;

/** The frequency register value (Hz x 16) of a semitone, equal temperament with A4 = 440 Hz. */
export function noteFrequency(note: number): number {
  return Math.min(MAX_FREQ, Math.max(0, Math.round(440 * 2 ** ((note - 57) / 12) * 16)));
}

/** The sample a step starts on. Rounding each boundary, not each duration, keeps every voice on the same clock. */
export function stepSample(song: Pick<SongData, 'bpm' | 'stepsPerBeat'>, step: number): number {
  return Math.round(step * AUDIO_SAMPLE_RATE * 60 / (song.bpm * song.stepsPerBeat));
}

export interface CompiledVoice {
  /** The track, as it would be written at the voice's track_base. */
  bytes: Uint8Array;
  /** Offset of the byte the song's closing JUMP returns to, or null when it ends. */
  loop: number | null;
  notes: number;
}
export interface CompiledSong {
  /** One per MIA voice; null where the song leaves the voice free. */
  voices: Array<CompiledVoice | null>;
  samples: number;
  loopSample: number | null;
}

/**
 * A song as four sequencer tracks. Per voice, in time order: a SET_PAN, then
 * for each note the SET_* opcodes its instrument changes and the note; RESTs
 * fill the gaps; a JUMP back to the loop start, or END.
 *
 * A note is a NOTE, which starts it with its own attack. A legato note, and
 * the part of a note that carries on past the loop start, is a TIE instead:
 * it changes the pitch of the note that is sounding without a new attack, or
 * starts its own when the voice is released. An instrument's start frames
 * play first, each a SET_WAVE and 1/60 s of NOTE or TIE, then a TIE at the
 * note's pitch carries on in the instrument's own waveform.
 *
 * A voice whose notes use sync, ring or the filter gets a SET_MOD with each
 * instrument, its source the previous voice. When any note goes through the
 * filter, the first voice with notes sets the song's filter (SET_FILTER) at
 * its start and its loop start, and as the cutoff lane changes it
 * (filterEvents): a note or rest there is split, the note going on as a TIE,
 * so that voice's note index counts the pieces.
 */
export function compileSong(song: SongData, instruments: readonly InstrumentData[]): CompiledSong {
  const byId = new Map(instruments.map(instrument => [instrument.id, instrument]));
  /** Resolve a step to its shared rounded sample boundary. */
  const at = (step: number): number => stepSample(song, step);
  const end = at(song.length);
  const loop = song.loopStart;
  const filtered = song.voices.some(voice => voice.notes.some(note => byId.get(note.instrumentId)?.filter));
  const filterVoice = filtered ? song.voices.findIndex(voice => voice.notes.length) : -1;
  const filter = song.filter ?? DEFAULT_SONG_FILTER;
  const events = filtered ? filterEvents(song, filter, at) : [];
  const voices = song.voices.map((voice, index) => voice.notes.length
    ? compileVoice(voice, index, byId, at, song.length, loop, index === filterVoice ? {filter, events} : null)
    : null);
  return {voices, samples: end, loopSample: loop === undefined ? null : at(loop)};
}

/** The lowest cutoff a glide is reckoned from: the log scale it follows has no 0. */
const GLIDE_FLOOR_HZ = 20;
/** How far a glide moves the cutoff before it is set again: 1/32 octave. */
const GLIDE_STEP = Math.LN2 / 32;

/** A SET_FILTER at `sample` to `cutoff`; `loop` marks the one at the loop start. */
type FilterEvent = {sample: number; cutoff: number; loop?: boolean};

/**
 * When the song's cutoff is set: at the start, at the loop start, at each
 * point of the cutoff lane, and while it glides from one point to the next -
 * on a log scale, as a sweep is heard - at most every 1/60 s, once it has
 * moved 1/32 octave. Without points: the start and the loop start.
 */
function filterEvents(song: SongData, filter: SongFilter, at: (step: number) => number): FilterEvent[] {
  const end = at(song.length);
  const points = (filter.sweep ?? []).filter(point => point.step < song.length)
    .map(point => ({sample: at(point.step), cutoff: point.cutoff}));
  const cutoffAt = (sample: number): number => {
    const next = points.findIndex(point => point.sample > sample);
    if (next === 0 || !points.length) return filter.cutoff;
    const from = points[next === -1 ? points.length - 1 : next - 1];
    if (next === -1 || from.sample === sample) return from.cutoff;
    const to = points[next], t = (sample - from.sample) / (to.sample - from.sample);
    const low = Math.log(Math.max(from.cutoff, GLIDE_FLOOR_HZ)), high = Math.log(Math.max(to.cutoff, GLIDE_FLOOR_HZ));
    return Math.round(Math.exp(low + (high - low) * t));
  };
  const loopSample = song.loopStart === undefined ? -1 : at(song.loopStart);
  const forced = new Set([0, loopSample, ...points.map(point => point.sample)]);
  const times = new Set(forced);
  for (let k = 1; k < points.length; k++) {
    for (let sample = points[k - 1].sample + INSTRUMENT_FRAME_SAMPLES; sample < points[k].sample; sample += INSTRUMENT_FRAME_SAMPLES) times.add(sample);
  }
  const events: FilterEvent[] = [];
  let last = -1;
  for (const sample of [...times].filter(sample => sample >= 0 && sample < end).sort((a, b) => a - b)) {
    const cutoff = cutoffAt(sample);
    if (!forced.has(sample) && (cutoff === last
      || Math.abs(Math.log(Math.max(cutoff, GLIDE_FLOOR_HZ) / Math.max(last, GLIDE_FLOOR_HZ))) < GLIDE_STEP)) continue;
    // A loop at the start sets it twice, before the loop start and after it.
    if (sample === loopSample && !sample) events.push({sample, cutoff});
    events.push(sample === loopSample ? {sample, cutoff, loop: true} : {sample, cutoff});
    last = cutoff;
  }
  return events;
}

/** An instrument's SET_MOD flags: SYNC and RING in CONTROL's bits, and the filter's. */
function modFlags(instrument: InstrumentData | undefined): number {
  return instrument ? (instrument.sync ? VOICE_CONTROL_SYNC : 0) | (instrument.ring ? VOICE_CONTROL_RING : 0) | (instrument.filter ? SEQ_MOD_FILTER : 0) : 0;
}

type Segment = {from: number; to: number; note?: SongNote; continued?: boolean};

/** Fill note gaps with rests and split a note or rest at the loop boundary. */
function voiceSegments(voice: SongVoice, length: number, loop: number | undefined): {segments: Segment[]; loopSegment: number} {
  const segments: Segment[] = [];
  let cursor = 0;
  for (const note of voice.notes) {
    if (note.step > cursor) segments.push({from: cursor, to: note.step});
    segments.push({from: note.step, to: note.step + note.length, note});
    cursor = note.step + note.length;
  }
  if (cursor < length) segments.push({from: cursor, to: length});
  let loopSegment = 0;
  if (loop !== undefined) {
    const crossing = segments.findIndex(segment => segment.from < loop && segment.to > loop);
    if (crossing >= 0) segments.splice(crossing, 1, {...segments[crossing], to: loop}, {...segments[crossing], from: loop, continued: true});
    loopSegment = segments.findIndex(segment => segment.from >= loop);
  }
  return {segments, loopSegment};
}

/** Append a signed or unsigned 24-bit value in little-endian order. */
function append24(output: number[], value: number): void {
  output.push(value & 255, (value >> 8) & 255, (value >> 16) & 255);
}

/**
 * Append timed NOTE, TIE or REST records, splitting durations above the 24-bit
 * field. A split NOTE carries on as TIEs, so it keeps its one attack.
 */
function appendTimedEvent(output: number[], opcode: typeof SEQ_OP.NOTE | typeof SEQ_OP.TIE | typeof SEQ_OP.REST, samples: number, frequency = 0): void {
  for (; samples > 0; samples -= MAX_EVENT_SAMPLES) {
    output.push(opcode);
    if (opcode !== SEQ_OP.REST) output.push(frequency & 255, frequency >> 8);
    // An event lasts exactly its encoded duration, the decoding tick included.
    append24(output, Math.min(samples, MAX_EVENT_SAMPLES));
    if (opcode === SEQ_OP.NOTE) opcode = SEQ_OP.TIE;
  }
}

/**
 * Compile one voice to a relocatable sequencer opcode stream. The voice that
 * carries the song's filter gets its SET_FILTERs, `events` in time order.
 */
function compileVoice(voice: SongVoice, index: number, byId: Map<string, InstrumentData>, at: (step: number) => number, length: number, loop: number | undefined, filtering: {filter: SongFilter; events: FilterEvent[]} | null): CompiledVoice {
  const {segments, loopSegment} = voiceSegments(voice, length, loop);
  // Only a voice that uses them sends SET_MOD, from the previous voice.
  const modSource = voice.notes.some(note => modFlags(byId.get(note.instrumentId))) ? (index + AUDIO_VOICE_COUNT - 1) % AUDIO_VOICE_COUNT : null;

  const out: number[] = [];
  const events = filtering?.events ?? [];
  let next = 0, now = 0;
  const setFilter = (event: FilterEvent): void => {
    const {resonance, mode} = filtering!.filter;
    out.push(SEQ_OP.SET_FILTER, event.cutoff & 255, event.cutoff >> 8, resonance, mode);
  };
  /** Sends the SET_FILTERs due by `now`, up to the loop start's, which the loop start sends. */
  const flush = (): void => {
    for (; next < events.length && events[next].sample <= now && !events[next].loop; next++) setFilter(events[next]);
  };
  /** A NOTE, TIE or REST, split where a SET_FILTER falls inside it: a note goes on as a TIE. */
  const timed = (opcode: typeof SEQ_OP.NOTE | typeof SEQ_OP.TIE | typeof SEQ_OP.REST, samples: number, frequency = 0): void => {
    flush();
    while (samples > 0) {
      const event = events[next];
      const part = event && !event.loop && event.sample < now + samples ? event.sample - now : samples;
      appendTimedEvent(out, opcode, part, frequency);
      now += part;
      samples -= part;
      flush();
      if (opcode === SEQ_OP.NOTE) opcode = SEQ_OP.TIE;
    }
  };
  out.push(SEQ_OP.SET_PAN, voice.pan & 255);
  flush();
  // What the voice holds, as far as the track knows. No setting is known at
  // the start - a sound effect may have changed any of them - nor where
  // playback arrives from two places, the loop start. The gate counts as
  // released at the start, so a legato first note starts fresh instead of
  // continuing whatever an effect left sounding. At the loop start it is
  // unknown: a TIE there continues a sounding note or starts its own.
  let state: Record<string, number> = {};
  let gate: boolean | undefined = false;
  let loopOffset: number | null = null;
  let notes = 0;
  /** Send a setting unless the voice already has it. */
  const set = (setting: string, opcode: number, values: number[]): void => {
    const value = values[0] * 65536 + (values[1] ?? 0) * 256 + (values[2] ?? 0);
    if (state[setting] === value) return;
    state[setting] = value;
    out.push(opcode, ...values);
  };
  segments.forEach((segment, position) => {
    if (loop !== undefined && position === loopSegment) {
      loopOffset = out.length;
      state = {};
      gate = undefined;
      if (events[next]?.loop) setFilter(events[next++]);
    }
    const samples = at(segment.to) - at(segment.from);
    if (!segment.note) {
      timed(SEQ_OP.REST, samples);
      gate = false;
      return;
    }
    const note = segment.note;
    const instrument = byId.get(note.instrumentId);
    const tie = (segment.continued || note.legato) && gate !== false;
    // A note that carries on another plays no start frames.
    const frames = !tie && instrument?.frames?.length ? instrument.frames : [];
    if (instrument) for (const [setting, opcode, ...values] of instrumentOps(instrument, modSource)) {
      if (!(setting === 'wave' && frames.length)) set(setting, opcode, values);
    }
    let left = samples;
    frames.forEach((frame, k) => {
      if (left <= 0) return;
      const pitch = frame.fixed ? frame.pitch : Math.min(TOP_NOTE, Math.max(0, note.pitch + frame.pitch));
      const frameSamples = Math.min(INSTRUMENT_FRAME_SAMPLES, left);
      set('wave', SEQ_OP.SET_WAVE, [frame.wave]);
      timed(k ? SEQ_OP.TIE : SEQ_OP.NOTE, frameSamples, noteFrequency(pitch));
      left -= frameSamples;
    });
    if (left > 0) {
      if (frames.length) set('wave', SEQ_OP.SET_WAVE, [instrument!.wave]);
      timed(tie || frames.length ? SEQ_OP.TIE : SEQ_OP.NOTE, left, noteFrequency(note.pitch));
    }
    gate = true;
    if (!segment.continued) notes++;
  });
  if (loopOffset !== null) {
    out.push(SEQ_OP.JUMP);
    append24(out, loopOffset - (out.length + 3));
  } else {
    out.push(SEQ_OP.END);
  }
  return {bytes: Uint8Array.from(out), loop: loopOffset, notes};
}

/** The SET_* opcodes that put an instrument on a voice; SET_MOD only with a source. */
function instrumentOps(instrument: InstrumentData, modSource: number | null): Array<[string, number, ...number[]]> {
  const ops: Array<[string, number, ...number[]]> = [
    ['wave', SEQ_OP.SET_WAVE, instrument.wave],
    ['adsr', SEQ_OP.SET_ADSR, instrument.attack << 4 | instrument.decay, instrument.sustain << 4 | instrument.release],
    ['pulse', SEQ_OP.SET_PULSE, instrument.pulse],
    ['volume', SEQ_OP.SET_VOL, instrument.volume],
  ];
  if (modSource !== null) ops.push(['mod', SEQ_OP.SET_MOD, modFlags(instrument), modSource]);
  return ops;
}

/**
 * The register writes a sound makes, per frame, as a program driving a
 * voice it has taken (VTAKE) writes them: the whole record on the first
 * frame, then only what changes. Gating on also resets the phase, as the
 * ROM's NOTE does. The entry after the last frame releases the gate.
 */
export function soundWrites(sound: SoundData): Array<Array<[number, number]>> {
  const output: Array<Array<[number, number]>> = [];
  let previous: SoundFrame | null = null;
  for (const frame of sound.frames) {
    const writes: Array<[number, number]> = [];
    if (!previous || previous.freq !== frame.freq) writes.push([VOICE_REG.FREQ_L, frame.freq & 255], [VOICE_REG.FREQ_H, frame.freq >> 8]);
    if (!previous || previous.pulse !== frame.pulse) writes.push([VOICE_REG.PULSE_WIDTH, frame.pulse]);
    if (!previous) writes.push([VOICE_REG.ATTACK_DECAY, sound.attack << 4 | sound.decay], [VOICE_REG.SUSTAIN_RELEASE, sound.sustain << 4 | sound.release]);
    if (!previous || previous.wave !== frame.wave) writes.push([VOICE_REG.WAVEFORM, frame.wave]);
    if (!previous) writes.push([VOICE_REG.PAN, sound.pan & 255]);
    if (!previous || previous.volume !== frame.volume) writes.push([VOICE_REG.VOLUME, frame.volume]);
    if (!previous || previous.gate !== frame.gate) writes.push([VOICE_REG.CONTROL, frame.gate ? VOICE_CONTROL_GATE | VOICE_CONTROL_RESET_PHASE : 0]);
    output.push(writes);
    previous = frame;
  }
  output.push(previous?.gate ? [[VOICE_REG.CONTROL, 0]] : []);
  return output;
}

export {isAudioWaveform, validateStudioInstruments, validateStudioSongs, validateStudioSounds} from './studio-audio-validation.js';
export type {StudioInstrumentRecord, StudioSongRecord, StudioSoundRecord} from './studio-audio-validation.js';
