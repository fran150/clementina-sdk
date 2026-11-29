// Tables the game assembles with, beyond the asset files: shapes and
// animations for the sprite stream, maps' collision grids, objects and
// regions, stamps, and the hit and object type numbers. Pure.
import {cellAttr, spriteAttr, type AnimationAsset, type BackgroundAsset, type HitBox, type PortableAssetSet, type ShapeAsset, type StampAsset} from '@clementina/assets';
import {diagnostic, type ClementinaDiagnostic} from '@clementina/core';
import {identifier} from './asset-names.js';

/** The most hit types a project may name: one bit each of a byte. */
export const MAX_HIT_TYPES = 8;
/** An animation table addresses frames with one byte: 1 + frame * 6. */
export const MAX_RESIDENT_FRAMES = 42;
/** CameraRegion and RegionAt reach a region with one byte: 1 + region * 8. */
export const MAX_REGIONS = 31;

export interface GameTypes {
  /** Hit type names in bit order. */
  hits: string[];
  /** Object type names in number order. */
  objects: string[];
}

/** Every hit type name the project uses, sorted, and every object type. */
export function gameTypes(assets: PortableAssetSet): GameTypes {
  const hits = new Set<string>(), objects = new Set<string>();
  for (const shape of assets.shapes) for (const box of shape.hitboxes ?? []) hits.add(box.type);
  for (const map of assets.backgrounds) {
    for (const box of map.boxes ?? []) hits.add(box.type);
    for (const object of map.objects ?? []) objects.add(object.type);
  }
  for (const stamp of assets.stamps ?? []) for (const box of stamp.boxes ?? []) hits.add(box.type);
  return {hits: [...hits].sort(), objects: [...objects].sort()};
}

/** Diagnostics for limits of the tables: too many hit types. */
export function gameTypeDiagnostics(types: GameTypes): ClementinaDiagnostic[] {
  return types.hits.length > MAX_HIT_TYPES
    ? [diagnostic('build.hits.types', '/assets', `The project names ${types.hits.length} hit types (${types.hits.join(', ')}); at most ${MAX_HIT_TYPES} fit in a byte`)]
    : [];
}

/** The bit of each hit type. */
export function hitBit(types: GameTypes, name: string): number {
  return 1 << types.hits.indexOf(name);
}

export interface ResidentShape {label: string; name: string; sprites: Array<{tile: number; dx: number; dy: number; attr: number}>; boxes: Array<{x: number; y: number; width: number; height: number; bits: number}>}
export interface ResidentAnimation {label: string; name: string; frames: Array<{shape: string; ticks: number; dx: number; dy: number; flags: number}>}

/**
 * Shape and animation tables for the sprite stream. `labels` maps each shape
 * and animation id to its constant (SHAPE_HERO); the table is that name plus _DATA.
 */
export function residentSprites(shapes: readonly ShapeAsset[], animations: readonly AnimationAsset[], labels: ReadonlyMap<string, string>, types: GameTypes, path: string): {shapes: ResidentShape[]; animations: ResidentAnimation[]; diagnostics: ClementinaDiagnostic[]} {
  const diagnostics: ClementinaDiagnostic[] = [];
  const resident: ResidentShape[] = shapes.map(shape => {
    const sprites = shape.sprites.map(sprite => ({tile: sprite.tile, dx: sprite.x, dy: sprite.y, attr: spriteAttr(sprite)}));
    // A mirrored sprite moves from dx to -dx - 8, which must stay a signed byte.
    if (sprites.some(s => s.dx < -120 || s.dx > 120 || s.dy < -120 || s.dy > 120)) {
      diagnostics.push(diagnostic('build.sprites.offset', path, `Shape ${shape.name} has a sprite more than 120 pixels from its origin; the sprite stream needs offsets from -120 to 120`));
    }
    return {label: labels.get(shape.id)!, name: shape.name, sprites,
      boxes: (shape.hitboxes ?? []).map(box => ({x: box.x, y: box.y, width: box.width, height: box.height, bits: hitBit(types, box.type)}))};
  });
  const residentAnimations: ResidentAnimation[] = animations.map(animation => {
    if (animation.frames.length > MAX_RESIDENT_FRAMES) diagnostics.push(diagnostic('build.animation.frames', path, `Animation ${animation.name} has ${animation.frames.length} frames; the sprite stream plays at most ${MAX_RESIDENT_FRAMES}`));
    const frames = animation.frames.map(frame => ({shape: labels.get(frame.shapeId)!, ticks: frame.ticks, dx: frame.dx ?? 0, dy: frame.dy ?? 0,
      flags: (frame.flipX ? 1 : 0) | (frame.flipY ? 2 : 0)}));
    if (frames.some(f => f.dx < -127 || f.dx > 127 || f.dy < -127 || f.dy > 127)) diagnostics.push(diagnostic('build.animation.offset', path, `Animation ${animation.name} moves a frame more than 127 pixels; the sprite stream needs offsets from -127 to 127`));
    return {label: labels.get(animation.id)!, name: animation.name, frames};
  });
  return {shapes: resident, animations: residentAnimations, diagnostics};
}

/** Hit type bits per 8x8 cell of a width x height grid, from boxes in its pixels. */
export function rasterizeBoxes(boxes: readonly HitBox[], width: number, height: number, types: GameTypes): Uint8Array {
  const grid = new Uint8Array(width * height);
  for (const box of boxes) {
    const bit = hitBit(types, box.type);
    const c0 = Math.max(0, Math.floor(box.x / 8)), c1 = Math.min(width - 1, Math.floor((box.x + box.width - 1) / 8));
    const r0 = Math.max(0, Math.floor(box.y / 8)), r1 = Math.min(height - 1, Math.floor((box.y + box.height - 1) / 8));
    for (let r = r0; r <= r1; r++) for (let c = c0; c <= c1; c++) grid[r * width + c] |= bit;
  }
  return grid;
}

export interface MapTables {
  /** The collision grid, when the map has boxes. */
  grid?: Uint8Array;
  /** Objects along the map's longer axis, then the other. */
  objects?: {axis: 0 | 1; records: Array<{x: number; y: number; type: number; value: number; id: string}>};
  regions?: Array<{label: string; name: string; x: number; y: number; width: number; height: number}>;
}

/** The game's tables for a map: its grid, objects and regions. */
export function mapTables(map: BackgroundAsset, label: string, types: GameTypes, path: string, diagnostics: ClementinaDiagnostic[]): MapTables {
  const tables: MapTables = {};
  if (map.boxes?.length) tables.grid = rasterizeBoxes(map.boxes, map.width, map.height, types);
  if (map.objects?.length) {
    const axis: 0 | 1 = map.width >= map.height ? 0 : 1;
    const records = map.objects.map(object => ({x: object.x, y: object.y, type: types.objects.indexOf(object.type), value: object.value ?? 0, id: object.id}));
    records.sort((a, b) => axis === 0 ? a.x - b.x || a.y - b.y : a.y - b.y || a.x - b.x);
    tables.objects = {axis, records};
  }
  if (map.regions?.length) {
    if (map.regions.length > MAX_REGIONS) diagnostics.push(diagnostic('build.map.regions', path, `${map.name} has ${map.regions.length} regions; at most ${MAX_REGIONS} fit`));
    tables.regions = map.regions.map(region => ({label: `MAP_${identifier(map.name)}_${identifier(region.name)}`, name: region.name, x: region.x, y: region.y, width: region.width, height: region.height}));
  }
  void label;
  return tables;
}

export interface StampTable {label: string; name: string; width: number; height: number; tiles: number[]; attrs: number[]; bits: number[]}

/** Every stamp as a table MapStamp places: tiles, attributes and hit bits. */
export function stampTables(stamps: readonly StampAsset[], types: GameTypes): StampTable[] {
  return stamps.map(stamp => ({
    label: `STAMP_${identifier(stamp.name)}`, name: stamp.name, width: stamp.width, height: stamp.height,
    tiles: stamp.cells.map(cell => cell.tile), attrs: stamp.cells.map(cell => cellAttr(cell)),
    bits: [...rasterizeBoxes(stamp.boxes ?? [], stamp.width, stamp.height, types)],
  }));
}
