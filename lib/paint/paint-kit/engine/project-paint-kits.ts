// project-paint-kits.ts: the private kits a project.ts names, checked from work/paint-kits/<name>/ before a bundle: each
// pack a paint-kit.ts lists must be imported here, at the studio's asset version, with every file its manifest lists. A
// failing kit stops the bundle, listing each file with the pack's `source`. A passing one goes into
// generated/paint-kits.ts (aliased `@paint-kits`), importing its paint-kit.ts, manifests, its brushes'
// profiles at their keys now (paint-kit-packs.ts) and images. A brush with none stored doesn't stop the bundle: only a
// fill with it is refused.
//
// Stays free of import.meta: lib/output/render/engine/project-bundle.ts imports it, and the Remotion CLI bundles that to
// CommonJS. So work/paint-kits is found from the project's folder, and project.ts and paint-kit.ts are read with require,
// which Node strips of types.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { basename, dirname, join, relative, resolve } from 'node:path';
import type { ProjectDeclaration } from '#lib/platform/project/models/capability.ts';
import { STAMP_PAINT_PACK_MANIFEST, type StampPaintPack } from '#lib/paint/brush-packs/models/stamp-paint-pack.ts';
import { resolvePaintKit, paintKitImages, type PaintKit } from '../models/paint-kit.ts';
import { readImportedStampPaintPack, readStampPaintPackGeneration } from '#lib/paint/brush-packs/engine/stamp-paint-pack-files.ts';
import { readPaintKitPacks, paintKitProfiledPacks } from './paint-kit-packs.ts';

const paintKitsDirFor = (projectDir: string) => join(resolve(projectDir), '..', '..', 'paint-kits');
const requireDefault = <T>(file: string) => (createRequire(file)(file) as { default: T }).default;
const projectPaintKitsModuleFor = (projectDir: string) => join(resolve(projectDir), 'generated', 'paint-kits.ts');

const listPaintKitNames = (kitsDir: string) => (existsSync(kitsDir) ? readdirSync(kitsDir).filter((d) => existsSync(join(kitsDir, d, 'paint-kit.ts'))) : []);

/** What's wrong with one kit's imported packs on this machine, a line each; none when it can paint. */
function paintKitAssetProblems(dir: string, kit: PaintKit): string[] {
  const manifests = new Map<string, StampPaintPack>();
  const packProblems = Object.entries(kit.packs).flatMap(([pack, { source }]) => {
    let imported: ReturnType<typeof readImportedStampPaintPack>;
    try {
      imported = readImportedStampPaintPack(join(dir, 'brushes', pack));
    } catch (error) {
      return [`  brushes/${pack}/: ${error instanceof Error ? error.message : String(error)} (${source})`];
    }
    if (!imported) return [`  brushes/${pack}/: not imported: ${source}`];
    const { dir: generation, manifest } = imported;
    manifests.set(pack, manifest);
    return manifest.files.filter((file) => !existsSync(join(generation, file))).map((file) => `  brushes/${pack}/${file}: ${source}`);
  });
  // A pack that isn't imported is reported above; its brushes can't be looked for until it is.
  const brushProblems = Object.entries(kit.brushes).flatMap(([name, { pack, brush }]) => {
    if (!kit.packs[pack]) return [`  brushes.${name}: names the pack ${pack}, which isn't in packs`];
    const manifest = manifests.get(pack);
    return manifest && !manifest.brushes[brush] ? [`  brushes.${name}: ${pack} has no brush ${JSON.stringify(brush)}; import it again from ${kit.packs[pack].source}`] : [];
  });
  const paperImages = { 'paper.image': kit.paper.image, 'paper.grain': kit.paper.grain?.image };
  const paperProblems = Object.entries(paperImages).flatMap(([name, image]) => {
    if (!image) return [];
    if (!kit.packs[image.pack]) return [`  ${name}: names the pack ${image.pack}, which isn't in packs`];
    const manifest = manifests.get(image.pack);
    return manifest && !manifest.files.includes(image.file) ? [`  ${name}: ${image.pack} has no file ${image.file}; import it again from ${kit.packs[image.pack].source}`] : [];
  });
  return [...packProblems, ...brushProblems, ...paperProblems];
}

/** The kits `projectDir`'s project.ts names, which its bundle serves alone: none for a project with no project.ts. */
export function projectPaintKitNames(projectDir: string): readonly string[] {
  const declarationFile = join(resolve(projectDir), 'project.ts');
  return existsSync(declarationFile) ? requireDefault<ProjectDeclaration>(declarationFile).paintKits ?? [] : [];
}

/** What's wrong with the kit `name` in `kitsDir`, a line each under one problem; none when it paints. */
function paintKitProblems(kitsDir: string, name: string, project: string): string[] {
  const file = join(kitsDir, name, 'paint-kit.ts');
  if (!existsSync(file)) {
    return [`paintKits: ${project}'s project.ts names ${JSON.stringify(name)}, which isn't a kit (work/paint-kits/ has ${listPaintKitNames(kitsDir).join(', ') || 'none'})`];
  }
  const lines = paintKitAssetProblems(join(kitsDir, name), requireDefault<PaintKit>(file));
  return lines.length ? [`paintKits: ${name} can't paint until its packs are imported in work/paint-kits/${name}/ (brushes/ isn't in git, so each machine imports its own; studio brushes import --help):\n${lines.join('\n')}`] : [];
}

/** What's wrong with the kits the project names, a problem each (a kit's own lines under it); none when all paint. */
export function projectPaintKitProblems(projectDir: string): string[] {
  const project = basename(resolve(projectDir));
  return projectPaintKitNames(projectDir).flatMap((name) => paintKitProblems(paintKitsDirFor(projectDir), name, project));
}

/**
 * The `@paint-kits` module serving `names`, each checked already, importing by `from` (a path to its import
 * specifier), with `refusals` (statements on `kits`) before its export. A kit's images are imported by name, so
 * naming another brush or paper needs the module again.
 */
function paintKitsModuleSource(kitsDir: string, names: readonly string[], from: (path: string) => string, header: string, refusals: readonly string[] = []): string {
  const imports: string[] = [], entries: string[] = [];
  names.forEach((name, s) => {
    const dir = join(kitsDir, name);
    const kit = requireDefault<PaintKit>(join(dir, 'paint-kit.ts'));
    const packs = Object.keys(kit.packs);
    // Resolved once per pack, so the manifest and images imported are one generation's. One published since the check
    // was made is whole by construction (replaceStampPaintPack), so it's served unchecked rather than mixed.
    const generations = Object.fromEntries(packs.map((pack) => [pack, readStampPaintPackGeneration(join(dir, 'brushes', pack))]));
    const read = readPaintKitPacks(kitsDir, name, kit, generations);
    const images = paintKitImages(resolvePaintKit(name, kit, paintKitProfiledPacks(read)));
    imports.push(`import kit${s} from ${from(join(dir, 'paint-kit.ts'))};`);
    packs.forEach((pack, p) => imports.push(`import manifest${s}_${p} from ${from(join(generations[pack].dir, STAMP_PAINT_PACK_MANIFEST))};`));
    const profiles = packs.map((pack, p) => Object.entries(read[pack].profileFiles).map(([brush, file], b) => {
      imports.push(`import profile${s}_${p}_${b} from ${from(file)};`);
      return `${JSON.stringify(brush)}: profile${s}_${p}_${b}`;
    }));
    images.forEach(({ pack, file }, i) => imports.push(`import image${s}_${i} from ${from(join(generations[pack].dir, file))};`));
    entries.push(
      `  ${JSON.stringify(name)}: {`,
      `    kit: kit${s},`,
      `    manifests: { ${packs.map((pack, p) => `${JSON.stringify(pack)}: manifest${s}_${p}`).join(', ')} },`,
      `    profiles: { ${packs.map((pack, p) => `${JSON.stringify(pack)}: ${profiles[p].length ? `{ ${profiles[p].join(', ')} }` : '{}'}`).join(', ')} },`,
      `    images: {`,
      ...images.map(({ pack, file }, i) => `      ${JSON.stringify(`${pack}/${file}`)}: image${s}_${i},`),
      '    },',
      '  },',
    );
  });
  return [header, ...imports, '', 'const kits = {', ...entries, '};', ...refusals, 'export default kits;', ''].join('\n');
}

/**
 * Checks each kit the project names, throwing with every problem at once, then rewrites generated/paint-kits.ts
 * and returns its path.
 */
export function writeProjectPaintKitsModule(projectDir: string): string {
  const problems = projectPaintKitProblems(projectDir);
  if (problems.length) throw new Error(problems.join('\n'));
  const path = projectPaintKitsModuleFor(projectDir);
  const from = (p: string) => JSON.stringify(relative(dirname(path), p).split('\\').join('/'));
  const header = "// Written on every bundle from the project's project.ts (lib/paint/paint-kit/engine/project-paint-kits.ts): the kits it names. Edits here are lost.";
  const module = paintKitsModuleSource(paintKitsDirFor(projectDir), projectPaintKitNames(projectDir), from, header);
  mkdirSync(dirname(path), { recursive: true });
  if (!existsSync(path) || readFileSync(path, 'utf8') !== module) writeFileSync(path, module);
  return path;
}

/** The workspace's `@paint-kits` for the studio app: its source, and the kit files it was made from. */
export type WorkspacePaintKitsModule = { source: string; kitFiles: readonly string[] };

/**
 * `@paint-kits` for the studio app's preview player, which plays any project from one page: every kit in
 * `kitsDir`, imported by absolute path. A kit that can't paint on this machine is there as a getter throwing its
 * problems, so only a scene painting with it fails, and says why.
 */
export function workspacePaintKitsModule(kitsDir: string): WorkspacePaintKitsModule {
  const names = listPaintKitNames(kitsDir);
  const problems = new Map(names.map((name) => [name, paintKitProblems(kitsDir, name, 'the workspace')]));
  const painting = names.filter((name) => !problems.get(name)!.length);
  const header = '// The studio app\'s @paint-kits (lib/paint/paint-kit/engine/project-paint-kits.ts): every workspace kit.';
  const refusals = names.filter((name) => problems.get(name)!.length).map((name) =>
    `Object.defineProperty(kits, ${JSON.stringify(name)}, { get() { throw new Error(${JSON.stringify(problems.get(name)!.join('\n'))}); } });`);
  const source = paintKitsModuleSource(kitsDir, painting, (p) => JSON.stringify(p), header, refusals);
  return { source, kitFiles: names.map((name) => join(kitsDir, name, 'paint-kit.ts')) };
}
