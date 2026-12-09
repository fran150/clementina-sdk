export const PORTABLE_ASSET_VERSION = 1 as const;
export type TilesetBpp = 1 | 3;
export type OriginAnchor = 'top-left' | 'center' | 'bottom-center' | 'custom';

/** One bank of eight RGB565 colors. */
export interface PaletteAsset {
  format: 'clementina-palette';
  version: 1;
  id: string;
  name: string;
  colors: number[];
}

/** References for all 16 hardware palette banks; null leaves a bank empty. */
export interface PaletteConfigAsset {
  format: 'clementina-palette-config';
  version: 1;
  id: string;
  name: string;
  banks: Array<string | null>;
}

export interface TilesetComposition {
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** One CHR bank plus portable authoring metadata. */
export interface TilesetAsset {
  format: 'clementina-tileset';
  version: 1;
  id: string;
  name: string;
  bpp: TilesetBpp;
  chr: number[];
  authoring: {tilePaletteBanks: number[]; compositions: TilesetComposition[]};
}

/** One 8×8 hardware sprite positioned relative to a shape origin. */
export interface ShapeSprite {
  tile: number;
  x: number;
  y: number;
  paletteBank: number;
  flipX: boolean;
  flipY: boolean;
}

/**
 * A collision box with a named hit type. The build numbers a project's type
 * names as bits (HIT_<NAME>), so one test can ask about several at once.
 */
export interface HitBox {
  x: number;
  y: number;
  width: number;
  height: number;
  type: string;
}

/** An ordered group of sprites from one tileset. */
export interface ShapeAsset {
  format: 'clementina-shape';
  version: 1;
  id: string;
  name: string;
  tilesetId: string;
  canvasPixelWidth?: number;
  canvasPixelHeight?: number;
  originAnchor?: OriginAnchor;
  originX?: number;
  originY?: number;
  sprites: ShapeSprite[];
  /** Boxes in pixels from the origin, for ActorHits and the map routines. */
  hitboxes?: HitBox[];
}

export interface AnimationFrame {
  shapeId: string;
  ticks: number;
  dx?: number;
  dy?: number;
  flipX?: boolean;
  flipY?: boolean;
}

export interface AnimationAsset {
  format: 'clementina-animation';
  version: 1;
  id: string;
  name: string;
  frames: AnimationFrame[];
}

export interface BackgroundCell {
  tile: number;
  paletteBank: number;
  flipX: boolean;
  flipY: boolean;
  priority: boolean;
  chrAlt: boolean;
}

export interface BackgroundAsset {
  format: 'clementina-background';
  version: 1;
  id: string;
  name: string;
  width: number;
  height: number;
  tilesetId: string;
  altTilesetId: string;
  cells: BackgroundCell[];
  /** Collision boxes in map pixels; the build turns them into a grid of 8x8 cells. */
  boxes?: HitBox[];
  /** Things the game places, in map pixels. */
  objects?: MapObject[];
  /** Named rectangles in map pixels: rooms, camera bounds, checkpoints. */
  regions?: MapRegion[];
}

/** Something the game places on a map, such as an enemy or an item. */
export interface MapObject {
  id: string;
  /** The game's object type; the build numbers types as OBJ_<TYPE>. */
  type: string;
  x: number;
  y: number;
  /** A byte the game interprets. */
  value?: number;
}

/** A named rectangle on a map. */
export interface MapRegion {
  id: string;
  name: string;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A reusable group of background cells, with optional collision boxes. */
export interface StampAsset {
  format: 'clementina-stamp';
  version: 1;
  id: string;
  name: string;
  tilesetId: string;
  altTilesetId: string;
  width: number;
  height: number;
  cells: BackgroundCell[];
  boxes?: HitBox[];
}

export type OverlayCell = BackgroundCell;
export interface OverlayPlaceholder {
  id: string;
  name: string;
  col: number;
  row: number;
  width: number;
  height: number;
}

export interface OverlayAsset {
  format: 'clementina-overlay';
  version: 1;
  id: string;
  name: string;
  tilesetId: string;
  altTilesetId: string;
  cells: OverlayCell[];
  placeholders: OverlayPlaceholder[];
}

/** What a song's SET_* opcodes put on a voice between notes. */
export interface InstrumentAsset {
  format: 'clementina-instrument';
  version: 2;
  id: string;
  name: string;
  wave: number;
  pulse: number;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  volume: number;
  /** Hard sync and ring modulation from the previous voice (voice 3 for voice 0). */
  sync?: boolean;
  ring?: boolean;
  /** The voice goes through the song's filter. */
  filter?: boolean;
  /** Up to 8 frames played at the start of each note, before the instrument's own waveform. */
  frames?: InstrumentFrame[];
}

/**
 * One 1/60 s frame at the start of a note: a waveform and a pitch, in
 * semitones from the note or, with `fixed`, a note of its own (0 = C0).
 */
export interface InstrumentFrame {
  wave: number;
  pitch: number;
  fixed?: boolean;
}

/** The filter a song's filtered instruments go through: cutoff in Hz, resonance 0-255, MODE bits. */
export interface SongFilter {
  cutoff: number;
  resonance: number;
  mode: number;
  /**
   * The cutoff lane, in step order: `cutoff` holds until the first point, the
   * cutoff glides from each point to the next, and the last one holds.
   */
  sweep?: SongFilterPoint[];
}

/** A point on a song's cutoff lane: the cutoff in Hz at `step`. */
export interface SongFilterPoint {
  step: number;
  cutoff: number;
}

/** One 60 Hz frame of a sound effect: the values written to its voice. */
export interface SoundFrame {
  freq: number;
  volume: number;
  pulse: number;
  wave: number;
  gate: boolean;
}

export interface SoundAsset {
  format: 'clementina-sound';
  version: 2;
  id: string;
  name: string;
  attack: number;
  decay: number;
  sustain: number;
  release: number;
  pan: number;
  frames: SoundFrame[];
}

/** A semitone (0 = C0) held from `step` for `length` steps. */
export interface SongNote {
  step: number;
  length: number;
  pitch: number;
  instrumentId: string;
  legato?: boolean;
}

export interface SongVoice {
  pan: number;
  notes: SongNote[];
}

/** Four voices on a step grid; `loopStart` is where playback jumps back. */
export interface SongAsset {
  format: 'clementina-song';
  version: 1;
  id: string;
  name: string;
  bpm: number;
  stepsPerBeat: 1 | 2 | 3 | 4 | 6 | 8;
  beatsPerBar: number;
  length: number;
  loopStart?: number;
  /** Set when the song starts, if any of its notes play a filtered instrument; DEFAULT_SONG_FILTER when absent. */
  filter?: SongFilter;
  voices: SongVoice[];
}

/** Bytes a program loads as they are (levels, tables, text), base64-encoded in `bytes`. */
export interface DataAsset {
  format: 'clementina-data';
  version: 1;
  id: string;
  name: string;
  bytes: string;
}

/** All portable assets referenced by one project. */
export interface PortableAssetSet {
  palettes: PaletteAsset[];
  paletteConfigs: PaletteConfigAsset[];
  tilesets: TilesetAsset[];
  backgrounds: BackgroundAsset[];
  overlays: OverlayAsset[];
  /** Absent in sets written before stamps existed: none. */
  stamps?: StampAsset[];
  shapes: ShapeAsset[];
  animations: AnimationAsset[];
  instruments: InstrumentAsset[];
  sounds: SoundAsset[];
  songs: SongAsset[];
  /** Absent in sets written before data assets existed: none. */
  data?: DataAsset[];
}
