// The files the asset builder writes for the SD card, one per asset (one per
// tileset for sprites), in the layouts docs/gamedev/builder.md defines. No file
// carries a header: dimensions, counts and item offsets go into the generated
// descriptor instead.
import {cellAttr, spriteAttr} from './attributes.js';
import {compileSong, soundWrites, type InstrumentData, type SongData, type SoundData} from './audio.js';
import type {AnimationAsset, BackgroundAsset, BackgroundCell, OverlayAsset, ShapeAsset} from './types.js';

export const OVERLAY_FILE_BYTES = 2000;
/** The most bytes a data asset holds: the largest slot a project can declare. */
export const MAX_DATA_BYTES = 507904;

/** A data asset's bytes, decoded from its base64 `bytes`. Its file is these bytes as they are. */
export function decodeDataBytes(data: string): Uint8Array {
  const text = atob(data);
  const output = new Uint8Array(text.length);
  for (let i = 0; i < text.length; i++) output[i] = text.charCodeAt(i);
  return output;
}

/** Base64 for a data asset's `bytes`. */
export function encodeDataBytes(bytes: Uint8Array): string {
  let text = '';
  for (let i = 0; i < bytes.length; i += 0x8000) text += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(text);
}
export const SHAPE_SPRITE_RECORD_BYTES = 6;
export const ANIMATION_FRAME_RECORD_BYTES = 7;

/** 1,000 tile bytes then 1,000 attribute bytes: the overlay table's own layout. */
export function encodeOverlayFile(overlay: Pick<OverlayAsset, 'cells'>): Uint8Array {
  return encodeCellPlanes(overlay.cells, OVERLAY_FILE_BYTES / 2);
}

/** width x height tile bytes row by row, then the same number of attribute bytes. */
export function encodeBackgroundFile(background: Pick<BackgroundAsset, 'width' | 'height' | 'cells'>): Uint8Array {
  return encodeCellPlanes(background.cells, background.width * background.height);
}

/** Put tile indexes and their attributes into separate consecutive planes. */
function encodeCellPlanes(cells: readonly BackgroundCell[], cellCount: number): Uint8Array {
  const output = new Uint8Array(cellCount * 2);
  cells.forEach((cell, index) => {
    output[index] = cell.tile;
    output[cellCount + index] = cellAttr(cell);
  });
  return output;
}

export interface SpriteFileItem {id: string; name: string; offset: number; size: number}
export interface SpriteFile {bytes: Uint8Array; shapes: SpriteFileItem[]; animations: SpriteFileItem[]}

/** Append a signed or unsigned 16-bit field in little-endian order. */
function append16(output: number[], value: number): void {
  output.push(value & 255, (value >> 8) & 255);
}

/**
 * One tileset's shapes, then its animations. A shape is a sprite count and six
 * bytes per sprite: tile, signed 16-bit X and Y offsets, and the attribute byte
 * in the sprite layout. An animation is a frame count and seven bytes per frame:
 * the shape's number in this file, ticks, signed 16-bit dx and dy, and flags
 * (flip X in bit 0, flip Y in bit 1). Animations name shapes by number, so
 * every shape an animation uses must be in the file.
 */
export function encodeSpriteFile(shapes: readonly ShapeAsset[], animations: readonly AnimationAsset[]): SpriteFile {
  const number = new Map(shapes.map((shape, i) => [shape.id, i]));
  const out: number[] = [], shapeItems: SpriteFileItem[] = [], animationItems: SpriteFileItem[] = [];
  for (const shape of shapes) {
    const offset = out.length;
    out.push(shape.sprites.length);
    for (const sprite of shape.sprites) {
      out.push(sprite.tile);
      append16(out, sprite.x);
      append16(out, sprite.y);
      out.push(spriteAttr(sprite));
    }
    shapeItems.push({id: shape.id, name: shape.name, offset, size: out.length - offset});
  }
  for (const animation of animations) {
    const offset = out.length;
    out.push(animation.frames.length);
    for (const frame of animation.frames) {
      const shape = number.get(frame.shapeId);
      if (shape === undefined) throw new Error(`Animation ${animation.name} uses a shape that is not in this sprite file: ${frame.shapeId}`);
      out.push(shape, frame.ticks);
      append16(out, frame.dx ?? 0);
      append16(out, frame.dy ?? 0);
      out.push((frame.flipX ? 1 : 0) | (frame.flipY ? 2 : 0));
    }
    animationItems.push({id: animation.id, name: animation.name, offset, size: out.length - offset});
  }
  return {bytes: Uint8Array.from(out), shapes: shapeItems, animations: animationItems};
}

export interface SongFile {bytes: Uint8Array; voiceOffsets: Array<number | null>}

/** Each voice's compiled track, back to back; a voice without notes has no track. */
export function encodeSongFile(song: SongData, instruments: readonly InstrumentData[]): SongFile {
  const compiled = compileSong(song, instruments), out: number[] = [];
  const voiceOffsets = compiled.voices.map(voice => {
    if (!voice) return null;
    const offset = out.length;
    // Library descriptors use a 16-bit offset; $FFFF means no voice.
    if (offset >= 0xffff) throw new RangeError(`Song voice offset ${offset} exceeds the Clementina library descriptor limit of 65534 bytes`);
    out.push(...voice.bytes);
    return offset;
  });
  return {bytes: Uint8Array.from(out), voiceOffsets};
}

export interface SoundFile {bytes: Uint8Array; entries: number}

/**
 * The frames' register writes: per frame a count byte, then that many
 * (voice register, value) pairs. The last entry releases the gate, so a sound
 * has one entry more than it has frames.
 */
export function encodeSoundFile(sound: SoundData): SoundFile {
  const writes = soundWrites(sound), out: number[] = [];
  for (const frame of writes) {
    out.push(frame.length);
    for (const [register, value] of frame) out.push(register, value);
  }
  return {bytes: Uint8Array.from(out), entries: writes.length};
}
