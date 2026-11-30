# Game asset model

The portable SDK assets carry the reusable part of Clementina Studio's model.

## Palette

A palette has exactly 8 RGB565 colors. A palette-bank config has exactly 16 entries,
each naming a palette or `null`. The same palette may occupy multiple banks.

## Tileset

A tileset is one CHR bank:

- 6,144 CHR bytes
- 256 tile indexes
- 16×16 authoring grid
- whole-tileset mode of 1bpp or 3bpp

Clementina Studio makes a tileset's tiles from drawings: pictures with frames,
kept in `assets/drawings/` (a Studio file, not part of the portable asset
schema). Each drawing names the tileset it packs into; every inked 8×8 cell
becomes a tile, reusing one that already holds the same pixels, mirrored or
not. Each cell remembers its tile, so editing a drawing keeps tile numbers and
shapes, maps and stamps keep pointing at the right art. Edit the drawings, not
the CHR bytes.

`authoring.tilePaletteBanks` preserves the palette bank each tile was drawn against.
It is not CHR runtime data, but it is portable because another editor/agent needs it.
Compositions are also portable authoring metadata.

## Shape

A shape is an ordered list of up to 64 hardware sprites around an origin. Every
sprite carries tile, signed X/Y offset, palette bank, and flips. One shape uses one
tileset because all sprites share the current sprite CHR bank.

Shape names are assembly identifiers (1-32 characters). Shape ids are stable references
used by animation frames.

A shape may carry up to eight **hitboxes**: rectangles in pixels from its origin,
each with a hit type name (`body`, `hammer`). An animation frame uses its shape's
boxes, mirrored with the frame and the actor. The game tests them with `ActorHits`
and `ActorMapHits` ([the library](library.md#actors-and-hitboxes)).

## Animation

An animation contains 1-255 frames. Each frame references a shape, lasts 1-255 ticks
at 60 Hz, may mirror the whole shape with `flipX`/`flipY`, and may offset it by
`dx`/`dy`. A flip mirrors about the shape's origin: every sprite's flip bit toggles
and its offset `x` becomes `-x - 8` (`y` likewise), since a hardware sprite is 8×8.
The offset applies after the flip. Absent flips are `false`.

All shapes referenced by one animation must use the same tileset, matching Studio's
current validation and the hardware's single sprite CHR-bank constraint.

## Hit types

A hit type is a name, lowercase letters, digits and `_`, up to 16 characters. A
project may use at most eight: the build numbers the names it finds on shapes,
maps and stamps in alphabetical order as the bits of a byte, `HIT_<NAME>`. One
test can then ask about several types at once (`and #HIT_SOLID | HIT_ICE`).

## Background (map)

A background is a grid of cells, any size up to 200,000 cells. A background a game
scrolls as a level, a map, may also carry three layers, all in map pixels:

- **`boxes`**: collision boxes, each with a hit type. The build turns them into a
  grid of 8×8 cells, one byte of hit type bits per cell, that `MapProbe` and
  `MapHits` read. A cell gets the bits of every box that touches it.
- **`objects`**: things the game places: an `id`, a `type` name (the build numbers
  types as `OBJ_<TYPE>`), a point `x`, `y` and an optional byte `value` the game
  interprets. `NextSpawn` hands them to the game as they come into view.
- **`regions`**: named rectangles: rooms, camera bounds, goals. The build numbers
  them `MAP_<MAP>_<REGION>`, at most 31 per map.

## Stamp

A stamp is a reusable group of background cells, 1-40 × 1-25, drawn from a primary
and an alternate tileset like a background, with optional collision boxes in its
own pixels. Studio paints maps with stamps: a stamp's cells and boxes are copied
into the map. A game can also place one at run time with `MapStamp`, which writes
its cells, and its boxes' hit types into the map's grid.
