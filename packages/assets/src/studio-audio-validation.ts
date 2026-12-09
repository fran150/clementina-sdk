// Studio v2 session validation is browser-safe and shares the portable audio contract.
import {isIntegerInRange} from '@clementina/core';
import type {InstrumentAsset, SongAsset, SoundAsset} from './types.js';

export type StudioInstrumentRecord = Omit<InstrumentAsset, 'format' | 'version'>;
export type StudioSoundRecord = Omit<SoundAsset, 'format' | 'version'>;
export type StudioSongRecord = Omit<SongAsset, 'format' | 'version' | 'stepsPerBeat'> & {stepsPerBeat: number};

const MAX_AUDIO_ASSETS = 255;
const MAX_INSTRUMENT_FRAMES = 8;
const FILTER_CUTOFF_MAX = 20000;
const MAX_SOUND_FRAMES = 600;
const MAX_SONG_STEPS = 4096;
const NOTE_COUNT = 96;
const MIN_BPM = 20, MAX_BPM = 400;
const PAN_MIN = -64, PAN_MAX = 63;
const MAX_FREQ = 0xFFFF;
const STEPS_PER_BEAT = [1, 2, 3, 4, 6, 8];
const VOICE_COUNT = 4;
const IDENTIFIER = /^[A-Za-z][A-Za-z0-9_]{0,31}$/;

/** Test an integer field against its inclusive bounds. */
function audioRange(value: unknown, min: number, max: number): boolean {
  return isIntegerInRange(value, min, max);
}

/**
 * A WAVEFORM value instruments and sound frames may use: waveform bits $08
 * sine, $10 triangle, $20 saw, $40 pulse and $80 noise, several of them
 * together combining as the SID's do; 0 is silent. Bits 0-2 are reserved.
 */
export function isAudioWaveform(value: unknown): boolean {
  return audioRange(value, 0, 0xF8) && ((value as number) & 0x07) === 0;
}

/** Reject missing or duplicate Studio identities and assembly names. */
function named(list: Array<{id: string; name: string}>, what: string): void {
  const ids = new Set<string>(), names = new Set<string>();
  for (const item of list) {
    if (!item || typeof item.id !== 'string' || !item.id.length || ids.has(item.id)) {
      throw Error(`${what} identities must be unique`);
    }
    ids.add(item.id);
    if (typeof item.name !== 'string' || !IDENTIFIER.test(item.name) || names.has(item.name.toUpperCase())) {
      throw Error(`${what} names must be unique assembly identifiers (1–32 characters)`);
    }
    names.add(item.name.toUpperCase());
  }
}

/** Test the four packed envelope nibbles. */
function envelope(value: {attack: number; decay: number; sustain: number; release: number}): boolean {
  return audioRange(value.attack, 0, 15) && audioRange(value.decay, 0, 15)
    && audioRange(value.sustain, 0, 15) && audioRange(value.release, 0, 15);
}

/** An optional flag is absent or a boolean. */
function flag(value: unknown): boolean {
  return value === undefined || typeof value === 'boolean';
}

/** Start frames: at most eight, each a waveform and a relative pitch or, fixed, a note. */
function startFrames(frames: unknown): boolean {
  if (frames === undefined) return true;
  return Array.isArray(frames) && frames.length <= MAX_INSTRUMENT_FRAMES && frames.every(frame =>
    frame && isAudioWaveform(frame.wave) && flag(frame.fixed)
    && (frame.fixed ? audioRange(frame.pitch, 0, NOTE_COUNT - 1) : audioRange(frame.pitch, -(NOTE_COUNT - 1), NOTE_COUNT - 1)));
}

/** A song's optional filter: cutoff in Hz, resonance, at least one MODE bit, and cutoff points in step order within the song. */
function songFilter(filter: unknown, length: number): boolean {
  if (filter === undefined) return true;
  const f = filter as {cutoff?: unknown; resonance?: unknown; mode?: unknown; sweep?: unknown};
  if (!f || !audioRange(f.cutoff, 0, FILTER_CUTOFF_MAX) || !audioRange(f.resonance, 0, 255) || !audioRange(f.mode, 1, 7)) return false;
  if (f.sweep === undefined) return true;
  if (!Array.isArray(f.sweep) || f.sweep.length > MAX_SONG_STEPS) return false;
  return f.sweep.every((point: {step?: unknown; cutoff?: unknown}, index: number, sweep: Array<{step: number}>) =>
    !!point && audioRange(point.step, index ? sweep[index - 1].step + 1 : 0, length - 1) && audioRange(point.cutoff, 0, FILTER_CUTOFF_MAX));
}

/** Validate Studio instrument records before conversion to portable assets. */
export function validateStudioInstruments(instruments: StudioInstrumentRecord[]): void {
  if (!Array.isArray(instruments) || instruments.length > MAX_AUDIO_ASSETS) {
    throw Error(`At most ${MAX_AUDIO_ASSETS} instruments are supported`);
  }
  named(instruments, 'Instrument');
  for (const instrument of instruments) {
    if (!isAudioWaveform(instrument.wave) || !audioRange(instrument.pulse, 0, 255)
      || !envelope(instrument) || !audioRange(instrument.volume, 0, 255)
      || !flag(instrument.sync) || !flag(instrument.ring) || !flag(instrument.filter) || !startFrames(instrument.frames)) {
      throw Error(`Invalid instrument "${instrument.name}"`);
    }
  }
}

/** Validate Studio songs, their voice timing, and instrument references. */
export function validateStudioSongs(songs: StudioSongRecord[], instruments: StudioInstrumentRecord[] = []): void {
  if (!Array.isArray(songs) || songs.length > MAX_AUDIO_ASSETS) {
    throw Error(`At most ${MAX_AUDIO_ASSETS} songs are supported`);
  }
  named(songs, 'Song');
  const instrumentIds = new Set(instruments.map(instrument => instrument.id));
  for (const song of songs) {
    if (!audioRange(song.bpm, MIN_BPM, MAX_BPM) || !STEPS_PER_BEAT.includes(song.stepsPerBeat)
      || !audioRange(song.beatsPerBar, 1, 16)) {
      throw Error(`Invalid tempo in "${song.name}"`);
    }
    if (!audioRange(song.length, 1, MAX_SONG_STEPS)) throw Error(`A song is 1 to ${MAX_SONG_STEPS} steps long`);
    if (!songFilter(song.filter, song.length)) throw Error(`Invalid filter in "${song.name}"`);
    if (song.loopStart !== undefined && !audioRange(song.loopStart, 0, song.length - 1)) {
      throw Error(`The loop in "${song.name}" starts outside the song`);
    }
    // An unused voice remains available for sound effects.
    if (!Array.isArray(song.voices) || song.voices.length !== VOICE_COUNT) {
      throw Error(`A song has exactly ${VOICE_COUNT} voices`);
    }
    for (const voice of song.voices) {
      if (!voice || !audioRange(voice.pan, PAN_MIN, PAN_MAX)
        || !Array.isArray(voice.notes) || voice.notes.length > MAX_SONG_STEPS) {
        throw Error(`Invalid voice in "${song.name}"`);
      }
      let end = 0;
      for (const note of voice.notes) {
        if (!note || !audioRange(note.step, 0, song.length - 1)
          || !audioRange(note.length, 1, song.length - note.step)
          || !audioRange(note.pitch, 0, NOTE_COUNT - 1)) {
          throw Error(`Invalid note in "${song.name}"`);
        }
        if (!instrumentIds.has(note.instrumentId)) {
          throw Error(`A note in "${song.name}" names an instrument that is not in the project`);
        }
        if (note.legato !== undefined && typeof note.legato !== 'boolean') {
          throw Error(`Invalid note in "${song.name}"`);
        }
        if (note.step < end) {
          throw Error(`Notes on one voice of "${song.name}" overlap or are out of order`);
        }
        end = note.step + note.length;
      }
    }
  }
}

/** Validate Studio sound effects and every frame's register values. */
export function validateStudioSounds(sounds: StudioSoundRecord[]): void {
  if (!Array.isArray(sounds) || sounds.length > MAX_AUDIO_ASSETS) {
    throw Error(`At most ${MAX_AUDIO_ASSETS} sounds are supported`);
  }
  named(sounds, 'Sound');
  for (const sound of sounds) {
    if (!envelope(sound) || !audioRange(sound.pan, PAN_MIN, PAN_MAX)) {
      throw Error(`Invalid sound "${sound.name}"`);
    }
    if (!Array.isArray(sound.frames) || sound.frames.length < 1 || sound.frames.length > MAX_SOUND_FRAMES) {
      throw Error(`A sound holds 1 to ${MAX_SOUND_FRAMES} frames`);
    }
    for (const frame of sound.frames) {
      if (!frame || !audioRange(frame.freq, 0, MAX_FREQ) || !audioRange(frame.volume, 0, 255)
        || !audioRange(frame.pulse, 0, 255) || !isAudioWaveform(frame.wave)
        || typeof frame.gate !== 'boolean') {
        throw Error(`Invalid frame in "${sound.name}"`);
      }
    }
  }
}
