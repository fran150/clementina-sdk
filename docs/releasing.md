# Releasing the SDK

The SDK ships only as a GitHub release: the standalone `clementina`
executables, the VS Code extension's `.vsix` and `SHA256SUMS`. The root
workspace and every `@clementina/*` package are private and never go to npm;
Studio builds against an SDK checkout instead. Every package carries the
GPL-3.0-only license text. The portable project and asset format versions are
independent of the SDK version; see [shared packages](shared-packages.md).

## Release checks

Run from a clean checkout:

```sh
npm ci
npm run release:check
```

The gate checks schema freshness, specs, builds, tests, TypeScript, workspace
dependency versions, that every package stays private, and each package's
files: Studio's release packs the packages into its app with `npm pack`, so
a package's `files` list must hold its entry points. Run `npm run check:drift`
too, with `clementina-mia` and the ROM's release tag checked out next to the
SDK: the [spec drift workflow](../.github/workflows/drift.yml) runs it on every
push, and a release tag publishes nothing until it passes. The
[emulator integration workflow](../.github/workflows/emulator-integration.yml)
tests against the companion Go repositories. Its checkout needs access to those
repositories; configure `CLEMENTINA_COMPANION_TOKEN` when the default GitHub
token cannot read them.

## Version and tag

Use one version for all workspaces and update each exact internal
`@clementina/*` dependency to that version. The CLI and the extension report
it. Update `CHANGELOG.md` and the package lockfile in the same change.
`npm run check:packages` rejects mismatched workspace dependency versions.
Tag a release (`v<version>`) only after the checks above pass.

## CLI executables

The [CLI binaries workflow](../.github/workflows/binaries.yml) compiles the
standalone executables with Bun on every push and pull request, then runs each
one on its own operating system with Node.js removed from `PATH`. The same job packages
the VS Code extension. Pushing a `v*` tag attaches the executables, the `.vsix`
and `SHA256SUMS` to that GitHub release and then publishes it.

## Companion tools

`clementina install` installs the newest release of each companion repository
unless a version is named, so a companion release reaches users as soon as it
is published. Record the versions an SDK release was tested with in its
CHANGELOG section. To publish a new cc65 build, push a `cc65-v<version>` tag
(for example `cc65-v2.19`): the [cc65 workflow](../.github/workflows/cc65.yml)
builds the upstream `V<version>` tag on every platform and attaches the
archives and `SHA256SUMS` to a prerelease of that name. To rebuild a cc65 release, delete its tag and push it
again at the new commit; the workflow replaces the archives and publishes the
release again (deleting a tag turns its release into a draft). `install.sh` and
`install.ps1` only pick `v*` tags, so cc65 releases never stand in for an SDK
release.

## Releasing everything

A release that touches several repositories goes in this order, so that
everything a release names already exists when it is published:

1. **ROM** (`clementina-rom`): set `KERN_VERSION_MAJOR`, `_MINOR` and `_PATCH`
   in `src/kernel/kernel.inc`, build, and tag `v<major>.<minor>.<patch>`. The
   ROM has no release of its own: copy `build/kernel.bin` into MIA and the
   emulator (`make install-firmware install-emulator`).
2. **MIA, the emulator and the video client**, tagged in any order. MIA's and
   the emulator's release notes name the ROM version their `kernel.bin`
   carries.
3. **The SDK**: after a new ROM, `romVersion` in `specs/kernel-abi.json`
   and `runtimeDebug` in `specs/basic.json` (mirrored in
   `packages/basic/src/token-tables.ts`): the BASIC debugger's hook
   addresses move with every ROM build, and it warns when the machine's
   `KERN_VERSION` isn't `runtimeDebug.romVersion`. `npm run check:drift`
   names every value that changed. Then the version bump,
   `npm run release:check`, and the CHANGELOG section naming the companion
   versions it was tested with.
4. **Studio**: set `SDK_REF` in its `.github/workflows/release.yml` to the new
   SDK tag, then tag Studio.
5. **The books**: the install chapter's versions and the `manifest.json` pins.

Each release workflow creates its release as a draft, attaches the files and
publishes it last. `clementina install` takes the newest published release,
so a release must never be published before its files are attached. When a
macOS job is cancelled because no runner was acquired, rerun it with
`gh run rerun <id> --failed`.

## Alpha releases

Alpha releases use a prerelease version such as `0.3.0-alpha.1`. A tag with a
prerelease suffix, such as `v0.3.0-alpha.1`, makes the workflow mark the GitHub
release as a prerelease. The VS Code Marketplace rejects prerelease version
numbers, so alpha extensions ship only as the `.vsix` on the GitHub release.
