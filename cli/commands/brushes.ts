// studio brushes: a private kit's brush assets, imported from packs you bought (lib/paint/brush-packs/engine/import-stamp-paint-pack.ts).
import { defineCommand } from 'citty';
import { refuseOptionsBeforeSubcommand } from '../command-flags.ts';

const importBrushesCommand = defineCommand({
  meta: {
    name: 'import',
    description: "Import a Procreate or Photoshop brush pack into a private kit, and measure each brush's profile.",
    about: "Into work/paint-kits/<kit>/brushes/<pack>/, replacing what's there: a .brushset, or the zip it came in, whose palettes (.swatches) and paper canvases (.procreate) come too; or a Photoshop .abr or .tpl, or a zip holding them. Writes each brush's tip, grain and dual, its Procreate preview (Photoshop files carry none), the papers, and manifest.json with each brush's own settings and the palettes; then measures on the GPU each brush's profile not yet stored (a few seconds a brush) into the pack's profiles/. With no archive, measures the pack already there: run it when a fill is refused for want of a profile. Prints what of each brush's settings didn't carry over.",
  },
  args: {
    archive: { type: 'positional', required: false, description: 'The .brushset, .abr or .tpl, or the pack zip holding them; left out, the pack already imported' },
    kit: { type: 'string', required: true, description: 'The kit it belongs to, work/paint-kits/<kit>/' },
    pack: { type: 'string', required: true, description: "The pack's folder in the kit's brushes/, as paint-kit.ts names it" },
  },
  async run({ args }) {
    const { existsSync } = await import('node:fs');
    const { join, relative } = await import('node:path');
    const { STUDIO_ROOT, STUDIO_PAINT_KITS_DIR } = await import('#lib/platform/project/engine/studio-project.ts');
    const { importStampPaintPack, measureStampPaintPackProfiles } = await import('#lib/paint/brush-packs/engine/import-stamp-paint-pack.ts');
    const { readStampPaintPackBrushSources, stampPaintPackSupport } = await import('#lib/paint/brush-packs/models/stamp-paint-pack.ts');
    const place = { kitsDir: STUDIO_PAINT_KITS_DIR, kit: args.kit, pack: args.pack }, started = Date.now();
    const outcomes = { measured: 0, kept: 0, refused: 0 };
    const onBrush = (name: string, outcome: keyof typeof outcomes | 'retrying', why?: string) => {
      if (outcome === 'retrying') return console.error(`brushes: measuring ${name} again in a fresh browser, its first try having failed: ${why}`);
      outcomes[outcome]++;
      if (outcome !== 'kept') console.error(`brushes: ${outcome === 'measured' ? 'measured' : 'couldn\'t measure'} ${name} (${outcomes.measured + outcomes.refused} so far, ${Math.round((Date.now() - started) / 1000)} s)`);
    };
    const { readPaintKitProbeMedium } = await import('#lib/paint/paint-kit/engine/paint-kit-probe-medium.ts');
    const measuring = { medium: (await readPaintKitProbeMedium(STUDIO_PAINT_KITS_DIR, args.kit)).medium, onBrush };
    const { dir, manifest, profiles } = args.archive ? await importStampPaintPack({ ...place, archive: args.archive }, measuring) : await measureStampPaintPackProfiles(place, measuring);
    if (args.archive) {
      const brushes = readStampPaintPackBrushSources(manifest);
      for (const [name, notes] of Object.entries(stampPaintPackSupport(manifest))) {
        const count = (level: string) => notes.filter((note) => note.level === level).length;
        const unsupported = notes.filter((note) => note.level === 'unsupported');
        const dual = brushes[name]?.dual ? ', dual' : '';
        console.log(`${name}${dual}: ${count('approximated')} approximated, ${count('inapplicable')} not applicable, ${count('unprobed')} past the probes, ${unsupported.length} unsupported${unsupported.length ? ` (${unsupported.map((note) => note.setting).join('; ')})` : ''}`);
      }
      const counts = [`${Object.keys(manifest.brushes).length} brushes`, `${Object.keys(manifest.palettes).length} palettes`, `${Object.keys(manifest.papers).length} papers`];
      console.error(`brushes: imported ${counts.join(', ')} into ${relative(STUDIO_ROOT, dir)}/`);
      const skipped = Object.keys(manifest.skipped);
      if (skipped.length) console.error(`brushes: not imported, their tips not being in the pack: ${skipped.join(', ')}`);
      if (manifest.app === 'photoshop') console.error('brushes: a Photoshop pack carries no previews; the sheet scores its brushes against its reference/ captures (npm run photoshop -- references), where it has them');
    }
    const refused = Object.entries(profiles).flatMap(([name, profile]) => (profile.kind === 'refused' ? [`${name} (${profile.why})`] : []));
    console.error(`brushes: profiles in ${relative(STUDIO_ROOT, dir)}/profiles/: ${outcomes.measured} measured, ${outcomes.kept} already stored, ${outcomes.refused} refused, in ${Math.round((Date.now() - started) / 1000)} s`);
    if (refused.length) console.error(`brushes: their probes read no profile, so no fill can plan with them: ${refused.join('; ')}`);
    if (!existsSync(join(STUDIO_PAINT_KITS_DIR, args.kit, 'paint-kit.ts'))) console.error(`brushes: work/paint-kits/${args.kit}/ has no paint-kit.ts yet; the paint skill says what goes in it`);
  },
});

const describeBrushesCommand = defineCommand({
  meta: {
    name: 'describe',
    description: "Print each of a kit's brushes as numbers to plan by: pressure, width, finest diameter, grain.",
    about: "Read from the packs imported here (they're private, so no doc holds them): the share of its size, opacity and flow (and anything else pressure moves, grain depth only where the brush rather than the paper's tooth answers it) kept at pressure 0.3, 0.6 and 1, outside a taper; its flow before pressure, and whether its tip parts as pressure falls; its visible width over its diameter at a few diameters, and the smallest diameter its profile holds, so the finest it plans; and whether it catches the paper's peaks.",
  },
  args: {
    kit: { type: 'string', required: true, description: 'The kit, work/paint-kits/<kit>/' },
  },
  async run({ args }) {
    const { STUDIO_PAINT_KITS_DIR } = await import('#lib/platform/project/engine/studio-project.ts');
    const { readWorkspaceKitBrushNumbers } = await import('#lib/paint/paint-kit/engine/workspace-paint-kit-brush-numbers.ts');
    const { paintKitBrushNumbersText } = await import('#lib/paint/paint-kit/models/paint-kit-brush-numbers.ts');
    console.log(paintKitBrushNumbersText(await readWorkspaceKitBrushNumbers(STUDIO_PAINT_KITS_DIR, args.kit)).join('\n'));
  },
});

export default defineCommand({
  meta: {
    name: 'brushes',
    description: "Import a private kit's brush packs, and print the numbers its brushes paint with.",
  },
  setup: refuseOptionsBeforeSubcommand,
  subCommands: { import: importBrushesCommand, describe: describeBrushesCommand },
});
