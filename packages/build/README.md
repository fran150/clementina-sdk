# @clementina/build

Builds a portable Clementina project from `clementina.yaml`. The package loads and validates project assets, compiles an assembly or ROM BASIC program, creates a checked load plan, and writes the files needed to launch it. Assembly projects can also include encoded SD card assets, generated ca65 declarations, a memory report, and the Clementina runtime library.

The manifest and assets remain portable project files. Generated files belong in the manifest's `build.outputDirectory`.

## Requirements

- Node.js 20 or newer.
- A valid `clementina.yaml` and asset files matching the [project schema](../../specs/schema/project.schema.json) and the relevant [asset schemas](../../specs/schema/). Paths are relative to the project root.
- For assembly builds, `ca65`, `ld65`, and an ld65 linker configuration. Asset builds also require `ar65`. Install these tools from cc65 and put them on `PATH`.
- BASIC builds use the SDK compiler and do not invoke the external assembler tools.

The project manifest declares the program's parts (a BASIC `program.entry`, `build.assembly`, or both), the output directory, and any video or asset placements. The SDK validates those choices; it does not choose memory addresses or a linker layout for the game, and reports overlaps between parts in `memory-layout.json` as warnings.

## Use

The package is part of the SDK workspace, not published to npm: after
`npm ci && npm run build` in an SDK checkout, workspace code imports it by
name.

A minimal BASIC project can use this `clementina.yaml` alongside `main.cbas`:

```yaml
format: clementina-project
version: 1
name: Hello
target:
  machine: clementina-6502
program:
  entry: main.cbas
assets:
  palettes: []
  paletteConfigs: []
  tilesets: []
  backgrounds: []
  overlays: []
  shapes: []
  animations: []
build:
  outputDirectory: build
  basic:
    outputName: HELLO
```

Use numbered BASIC source, for example `10 PRINT "HELLO"` followed by `20 END`. Build the project from Node.js:

```ts
import {buildProject} from '@clementina/build';

const built = await buildProject('/path/to/project');
if (!built.ok) {
  console.error(built.diagnostics);
} else {
  console.log(built.value.sdRoot, built.value.loadPlan);
  console.log(built.value.files.map(file => file.path));
}
```

`buildProject` returns a `ValidationResult`. On success, `value.basic` and `value.assembly` are set for the parts the project has; `value.memoryLayout` maps every part in CPU memory and MIA RAM; `value.files` lists files written by this package, and `value.loadPlan` contains ordered load steps. `diagnostics` may contain asset build and memory layout warnings. `sdRoot` is always `<outputDirectory>/sd`, the card folder with tokenized `BOOT.BAS`, the program and its data files, and load-plan paths are relative to that folder. `RUN "BOOT.BAS"` starts the project.

Every assembly build, with or without assets, writes the [Clementina library](../lib/) into `lib/` and links `lib/clementina.lib`. For an assembly project with assets, see the [library demo](../../examples/library-demo/clementina.yaml). Its build produces `assets.inc`, `assets.s`, a `lib/` folder with `clementina.lib`, `memory-report.json`, a card folder containing asset files and a PRG, `BOOT.BAS`, `boot.cbas`, and `load-plan.json`. The generated asset declarations and file formats are described in the [builder guide](../../docs/gamedev/builder.md). The [loading guide](../../docs/program-loading.md) describes how to use the load plan.

## Library helpers

`planAssetBuild(project)` is a pure planning step for an already validated `PortableProject`. It returns encoded asset bytes, ca65 source text, slot locations, and a memory report without writing files. `renderAssetsInc(plan)` and `renderAssetsS(plan)` render those generated sources. `buildLibrary(root, folder, checks, runner?)` copies and assembles the Clementina library modules into a project-relative folder and returns the project-relative path to `clementina.lib`. `libraryCodeSize(listing)` measures the CODE segment from a ca65 listing. `buildProject(root, runner?)` accepts a `ProcessRunner` for deterministic tooling in integrations and tests.

## Development

From the SDK workspace root after `npm install`:

```sh
npm run build -w @clementina/build
npm run typecheck -w @clementina/build
node --test tests/build.test.mjs tests/builder.test.mjs
```

The builder tests include a real toolchain build when `ca65`, `ld65`, and `ar65` are available. The workspace `npm test` runs broader integration coverage.
