import {assetKinds, checkAssetSet, type AssetKind, type PortableAsset, type PortableAssetSet} from '@clementina/assets';
import {assertValid, diagnostic, result, type ValidationResult} from '@clementina/core';
import {checkProjectManifest} from './validate.js';
import {assetPaths, programSources, type ClementinaProjectManifest, type ProjectAssetBuildKind} from './types.js';
export interface PortableProject { manifest: ClementinaProjectManifest; assets: PortableAssetSet }
/** The asset list each kind of build entry names; a sprite file is named by its tileset. */
const includeKinds: Record<ProjectAssetBuildKind, AssetKind> = {paletteConfig: 'paletteConfigs', tileset: 'tilesets', background: 'backgrounds', overlay: 'overlays', sprites: 'tilesets', song: 'songs', sound: 'sounds', data: 'data'};
const includeNames: Record<ProjectAssetBuildKind, string> = {paletteConfig: 'palette configuration', tileset: 'tileset', background: 'background', overlay: 'overlay', sprites: 'tileset', song: 'song', sound: 'sound', data: 'data asset'};
export function checkProject(value: PortableProject): ValidationResult<PortableProject> {
  const m = checkProjectManifest(value.manifest), a = checkAssetSet(value.assets);
  const diagnostics = [...m.diagnostics, ...a.diagnostics];
  if (m.ok && a.ok) {
    const sources = new Set([...programSources(m.value), 'clementina.yaml']);
    if (m.value.build) {
      if (m.value.build.assembly) sources.add(m.value.build.assembly.linkerConfig);
      const output = m.value.build.outputDirectory;
      const includes = m.value.build.assembly?.includeDirectories ?? [];
      const buildInputs = [...sources, ...includes, ...assetKinds.flatMap(kind => assetPaths(m.value, kind))];
      for (const path of buildInputs) if (path === output || path.startsWith(output + '/')) diagnostics.push(diagnostic('project.build.output-collision', '/build/outputDirectory', `Build output contains project input: ${path}`));
      const paletteConfigId = m.value.build.video?.paletteConfigId;
      if (paletteConfigId && !a.value.paletteConfigs.some(asset => asset.id === paletteConfigId)) diagnostics.push(diagnostic('project.build.palette-config', '/build/video/paletteConfigId', `Unknown palette configuration ${paletteConfigId}`));
      m.value.build.video?.tilesets?.forEach((placement, index) => {
        if (!a.value.tilesets.some(asset => asset.id === placement.tilesetId)) diagnostics.push(diagnostic('project.build.tileset', `/build/video/tilesets/${index}/tilesetId`, `Unknown tileset ${placement.tilesetId}`));
      });
      m.value.build.assets?.include.forEach((entry, index) => {
        const path = `/build/assets/include/${index}/id`;
        const list: ReadonlyArray<{id: string}> = a.value[includeKinds[entry.kind]] ?? [];
        if (!list.some(asset => asset.id === entry.id)) diagnostics.push(diagnostic('project.build.include.id', path, `Unknown ${includeNames[entry.kind]} ${entry.id}`));
        // Only a warning: Studio makes a sprite drawing's shapes when it packs, so a
        // project that names their sprite file opens before they exist. The build fails.
        else if (entry.kind === 'sprites' && !a.value.shapes.some(shape => shape.tilesetId === entry.id)) diagnostics.push({...diagnostic('project.build.include.sprites', path, `No shape uses tileset ${entry.id} yet, so its sprite file would be empty: pack its sprite drawings in Studio or add shapes`), severity: 'warning'});
      });
    }
    const destinations = [...sources, ...assetKinds.flatMap(kind => assetPaths(m.value, kind))];
    for (const path of destinations) {
      if (destinations.some(other => other !== path && other.startsWith(path + "/"))) diagnostics.push(diagnostic("project.path.collision", "/assets", `A file is also used as a directory: ${path}`));
    }
    for (const kind of assetKinds) {
      if (assetPaths(m.value, kind).length !== (a.value[kind] ?? []).length) diagnostics.push(diagnostic('project.asset.count', `/assets/${kind}`, 'Paths and assets must have matching lengths'));
      assetPaths(m.value, kind).forEach((path, i) => {
        if (sources.has(path)) diagnostics.push(diagnostic('project.path.collision', `/assets/${kind}/${i}`, 'An asset cannot overwrite a source or manifest'));
      });
    }
  }
  // The checked manifest has its hex addresses as numbers.
  return result(m.ok ? {...value, manifest: m.value} : value, diagnostics);
}
/** IDs are scoped by asset kind; paths pair with assets by manifest array order. */
export function createAssetResolver(project: PortableProject) {
  assertValid(checkProject(project));
  const byPath = new Map<string, {kind: AssetKind; asset: PortableAsset; path: string}>();
  const byKind = new Map<AssetKind, Map<string, {kind: AssetKind; asset: PortableAsset; path: string}>>();
  for (const kind of assetKinds) {
    const ids = new Map<string, {kind: AssetKind; asset: PortableAsset; path: string}>();
    (project.assets[kind] ?? []).forEach((asset, i) => {
      const entry = {kind, asset, path: assetPaths(project.manifest, kind)[i]};
      ids.set(asset.id, entry); byPath.set(entry.path, entry);
    });
    byKind.set(kind, ids);
  }
  return {byId: (kind: AssetKind, id: string) => byKind.get(kind)?.get(id), byPath: (path: string) => byPath.get(path)};
}
