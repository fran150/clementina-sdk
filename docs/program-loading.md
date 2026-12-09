# Program loading and BASIC bootstrap

## Builder card folder

Every build emits a standalone SD folder at `<outputDirectory>/sd`: tokenized
`BOOT.BAS`, the program (`<NAME>.BAS` for a BASIC program, `<NAME>.PRG` for
assembly), the palette and CHR files from `build.video`, and with `build.assets`
the configured asset folder (default `ASSETS`). `assets.inc`, `assets.s`, the
Clementina library's sources, `clementina.lib`, debug files and reports stay in
the parent output folder. Copy the **contents** of `sd` to the card, or mount it
in the emulator. From that directory, `RUN "BOOT.BAS"` loads and starts the
program. An asset game then loads its assets through the Clementina library.

`buildProject().value.sdRoot` is project-relative and is always
`<outputDirectory>/sd`. CLI `run`/`check`, SDK debug sessions and Studio mount
`resolve(projectRoot, build.sdRoot)`; load-plan paths are relative to that mount.
Load assembly games at `$1800` or higher so BRUN's resident loader survives: the
kernel, which holds the loader, ends below `$1600`, and `$1800` leaves some room.


The common Clementina entry point is a small BASIC bootstrap. It loads
generated assets into MIA RAM, loads any returning banked CPU images, and finally
hands control to the main machine-code image. This uses the ROM's filesystem and
loaders on hardware and in the emulator. A project with assembly and no BASIC
program gets this bootstrap. With a BASIC program, the PRG is `BLOAD`ed instead
and the bootstrap ends with `RUN "<NAME>.BAS"`, which loads the program in its
place and starts it (see [BASIC terminal step](#basic-terminal-step)).
See [program parts](project-format.md#program-parts).

Multiple assembly source files are a build concern. The assembler and linker
normally produce one logical PRG image. Code in several banks
(`build.assembly.banks`, see [code in several banks](project-format.md#code-in-several-banks))
links in the same pass but becomes one PRG per bank, which the bootstrap loads
into its bank with `BANK n:BLOAD` before the main image; separate PRGs are also
useful for banked data, overlays, or independently loaded modules. Portable project assets remain authoring
inputs. PRGs, raw MIA binaries, and the bootstrap are generated build outputs.

Each PRG step picks its bank with `BANK` first, and the final line uses `BRUN`:

```basic
10 MIALOAD "PALETTE.BIN",$00100
20 MIALOAD "TILES.BIN",$00200
30 BANK 1:BLOAD "BANK1.PRG"
40 BANK 0:BRUN "GAME.PRG"
```

`BANK n` picks the bank that `BLOAD` and `BRUN` load into from `$8000` up; the
bootstrap writes it only when it changes, and always before the first PRG.
`BRUN "GAME.PRG"` loads the PRG at its header address and jumps to its first
byte, or to `BRUN "GAME.PRG",run` when the entry point is elsewhere in the image.
It does not return to BASIC. A separate `BLOAD` followed by `SYS` is not the
standard takeover path: the ROM loads wherever the file says, so a returning load
at or above `$0400` may overwrite the kernel or the interpreter it returns to.
`SYS` remains appropriate for a machine-code subroutine that was loaded without
destroying BASIC and returns with `RTS`: below `$0400` (`$0280-$02F7` is free), in
banks 1-31, or in bank 0 above a lowered `MEMSIZ` (`POKE $3F,lo:POKE $40,hi:CLEAR`,
which a `memoryTop` step emits). Only a cold start sets `MEMSIZ`, so the lowered
value survives `LOAD`, `RUN` and `CLEAR`, and `LOAD` refuses a program that would
reach it.

## Portable load plan

`specs/schema/load-plan.schema.json` defines format version 1. `@clementina/basic`
exports its types and deterministic helpers:

```ts
import {
  checkLoadPlan,
  encodePrg,
  inspectPrg,
  renderBootstrapSource,
  type LoadPlan,
} from '@clementina/basic';

const plan: LoadPlan = {
  format: 'clementina-load-plan',
  version: 1,
  steps: [
    {kind: 'mia', path: 'PALETTE.BIN', address: 0x100, length: 256},
    {kind: 'prg', path: 'BANK1.PRG', loadAddress: 0x8000, bank: 1, length: 0x4000},
    {kind: 'prg', path: 'GAME.PRG', loadAddress: 0x6000, length: 8192, runAddress: 0x6000},
  ],
};

const source = renderBootstrapSource(plan);
const file = encodePrg(linkedBytes, 0x6000);
const info = inspectPrg(file);
```

Steps execute in array order. An assembly plan ends with exactly one PRG step
containing `runAddress`; no later step could execute because the kernel jumps away
permanently. A BASIC plan ends with the `basic` step described below.
A PRG file holds only its 2-byte load address; a step's `bank` (0-31, 0 when left
out) is the one `BANK` picks before loading it, for the bytes from `$8000` up.
Returning PRG steps normally use `$8000-$BFFF` with a bank 1-31, which BASIC never
touches, or bank-0 RAM above an earlier `memoryTop` step. The ROM loads a returning
PRG anywhere, so the check only warns (`load.prg.return`) about any other returning
unbanked or bank-0 step: below `$0400` is
system zero page, stack, input buffers and kernel variables, and from `$0400` up
through bank 0 the load may overwrite the kernel or BASIC unless the program lowered
`MEMSIZ`. The terminal image may be unbanked or banked, in any bank 0-31. Payload
bounds account for the loader's automatic advance across extended-RAM banks.

MIA steps name the exact file length and must fit in the physical 256 KiB MIA RAM.
`MIALOAD` always loads the whole file, so the length is only checked, not emitted.
Paths are relative portable paths
inside the mounted build output and cannot contain traversal, quotes, backslashes,
or control characters. Generated lines must fit the ROM's 80-character input limit.
The SDK caps a plan at 6,399 steps so its line numbers, emitted in increments of
10, remain within the ROM BASIC line-number parser's range.

SD/FS state permanently occupies MIA RAM `$13000-$13BFF` (see
`docs/architecture/storage.md`). A `mia` step that overlaps that range gets a
`load.mia.reserved` warning: MIA loads it over the state that later file
commands, including the rest of the plan, rely on. Nothing else has a default
claim on that range: sequencer tracks have no default address (see
`docs/architecture/audio.md`).

## Memory top step

`{kind: 'memoryTop', address}` lowers BASIC's `MEMSIZ` to `address` (`$1600` to
`$C000`) with `POKE $3F,lo:POKE $40,hi:CLEAR`. A plan may have one. A returning
bank-0 PRG step that lies wholly from `address` to `$BFFF` does not warn.
`build.basic.memoryTop` puts this step first, after an audio version step and a speed step.

## Speed step

`{kind: 'speed', hz}` sets the CPU clock to `hz` (1 to 8,000,000) by writing
MIA's `CFG_SPEED_L`, `_M` and `_H` fields through `CFG_SELECT` (`$FFE2`) and
`CFG_PORT` (`$FFE3`). The six POKEs don't fit one 80-character line, so the
step takes two:

```basic
POKE $FFE2,$20:POKE $FFE3,$80:POKE $FFE2,$21:POKE $FFE3,$84
POKE $FFE2,$22:POKE $FFE3,$1E
```

Writing `CFG_SPEED_H` commits the change, so the rest of the plan and the
program run at the new speed, on the board and in the emulator, whose pacing
follows MIA's speed. A plan may have one. A `target.phi2Hz` other than
1,200,000 puts this step first, after an audio version step; the default speed adds no step.

## Audio version step

`{kind: 'audioVersion', version}` stops the loader when MIA's audio layout,
the `VERSION` byte at `$12000` (`docs/architecture/audio.md`), is older than
`version`:

```basic
IF MPEEK(73728)<3 THEN PRINT "THIS NEEDS NEWER MIA FIRMWARE.":END
```

Older firmware reads the waveform numbers of songs and sounds as other
waveforms, so without it a program would play wrong sounds without a word.
The address is decimal because older ROMs read no hex. A plan may have one.
A build whose `build.assets.include` has a song or a sound puts this step
first, with the layout the SDK builds for (`AUDIO_LAYOUT_VERSION` in
`@clementina/assets`); `PlaySong` and `PlaySound` also fail with
`CL_ERR_AUDIO` on an older layout (`docs/gamedev/library.md`). A BASIC program
needs no check: older firmware carries an older ROM, whose `WAVE` refuses the
new waveform numbers.

In a numbered bootstrap (`boot.cbas`, `BOOT.BAS`) the speed, memory top and
audio version steps get a short `REM` line before them, `REM SET CPU SPEED`,
`REM MOVE BASIC MEMORY TOP` and `REM CHECK THE MIA FIRMWARE`, so the loader
reads without the memory map. Direct launches leave them out.

## BASIC terminal step

A plan may instead end with one `basic` step naming the compiled program file
(the raw `SAVE`/`LOAD` format from [BASIC tooling](basic-tooling.md), not a PRG):

```ts
const plan: LoadPlan = {
  format: 'clementina-load-plan',
  version: 1,
  steps: [
    {kind: 'mia', path: 'PALETTE.BIN', address: 0x100, length: 256},
    {kind: 'basic', path: 'GAME.BAS', length: 512},
  ],
};
```

A `basic` step is a terminal step like a returning-forbidden `prg` step with
`runAddress`; only one terminal step is allowed and it must be last.
`checkLoadPlanLaunch`/`renderLoadPlanLaunch` render this as `mode: 'direct'`:
every preceding step becomes the same `MIALOAD`/`BLOAD` command issued directly
(not through a numbered bootstrap), followed by `LOAD "GAME.BAS"` and `RUN`
(`BANK 0:LOAD "GAME.BAS"` when an earlier step picked another bank). An
assembly plan (ending in a `prg` step with `runAddress`) instead renders `mode: 'numbered'`:
a temporary numbered bootstrap program, executed with `RUN`. Both modes share the
same `startCommand: 'RUN'`.

Every plan also renders as a numbered bootstrap, tokenized as `BOOT.BAS` on the
card and as text in `boot.cbas`. In it, a BASIC plan's last line is
`RUN "GAME.BAS"`: ROM `RUN "path"` loads the program in place of the bootstrap
and starts it, keeping MEMSIZ and anything `BLOAD`ed above it. So
`RUN "BOOT.BAS"` starts any project, on hardware and in the emulator.

## Emulator launch

Start the Go automation server with the generated output mounted as its SD root:

```sh
clementina-automation -sd build/sd
```

The path must be an existing directory. The server still binds only to loopback.
The SDK can then exercise the real ROM editor, tokenizer, MIA filesystem, `MIALOAD`,
`BANK` and `BRUN` path:

```ts
await client.addBreakpoint(0x6000);
await client.launchLoadPlan(plan);
```

`launchBoot()` instead resets, boots and types `RUN "BOOT.BAS"`, the way a
person starts the card; CLI `run`, `check` and the MCP server use it. Debug
sessions use `launchLoadPlan`, so the bootstrap's own line numbers can't trip
breakpoints on the program's lines.

`launchLoadPlan` resets the machine, advances a bounded boot budget, enters each
line from `renderLoadPlanLaunch` (numbered bootstrap lines for an assembly plan,
direct load/setup commands for a BASIC plan) through the text FIFO, and enters
`RUN`. It uses bounded cycle budgets while entering lines; these are test/tooling
budgets rather than a prompt-readiness protocol. The final `run` is asynchronous
and honors address breakpoints. Poll `state()` or pause explicitly as described in
`docs/emulator-automation.md`.
The default per-line processing budget is 1,000,000 cycles so a preceding ROM
filesystem command can complete before the next line is entered. Callers can
override it with `inputCycles` for a particular emulator test.

The SDK deliberately sends generated source through the ROM tokenizer rather than
implementing a second one. For standalone BASIC programs outside a load plan,
`@clementina/basic` can also directly emit and inspect the raw binary form consumed
by ROM `LOAD`; see [BASIC tooling](basic-tooling.md).

`@clementina/build` validates a portable project and combines its parts into one
load plan: the `memoryTop` step, explicit video and asset placements, the
`build.assembly` PRG from ca65/ld65, and the `program.entry` program compiled
through `@clementina/basic`. It emits `load-plan.json` alongside the generated
files. CLI `build` calls that API. CLI `run` then mounts the build's SD root
through the Node emulator lifecycle and passes this same plan to `launchLoadPlan`,
whatever parts the project has.
