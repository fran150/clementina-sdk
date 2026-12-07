# Agent instructions

The SDK is the authoritative developer-facing Clementina contract.

Before hardware-dependent work:

1. Read the relevant `docs/architecture/*.md`.
2. Read the corresponding `specs/*.json`.
3. Never invent addresses, limits, commands, formats, or timing.
4. Do not silently choose behavior listed as unresolved.
5. Prefer deterministic SDK validators/build tools when they exist.
6. Keep hardware facts separate from game-development recommendations.

For project and asset work:

- use `clementina.yaml` as the portable project manifest;
- write portable asset files matching `specs/schema/`;
- do not make `.cstudio` the only source of project assets;
- keep Studio session-only state out of portable asset files;
- validate cross-asset references after edits.

For graphics:

- draw first, then make tiles: art is made as Clementina Studio drawings
  (`assets/drawings/*.drawing.json`, pictures of any size with frames), and a
  tileset's tiles are what Studio packs from them; never write tile pixels
  into a tileset's `chr` by hand or from a script;
- the person decides the tile banks: each drawing names the bank (tileset) it
  packs into, and what is on screen together must come from the banks loaded
  together. Keep the project's bank layout; propose and ask before adding a
  bank or moving a drawing to another;
- frames a game copies into a bank as it needs them (more frames than a bank
  holds, kept in MIA RAM) go in a drawing with its frames in blocks of tiles
  (Studio's Tiles panel, `tileBlock`): each frame's cells are one run of
  tiles, so one copy moves a frame; don't lay such tiles out from a script;
- after editing drawing files without Studio open, run
  `npm run pack-drawings -- <project folder>` in Clementina Studio: every tile
  keeps its number, so shapes, maps and stamps that use it stay right;
  `--check` fails when the tiles are out of date with the drawings;
- a character or object is one drawing used as a sprite (Studio's Sprite
  panel, or the drawing's `sprite` setup): origin, collision boxes and named
  animations live in the drawing, and Studio makes its shapes (`<name>_1`…)
  and animations from it; don't build sprite shapes from tiles by hand;
- tile 0 of every bank stays blank;
- inspect at native 320×200;
- one hardware sprite is 8×8;
- larger characters are shapes made from multiple sprites;
- preserve one tileset across a normal animation;
- use a consistent origin/anchor;
- generate related animation poses coherently rather than independently.
