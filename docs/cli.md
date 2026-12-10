# Clementina CLI

Build the SDK with `npm ci && npm run build`, then run `npx clementina --help`
from this workspace (or `node packages/cli/bin/clementina.mjs --help`).

## Standalone executable

The CLI also ships as a single-file executable that needs no Node.js install.
Tagged releases attach `clementina-linux-x64`, `clementina-linux-arm64`,
`clementina-darwin-x64`, `clementina-darwin-arm64`, and
`clementina-windows-x64.exe` with a `SHA256SUMS` file. Download the one for your
platform, rename it to `clementina` (or `clementina.exe`), make it executable,
and put it on `PATH`. It runs every command below; `build` and `run` still need
cc65 and the emulator automation executable, exactly as from a checkout.
macOS may quarantine a downloaded file; clear that with
`xattr -d com.apple.quarantine clementina`.

To build the executables locally, install [Bun](https://bun.sh) and run
`npm run build:binaries`. Bun compiles the built CLI together with its own
runtime for every target from one machine; outputs go to `dist/bin/`. Pass
target names to `node scripts/build-binaries.mjs` (for example `linux-x64`)
after `npm run build` to build a subset. Node.js remains the development and
library runtime: Studio, the MCP server, and the VS Code extension use the
workspace packages unchanged.

```sh
npx clementina new path/to/my-game --name "My Game"
npx clementina project validate examples/minimal-game
npx clementina project import "My game.cstudio" path/to/new-project --name "My Game"
npx clementina asset validate examples/minimal-game/assets/palettes/main.palette.json
npx clementina sprite validate examples/minimal-game/assets/shapes/player_1.shape.json
npx clementina animation validate examples/minimal-game/assets/animations/player_idle.animation.json
npx clementina basic compile src/main.cbas build/game.bas
npx clementina build path/to/project
npx clementina run path/to/project --emulator /path/to/clementina-automation
npx clementina check path/to/project --renderer clementina-render
npx clementina debug path/to/project --line 20 --memory '$0200:16'
npx clementina doctor
```

`new <directory>` starts a project from the starter built into the CLI, so it
needs no SDK checkout. The starter has both [program parts](project-format.md#program-parts):
a BASIC `program.entry` (`src/main.cbas`, which prints a line and waits for a key) that calls
an assembly routine (`src/hello.s`, which prints a line, linked by `link.cfg` at `$7000`, above a
`build.basic.memoryTop` of `$7000`) with `SYS`. It is deliberately minimal;
`examples/catch-the-star` is a complete game built from it. A project keeps either part on its
own by removing the other. It includes a `README.md`, a `.vscode/settings.json` that
opens `.s`, `.inc` and `.cbas` files with the Clementina languages (other extensions,
such as Go's, also claim `.s`), and the `checks/smoke.json` used
by the [agent workflows](../agents/workflows/create-game.md); building it needs cc65.
The destination must not exist or must be an empty directory, and no file is
overwritten. `--name` sets the manifest `name` (1..80 characters); it defaults
to the directory's name. The new project validates as created, and `--json`
`data` lists its `directory`, `name` and `files`. The embedded starter is
generated from `templates/starter/` by `npm run generate:templates`.

`check [directory]` validates and builds the project, runs it in an owned
headless emulator like `run`, and tests its `checks/smoke.json` (overlay text
before typed input, unless it names none, and after it, and that the video
changed) and
`checks/code.json` (CPU memory bytes); the formats are in the
[code workflow](../agents/workflows/code-game.md). It also checks that a built
palette config reached MIA palette memory. It writes
`<outputDirectory>/inspection/report.json` and the raw video snapshots
`before.video.bin` and `after.video.bin`; `--renderer clementina-render` adds
320×200 `before.png` and `after.png`. It prints the CPU state and overlay text,
exits 1 with one `check.*` diagnostic per failed check, and closes the
emulator either way. A project without check files is run and reported only.

`debug [directory] --line <n>` sets a verified source breakpoint on physical
line `n` of `--source` (default: `program.entry`, else the first assembly
source), launches the project, waits for the stop (`--timeout`, milliseconds,
default 30000), and writes `<outputDirectory>/inspection/debug-report.json`
with registers, source frame and the optional `--memory <address>:<count>`
bytes (address decimal, `$hex` or `0xhex`), plus `debug.video.bin`. A line
without executable code fails with `debug.breakpoint`. `check` and `debug` take
`--emulator` like `run`.

`project import` turns a Clementina Studio session file (`.cstudio`, format
version 2) into a new portable assembly project. It refuses to overwrite any
file, so the destination may be the folder that holds the session. Each asset is written to `assets/<kind>/<asset name>.json`, the session's
Builder settings become `build.assets` (empty when it has none, so the starter
`src/main.s` can still include `assets.inc`), and a starter `src/main.s` and
`link.cfg` are added. The name defaults to the session file's name. Studio opens the
resulting `clementina.yaml` with File > Open and keeps the file paths on save.

`project validate` defaults to the current directory. It reads `clementina.yaml`,
loads listed assets, validates references and ensures program source files exist.
Standalone validation checks an asset's structure and local semantic rules. It cannot
check external references; use project validation for that. `sprite validate` accepts
a portable shape, since a shape is the portable container for hardware sprites.

Append `--json` for a single JSON object on stdout, with `version: 1`, `ok`,
`diagnostics`, and `exitCode` (plus `message` where relevant and `data` for build
or run details). Failures do not mix human text into JSON output. Human-mode
diagnostics go to stderr. Exit status is
0 for success, 1 for validation/I/O errors, and 2 for invalid command arguments.
Validation commands do not modify project files. `build` writes only within the
manifest's declared build output directory.

`basic compile` reads printable 7-bit numbered source and writes the ROM's binary
`SAVE`/`LOAD` format. Its output contains relocatable links that ROM `LOAD` rebuilds;
it is not a PRG and must not overwrite the source file. See
[BASIC tooling](basic-tooling.md).

`run` performs the same validated build, starts one owned headless emulator, mounts
the build result's `sdRoot` (`<outputDirectory>/sd`), types `RUN "BOOT.BAS"`
as a person would, and prints the loopback automation endpoint. It remains attached so debugger clients
can use that endpoint; press Ctrl-C to stop and dispose of the emulator. The default
executable is `clementina-automation` from `PATH`. Override it with `--emulator` or
the host-only `CLEMENTINA_EMULATOR` environment variable. `--port 0` selects an
available loopback port; values 1-65535 request a fixed port. These host settings
are deliberately absent from the portable project manifest.

Every build writes the card folder `<outputDirectory>/sd`: tokenized `BOOT.BAS`,
the program (`<NAME>.BAS`, `<NAME>.PRG`), palette and CHR files, and any asset
files. Mount it with `clementina-emulator --sd build/sd`, or copy its contents
to an SD card, then type `RUN "BOOT.BAS"`. `BOOT.BAS` runs the load plan and
starts the program (its BASIC program with `RUN "<NAME>.BAS"`). Its readable
source is `<outputDirectory>/boot.cbas`. The build message and JSON result
include `sdRoot`.

`install [tool[@version] ...] [--force] [--no-modify-path]` downloads cc65,
`emulator`, `video-client` and `studio` into `~/.clementina` and adds them to
`PATH`; with no names it installs all four, and without `@version` each comes
from its newest release. `update [tool ...] [--check]` moves the standalone CLI
and every installed tool to its newest release; `--check` only lists the newer
releases. A CLI that the install script did not put there, such as a build in
an SDK checkout, is not replaced.
See [installing](install.md). Every command looks for tools on `PATH` first,
then in `~/.clementina`. `dev [on|off|status]` switches every terminal to the
local builds in `~/.clementina/dev/bin` and back; see
[dev mode](dev-install.md#dev-mode).

`mcp` serves the SDK's [MCP server](mcp.md) over stdio until the host closes
it; standard output then carries only MCP messages. `--version` prints the CLI version; a build in an SDK checkout adds its commit
and path (see [dev installs](dev-install.md)). `doctor` starts with that line,
checks Node.js (or reports the standalone executable), and probes `ca65`,
`ld65`, and `ar65` by running their version commands. It locates the emulator
automation executable and asks it for `--version` without starting a machine;
an emulator too old to answer still counts as found. Each tool line shows the
path found and the tool's own version line. Missing optional tools produce warnings; use
`doctor --strict` to require all four tools and return a nonzero exit code.
`doctor --emulator /path/to/clementina-automation` checks an explicit binary,
and `--json` includes machine-readable tool paths and results. `build`/`run`
build whichever [program parts](project-format.md#program-parts) the project has:
`build.assembly` (requires ca65 and ld65; asset builds also require ar65), a BASIC
`program.entry` (`build.basic`, compiled through `@clementina/basic`), or both.
`build --json` `data` has `sdRoot`, `loadPlan`, `bootstrap` and `memoryLayout`
paths, plus `assembly: {prg, entryAddress}` and `basic: {program, lines}` for the
parts that exist; `run` reports `assembly: {entryAddress}` and `basic: {program}`.
Layout overlaps are reported as warnings. Any project can be launched by the
source debugger, which debugs the BASIC program when there is one; see
[the debugger](debugger.md).

A reusable headless emulator client is available; see
[emulator automation](emulator-automation.md). CLI `build` uses the shared project
composer, and CLI `run` composes it with the Node emulator lifecycle API.
The reusable load-plan and emulator launch layer is documented in
[program loading](program-loading.md).
