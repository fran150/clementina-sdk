# Audio architecture

MIA provides a four-voice stereo PWM PSG. It mixes at 48 kHz on a 24 kHz
tick: register writes, the sequencer and the envelopes step once per tick.

- frequency: unsigned 12.4 fixed-point Hz
- waveforms: sine, triangle, saw, pulse and noise, one bit each, that
  combine
- hard sync and ring modulation from another voice (`MOD_SOURCE`)
- a SID-style filter: low-, band- and high-pass, cutoff in Hz, resonance,
  per-voice routing
- pan: -64..63
- per-voice volume: 0..255
- master volume: 0..15
- live audio state: `$12000-$1205F` (layout version 3)
- voice records: 16 bytes; the filter block: 16 bytes at `$12050`

Commands:

- `$60` enable
- `$61` stop
- `$62` reset
- `$63` sequencer load
- `$64` sequencer start
- `$65` sequencer stop
- `$66` voice take
- `$67` voice release
- `$68`-`$6B` sequencer set base, voice 0-3 (24-bit little-endian address)

Audio indexes are `$E6-$EB`, the direct sequencer-status indexes `$EC-$EF`
and the filter's `$F0` (`specs/mia-indexes.json`).

## Waveforms, modulation and the filter (layout 3)

`WAVEFORM` is one bit per waveform: `$08` sine and, in bits 4-7 where the SID's
control register has them, `$10` triangle, `$20` saw, `$40` pulse (high from
`PULSE_WIDTH` on) and `$80` noise, the SID's 23-bit noise generator clocked 16
times a cycle. Several together sound the AND of their outputs, as the SID's
combined waveforms do, approximately. `$00`, or any value with bit 0, 1 or 2
set (`MIA_AUDIO_WAVEFORM_RESERVED`), is silent.

`CONTROL` bit 2 (`SYNC`) restarts a voice's phase each time its `MOD_SOURCE`
voice's phase reaches half way; bit 3 (`RING`) inverts its triangle while the
`MOD_SOURCE` voice is in the upper half of its cycle. `MOD_SOURCE` (voice
offset `$0C`) is the previous voice after reset, voice 3 for voice 0.

The filter block at `$12050` (index `$F0`) holds `CUTOFF` (16-bit Hz, up to
20,000), `RESONANCE` (0-255: Q 0.71 to 4), `MODE` (bits for low-, band- and
high-pass, summed) and `ROUTE` (bit v sends voice v through it). Routed voices
go through one 12 dB/octave state-variable filter after panning, in integer
arithmetic that the emulator reproduces sample for sample; a routed voice is
silent while `MODE` is 0. To play SID registers, `MOD_SOURCE` makes voice 0
follow voice 2 as the SID's voice 1 follows voice 3, and the SID's 11-bit
cutoff is about `30 + 5.8 x value` Hz by its data sheet.


## Background sequencer

Each voice has a compact event stream played by MIA inside the audio engine.
Durations are 24-bit little-endian counts of 24 kHz ticks, resolved before
playback. A NOTE, TIE or REST lasts exactly its encoded duration, counting the
tick that decodes it; a duration of 0 still takes that one tick. The SDK song
compiler writes the desired tick count. (`AUDIO_SAMPLE_RATE` in
`@clementina/assets` is this tick rate.) The opcode layout is documented in the
MIA repository (`docs/audio-sequencer.md`); `specs/audio.json` records the
current SDK tooling contract.

Every NOTE starts a new note: it drops the gate and raises it again, so the
envelope restarts from its attack even straight after another NOTE. A TIE
changes the frequency of the note that is sounding and nothing else, for ties,
legato and pitch slides; with the voice released it starts a note like NOTE.
The song compiler writes a TIE for a legato note and for the part of a note
that carries on past the loop start. An instrument's start frames become a
SET_WAVE and 1/60 s of NOTE or TIE each, then a TIE in its own waveform.

`SET_MOD` (`$0A`: flags, source) sets one voice's `SYNC` and `RING` (flags bits
2-3, `CONTROL`'s places), its filter routing (bit 4, `MIA_SEQ_MOD_FILTER`) and
`MOD_SOURCE`, leaving the gate alone. `SET_FILTER` (`$0B`: cutoff, resonance,
mode) sets the shared filter. The song compiler sends `SET_MOD` with each
instrument on a voice whose instruments use sync, ring or the filter, from the
previous voice, and the song's filter at the first voice's start and loop
start when any note goes through it. A song's cutoff lane (`filter.sweep`)
adds a `SET_FILTER` at each point and, while the cutoff glides between two,
at most every 1/60 s once it has moved 1/32 octave. That voice's note or rest
is split there, the note carrying on as a `TIE`, so its note index counts the
pieces.

A track has no declared length and no header: it is opcode bytes at a
per-voice `track_base`, decoded live until an `END`, an unrecognized opcode,
or a cursor past the top of MIA RAM. There is no per-track size limit.
A voice has no track until `AUDIO_SEQ_SET_BASE0-3` (`$68`-`$6B`) sets its
`track_base`, which can be anywhere in MIA RAM. Boot and `AUDIO_RESET` forget
every base and clear no MIA RAM, and `AUDIO_SEQ_START` leaves a voice without a
base stopped. The caller is responsible for avoiding the video sync region,
input/clock state, the audio register block, SD/FS state
(`$13000-$13BFF`, see `docs/architecture/storage.md`), and other voices'
tracks — the SDK does not allocate or check this beyond warning about a
load-plan MIA step that overlaps SD/FS state (see `docs/program-loading.md`).
Looping is expressed with a self-relative `JUMP` opcode rather than a header
`LOOP` field, so a track's internal jumps are invariant under relocation.

Per-voice `SEQ_NOTE_INDEX` (offsets `$09-$0A` of the 16-byte voice record) and
`SEQ_STATUS` (offset `$0B`) back the BASIC `CUE`/`PLAYING` functions and are
also exposed directly through indexes `$EC-$EF`.
