// The game tables the build adds for the sprite stream, maps and stamps.
import test from 'node:test';
import assert from 'node:assert/strict';
import {mkdtempSync, mkdirSync, writeFileSync} from 'node:fs';
import {tmpdir} from 'node:os';
import {join} from 'node:path';
import {execFileSync} from 'node:child_process';
import {checkAssetSet} from '../packages/assets/dist/index.js';
import {gameTypes, rasterizeBoxes, residentSprites, stampTables, planAssetBuild} from '../packages/build/dist/index.js';

const cell = (tile, paletteBank = 0) => ({tile, paletteBank, flipX: false, flipY: false, priority: false, chrAlt: false});
const tileset = {format: 'clementina-tileset', version: 1, id: 'tileset:t', name: 'T', bpp: 3, chr: new Array(6144).fill(0), authoring: {tilePaletteBanks: new Array(256).fill(0), compositions: []}};
const hero = {format: 'clementina-shape', version: 1, id: 'shape:hero', name: 'hero', tilesetId: 'tileset:t',
  sprites: [{tile: 1, x: -8, y: -16, paletteBank: 8, flipX: false, flipY: false}, {tile: 2, x: 0, y: -16, paletteBank: 8, flipX: true, flipY: false}],
  hitboxes: [{x: -5, y: -14, width: 10, height: 14, type: 'body'}]};
const walk = {format: 'clementina-animation', version: 1, id: 'animation:walk', name: 'walk', frames: [{shapeId: 'shape:hero', ticks: 6}, {shapeId: 'shape:hero', ticks: 6, dy: -1, flipX: true}]};
const map = {format: 'clementina-background', version: 1, id: 'background:m', name: 'M', width: 4, height: 3, tilesetId: 'tileset:t', altTilesetId: 'tileset:t',
  cells: new Array(12).fill(0).map((_, i) => cell(i)),
  boxes: [{x: 0, y: 16, width: 32, height: 8, type: 'solid'}, {x: 9, y: 3, width: 6, height: 2, type: 'ice'}],
  objects: [{id: 'b', type: 'seal', x: 20, y: 10}, {id: 'a', type: 'seal', x: 4, y: 12, value: 3}, {id: 'c', type: 'bird', x: 10, y: 1}],
  regions: [{id: 'r', name: 'top', x: 0, y: 0, width: 32, height: 8}]};
const stamp = {format: 'clementina-stamp', version: 1, id: 'stamp:block', name: 'block', tilesetId: 'tileset:t', altTilesetId: 'tileset:t',
  width: 2, height: 1, cells: [cell(5, 2), cell(6, 2)], boxes: [{x: 0, y: 0, width: 16, height: 8, type: 'ice'}]};
const assets = {palettes: [], paletteConfigs: [], tilesets: [tileset], backgrounds: [map], overlays: [], stamps: [stamp], shapes: [hero], animations: [walk], instruments: [], sounds: [], songs: []};

test('a project with stamps, map layers and hitboxes validates', () => {
  const checked = checkAssetSet(assets);
  assert.deepEqual(checked.diagnostics, []);
});

test('layers must lie inside their map, and stamps hold width x height cells', () => {
  const bad = structuredClone(assets);
  bad.backgrounds[0].boxes.push({x: 30, y: 0, width: 8, height: 8, type: 'solid'});
  bad.backgrounds[0].objects.push({id: 'b', type: 'seal', x: 99, y: 0});
  bad.stamps[0].cells.pop();
  const codes = checkAssetSet(bad).diagnostics.map(d => d.code).sort();
  assert.deepEqual(codes, ['asset.box.bounds', 'asset.layer.id', 'asset.object.bounds', 'asset.stamp.cells']);
});

test('hit types are numbered as bits in name order, across shapes, maps and stamps', () => {
  const types = gameTypes(assets);
  assert.deepEqual(types.hits, ['body', 'ice', 'solid']);
  assert.deepEqual(types.objects, ['bird', 'seal']);
});

test('boxes become a grid of the cells they touch', () => {
  const types = gameTypes(assets);
  const grid = rasterizeBoxes(map.boxes, 4, 3, types);
  // ice (bit 1) touches cells 1 and 1 of row 0; solid (bit 2) all of row 2
  assert.deepEqual([...grid], [0, 2, 0, 0, 0, 0, 0, 0, 4, 4, 4, 4]);
});

test('shapes and animations become sprite stream tables with signed offsets', () => {
  const labels = new Map([['shape:hero', 'SHAPE_HERO'], ['animation:walk', 'ANIM_WALK']]);
  const tables = residentSprites([hero], [walk], labels, gameTypes(assets), '/x');
  assert.deepEqual(tables.diagnostics, []);
  assert.deepEqual(tables.shapes[0].sprites, [{tile: 1, dx: -8, dy: -16, attr: 8}, {tile: 2, dx: 0, dy: -16, attr: 8 | 32}]);
  assert.deepEqual(tables.shapes[0].boxes, [{x: -5, y: -14, width: 10, height: 14, bits: 1}]);
  assert.deepEqual(tables.animations[0].frames[1], {shape: 'SHAPE_HERO', ticks: 6, dx: 0, dy: -1, flags: 1});
  const far = structuredClone(hero);
  far.sprites[0].x = -128;
  assert.equal(residentSprites([far], [], labels, gameTypes(assets), '/x').diagnostics[0].code, 'build.sprites.offset');
});

test('stamps keep tiles, attributes and the hit bits of each cell', () => {
  const [table] = stampTables([stamp], gameTypes(assets));
  assert.deepEqual(table, {label: 'STAMP_BLOCK', name: 'block', width: 2, height: 1, tiles: [5, 6], attrs: [2, 2], bits: [2, 2]});
});

test('the build writes the type constants, map tables and stamp tables, and they assemble', t => {
  const project = {
    manifest: {format: 'clementina-project', version: 1, name: 'Tables', target: {machine: 'clementina-6502'},
      assets: {palettes: [], paletteConfigs: [], tilesets: [], backgrounds: [], overlays: [], shapes: [], animations: []},
      build: {assets: {slots: [{name: 'level', mia: 0x14000, size: 0x1000}, {name: 'actors', mia: 0x15000, size: 0x400}],
        include: [{kind: 'background', id: 'background:m', slot: 'level'}, {kind: 'sprites', id: 'tileset:t', slot: 'actors'}]}}},
    assets};
  const plan = planAssetBuild(project);
  assert.ok(plan.ok, JSON.stringify(plan.diagnostics));
  const inc = plan.value.assetsInc, s = plan.value.assetsS;
  for (const line of ['HIT_BODY = $01', 'HIT_ICE = $02', 'HIT_SOLID = $04', 'OBJ_BIRD = 0', 'OBJ_SEAL = 1', 'MAP_M_TOP = 0', 'STAMP_BLOCK_WIDTH = 2']) assert.match(inc, new RegExp(line.replace('$', '\\$')));
  assert.match(s, /\.addr BG_M_GRID, BG_M_OBJECTS, BG_M_REGIONS/);
  assert.match(s, /SHAPE_HERO_DATA:/);
  // objects are ordered along the map's longer axis (x here): a, c, b
  const order = [...s.matchAll(/; ([abc])$/gm)].map(m => m[1]);
  assert.deepEqual(order, ['a', 'c', 'b']);
  let ca65;
  try { ca65 = execFileSync('ca65', ['--version'], {encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe']}); } catch { ca65 = undefined; }
  if (ca65 === undefined) { t.skip('ca65 is not installed'); return; }
  const dir = mkdtempSync(join(tmpdir(), 'cl-tables-'));
  const lib = new URL('../packages/lib/asm/', import.meta.url).pathname;
  writeFileSync(join(dir, 'assets.inc'), inc);
  writeFileSync(join(dir, 'assets.s'), s);
  // A program using every new macro assembles against the generated tables.
  writeFileSync(join(dir, 'use.s'), `.setcpu "65C02"
.include "assets.inc"
.segment "BSS"
hero: .res CL_ACTOR_SIZE
px: .res 2
.segment "CODE"
        ClearBss
        CameraInit BG_M, #0, #0
        CameraSet px, #8
        CameraRegion #MAP_M_TOP
        SpritesBegin
        PlayAnim hero, ANIM_WALK
        TickAnim hero
        PutAnim hero
        PutShape SHAPE_HERO, px, #100, #1, #3
        SpritesEnd
        ActorHits hero, hero
        ActorMapHits hero, BG_M
        MapProbe BG_M, px, #4
        MapHits BG_M, px, #4, #8, #8
        NextSpawn BG_M, #0, #0, #320, #200
        MapStamp BG_M, #1, #1, STAMP_BLOCK
        MapReset BG_M
        TextAt #1, #2
        PrintDec px, #5
        ReadPadPressed #0
        CycleColors #1, #1, #4
str:    .byte 0
`);
  for (const name of ['assets.s', 'use.s']) execFileSync('ca65', ['--cpu', '65C02', '-I', lib, '-I', dir, '-o', join(dir, name + '.o'), join(dir, name)]);
});
