// rename-paint-kits-and-techniques.ts (vid-274): the one-pass rename behind splitting paint kits from techniques. Styles
// become paint kits (work/paint-kits/<kit>/paint-kit.ts), paint looks become techniques (lib/paint/techniques/,
// work/techniques/<name>/), and the passage layer's techniques, whose word looks take, become passage moves. Run it
// from a studio checkout whose work/ is at the commit before the rename: `node scripts/rename-paint-kits-and-techniques.ts`.
// It moves files with git (and each kit's untracked brushes/ with them), then rewrites imports, paths and names.
//
// Negative space: the character look catalog (LookCatalog, ClapperLook, a score's looks) keeps the word "look": a
// character's look is drawn by a technique or by a three.js renderer, so it isn't one. Prose in docs and skills that
// says "look" for a technique is edited by hand after this runs.

import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { dirname, join, posix, relative } from 'node:path';

const STUDIO = process.cwd();
const WORK = join(STUDIO, 'work');
const git = (cwd: string, ...args: string[]) => execFileSync('git', args, { cwd, encoding: 'utf8' });
const tracked = (cwd: string) => git(cwd, 'ls-files', '-z').split('\0').filter(Boolean);

// ---- which word each concept takes -------------------------------------------------------------------------------

/** The passage layer's word for what it used to call a technique. Change it here to rename them again. */
const MOVE = { word: 'move', Word: 'Move' };

// ---- moves: studio-relative path → new path ----------------------------------------------------------------------

const moves = new Map<string, string>();

function moveLibFolder(from: string, to: string, rename: (base: string) => string) {
  for (const file of tracked(STUDIO).filter((f) => f.startsWith(`${from}/`))) {
    const rest = file.slice(from.length + 1);
    moves.set(file, `${to}/${posix.join(posix.dirname(rest), rename(posix.basename(rest)))}`);
  }
}

moveLibFolder('lib/paint/style', 'lib/paint/paint-kit', (base) => ({
  'style.ts': 'paint-kit.ts',
  'style-brush-numbers.ts': 'paint-kit-brush-numbers.ts',
  'style-brush-numbers.test.ts': 'paint-kit-brush-numbers.test.ts',
  'project-styles.ts': 'project-paint-kits.ts',
  'project-styles.test.ts': 'project-paint-kits.test.ts',
  'style-packs.ts': 'paint-kit-packs.ts',
  'style-probe-medium.ts': 'paint-kit-probe-medium.ts',
  'workspace-pigment-style.ts': 'workspace-pigment-kit.ts',
  'workspace-style-brush-numbers.ts': 'workspace-paint-kit-brush-numbers.ts',
  'node-stamp-paint-styles.ts': 'node-paint-kits.ts',
  'stamp-paint-styles.ts': 'paint-kits.ts',
}[base] ?? base));

moveLibFolder('lib/paint/looks', 'lib/paint/techniques', (base) => base === 'look-catalog.ts' ? base : base
  .replace(/^look-/, 'technique-').replace(/^paint-look/, 'paint-technique').replace(/^line-look/, 'line-technique')
  .replace(/^painter-looks/, 'painter-techniques'));

for (const [from, to] of [
  ['lib/paint/painting/models/stamp-technique-catalogue.ts', `lib/paint/painting/models/stamp-${MOVE.word}-catalogue.ts`],
  ['lib/paint/painting/models/stamp-technique-catalogue.test.ts', `lib/paint/painting/models/stamp-${MOVE.word}-catalogue.test.ts`],
  ['lib/paint/painting/models/stamp-wet-techniques.ts', `lib/paint/painting/models/stamp-wet-${MOVE.word}s.ts`],
  ['lib/paint/document/models/painting-styles.ts', 'lib/paint/document/models/painting-paint-kits.ts'],
  ['lib/paint/document/studio/painting-still-styles.ts', 'lib/paint/document/studio/painting-still-paint-kits.ts'],
  ['lib/paint/brush-fidelity/models/brush-fidelity-style.ts', 'lib/paint/brush-fidelity/models/brush-fidelity-paint-kit.ts'],
  ['skills/paint/references/techniques.md', `skills/paint/references/${MOVE.word}s.md`],
  ['skills/paint/references/styles.md', 'skills/paint/references/paint-kits.md'],
  ['docs/private-styles.md', 'docs/private-paint-kits.md'],
] as const) moves.set(from, to);

/** Each workspace style's files that are its technique's, not its kit's, and the technique folder they go to. */
const TECHNIQUE_FILES: Readonly<Record<string, { technique: string; files: readonly string[] }>> = {
  'felt-tip': { technique: 'felt-tip', files: ['felt-tip.md', 'marker-bands.ts', 'marker-bands.test.ts', 'subject-painter.ts'] },
  gouache: { technique: 'gouache', files: ['subject-painter.ts'] },
  photoshop: { technique: 'oil', files: ['filbert-noise.ts', 'oil-ground.ts', 'oil-ground.test.ts', 'oil-passes.ts', 'oil-passes.test.ts', 'oil-surface-strokes.ts', 'subject-painter.ts'] },
  'stained-glass': { technique: 'stained-glass', files: ['backlight-gpu.ts', 'backlight.ts', 'impressions.ts', 'relief.ts', 'stock.ts', 'subject-painter.ts', 'subject-painter.test.ts', 'window.ts'] },
  watercolor: { technique: 'watercolor', files: ['subject-painter.ts'] },
};
const techniqueBase = (base: string) => base.replace(/^subject-painter/, 'technique');

for (const file of tracked(WORK).filter((f) => f.startsWith('styles/'))) {
  const [, kit, ...rest] = file.split('/');
  const inside = rest.join('/');
  const technique = TECHNIQUE_FILES[kit];
  const to = technique?.files.includes(inside)
    ? `techniques/${technique.technique}/${techniqueBase(inside)}`
    : `paint-kits/${kit}/${inside === 'style.ts' ? 'paint-kit.ts' : inside}`;
  moves.set(`work/${file}`, `work/${to}`);
}

// ---- names -------------------------------------------------------------------------------------------------------

/** Names whose generic rewrite would be vague, given in full. */
const STYLE_NAMES: Readonly<Record<string, string>> = {
  StampPaintStyleBrush: 'PaintKitBrushRead',
  projectStyleNames: 'projectPaintKitNames',
  projectStyleProblems: 'projectPaintKitProblems',
  writeProjectStylesModule: 'writeProjectPaintKitsModule',
  projectStylesModuleFor: 'projectPaintKitsModuleFor',
  stylesDirFor: 'paintKitsDirFor',
  listStyleNames: 'listPaintKitNames',
  styleAssetProblems: 'paintKitAssetProblems',
  readDeclaredStyles: 'readDeclaredPaintKits',
  DeclaredStyles: 'DeclaredPaintKits',
  declaredStyles: 'declaredPaintKits',
  styleDeclarationProblems: 'paintKitDeclarationProblems',
  STUDIO_STYLES_DIR: 'STUDIO_PAINT_KITS_DIR',
  readStyleFidelity: 'readPaintKitFidelity',
};

/** Words with "style" in them that are CSS, canvas or captions, never a paint kit. */
const NOT_A_STYLE = /stylex|StyleX|[Ss]tylesheet|StyleSheet|^(clickStyle|SfxClickStyle|fillStyle|strokeStyle|getComputedStyle|fontStyle|CSSStyleDeclaration|borderStyle|borderTopStyle|shotElementStyle|ladderFrameStyle|CaptionStyle|TickerRowStyle|noInlineStylePropRule|styled|unstyled|restyle|styleq|writeStyle|isStyleSubject|webStyleSubjects|reviewProofGroundStyles|SFX_CLICK_STYLES|SHOT_CANVAS_STYLE|SHOT_FILTER_CANVAS_STYLE)$/;

function kitName(word: string): string {
  if (NOT_A_STYLE.test(word)) return word;
  if (Object.hasOwn(STYLE_NAMES, word)) return STYLE_NAMES[word];
  return word
    .replace('StampPaintStyle', 'PaintKit').replace('stampPaintStyle', 'paintKit')
    .replace('StampStyle', 'PaintKit').replace('stampStyle', 'paintKit').replace('STAMP_STYLE', 'PAINT_KIT')
    .replace('Style', 'Kit').replace('style', 'kit').replace('STYLE', 'KIT');
}

/** The paint look system's own names, each renamed Look → Technique; the character look catalog's are left. */
const LOOK_NAMES = new Set(`checkLookGraph checkLookLeading createGouacheLook createLineLook createPencilLook createWatercolorLook defineLook deriveLook
  GOUACHE_LOOK_DEFAULTS LOOK_HELD_TOKEN LOOK_PIGMENT_BATCH LOOK_STROKE_LEAST_STEPS LOOK_STROKE_STOP LOOK_TRACE_KIND LookAddition LookCame
  lookCanvasSoFar lookDraw LookDraw LookDrawingAccess LookGlassPiece LookGraph lookLeadFaults LookLeadFaults lookLeadNarrows LookLeadRules
  LookOutsideImage LookPaneCutSettings lookPaneMap LookPaneMap LookPaneMapSettings LookPaneOf LookPaneRule lookPictureSurface lookPigmentLayers
  LookPigmentMark LookPlace lookPlanes LookPosedSubject LookProcess lookQuietLay LookRedraw lookRefineDraw lookRefineLayer LookRefinePass
  LookRefineSettings LookRefineStroke lookRefineStrokes lookSheetFigure LookSheetRedraw lookSheets LookSheetSoFar LookStep lookStillReference
  lookStrokeDeparts lookStrokeField LookStrokeField lookStrokeFootprints lookStrokeHeldSpan lookSurfaceBanks lookSurfaceBirths LookSurfaceFill
  lookSurfaceFillClips LookSurfaceFootprint LookSurfacePane lookSurfacePaneCut LookSurfaceSite lookSurfaceSites lookSurfaceSlot PaintLook printLook
  resolveLook WATERCOLOR_LOOK_PAPER watercolorLook gouacheLook lineLook pencilLook blueContourLook inkPunchLook oilLook feltTipLook stainedGlassLook
  clapperGlassLook ringerGlassLook bellGlassLook`.split(/\s+/).filter(Boolean));

const techniqueName = (word: string) => word.replace('Look', 'Technique').replace('look', 'technique').replace('LOOK', 'TECHNIQUE');

/** The passage layer's names and words with "technique" in them, renamed to MOVE. */
const moveName = (word: string) => word.replace('Technique', MOVE.Word).replace('technique', MOVE.word);

// ---- which files take which rewrite ------------------------------------------------------------------------------

/** Files outside lib/paint that speak only of paint styles, whose every "style" is a paint kit's. */
const PAINT_STYLE_FILES = new Set(['cli/commands/brushes.ts', 'docs/brush-engine.md', 'docs/photoshop-capture.md', 'docs/private-paint-kits.md',
  'lib/platform/project/models/capability.ts', 'lib/platform/project/engine/studio-project.ts', 'lib/platform/project/engine/studio-workspace.ts',
  'lint/structural/project-declaration.ts', 'lint/structural/check-context.ts', 'lint/structural/checks/import-policy.ts',
  'lint/structural/checks/brush-assets.ts', 'lint/structural/checks/brush-assets.test.ts', 'lib/output/render/engine/project-bundle.ts',
  'lib/output/render/engine/studio-app-project-modules.ts', 'lib/output/render/engine/render-drawings-watch.ts',
  'lib/output/render/engine/render-preflight.ts', 'lib/output/render/engine/render-ledger.ts', 'lib/platform/remote/engine/remote-upload.ts',
  'lib/output/render/engine/render-paint-cache.ts', 'lib/output/render/engine/render-drawings-watch.test.ts',
  'lib/platform/project/models/workspace-seed-plan.test.ts', 'lint/workspace-check.ts', 'lint/policy/studio-tree.test.ts',
  'lint/structural/checks/import-policy.test.ts', 'lint/structural/checks/model-purity.test.ts', 'lint/structural/checks/frame-determinism.test.ts',
  'skills/studio-setup/SKILL.md', 'work/projects/2026-11-clapper-sitcom/tools/wanted-block.ts', 'lib/output/render/engine/tsx-test-hooks.ts', 'types.d.ts']);
const isPaintStyleFile = (path: string) =>
  ['lib/paint/', 'work/paint-kits/', 'work/techniques/', 'skills/paint/', 'harness/'].some((dir) => path.startsWith(dir)) ||
  /(^|\/)project\.ts$/.test(path) || PAINT_STYLE_FILES.has(path);

/** A file of the paint look system, whose every "look" is a technique (the catalog's file aside). */
const isTechniqueFile = (path: string) =>
  (path.startsWith('lib/paint/techniques/') && !path.endsWith('look-catalog.ts')) || path.startsWith('work/techniques/');

/** A file of the passage layer, whose every "technique" is a passage move. */
const isPassageFile = (path: string, text: string) =>
  ['lib/paint/painting/', 'lib/paint/gate/', 'lib/paint/studies/', 'skills/paint/'].some((dir) => path.startsWith(dir)) ||
  ['docs/brush-engine.md', 'lib/paint/document/models/painting-document.ts', 'lib/paint/document/models/bloom-rims.painting.ts',
    'work/styles/watercolor/passages.ts', 'work/styles/watercolor/watercolor.md'].includes(path) || /StampTechnique/.test(text);

// ---- rewriting ---------------------------------------------------------------------------------------------------

const IDENT = /[A-Za-z_$][\w$]*/g;
const STYLE_WORD = /((?<=[\w$)\]])\.)?\b([\w$]*(?:[Ss]tyle|STYLE)[\w$]*)\b(=?)(?=(\.\w)?)/g;
/** DOM nodes whose .style is CSS. */
const DOM_STYLE = /\b(page|holder|canvas|el|element|div|node|pin)\.style\b/g;
const KIT_NAMES = ['watercolor', 'gouache', 'photoshop', 'photoshop-flat', 'crayon', 'felt-tip', 'stained-glass'];

/** Every name a paint-style file declares or uses with "style" in it, so the files that import it follow. */
const kitRenames = new Map<string, string>();

/** The passage layer's rename, on a file's text as it was, before paths take the word "technique". */
const renameMoves = (path: string, text: string) => isPassageFile(path, text) ? text.replace(/\b[\w$]*[Tt]echnique[\w$]*\b/g, moveName) : text;

function rewriteWords(path: string, text: string): string {
  const code = /\.(ts|tsx|mjs|js)$/.test(path);
  text = text.replace(IDENT, (word) => (LOOK_NAMES.has(word) ? techniqueName(word) : kitRenames.get(word) ?? word));
  text = text.replace(new RegExp(`\\bstyle:\\s*(['"])(${KIT_NAMES.join('|')})\\1`, 'g'), 'kit: $1$2$1');
  if (isTechniqueFile(path)) text = text.replace(/\b(looks?|Looks?|LOOKS?)\b(?!-catalog)/g, techniqueName);
  if (isPaintStyleFile(path)) {
    // The workspace folder, as a path segment in a string.
    text = text.replace(/(?<=['"`/])styles(?=['"/`])/g, 'paint-kits');
    text = text.replace(/(?<![\w.-])style\.ts\b/g, 'paint-kit.ts').replace(DOM_STYLE, '$1.ⓢtyle');
    text = text.replace(STYLE_WORD, (whole, dot: string | undefined, word: string, eq: string, member: string | undefined) => {
      // JSX's style={…} and a DOM node's .style.width are CSS.
      if (word === 'style' && (eq || (dot && member))) return whole;
      return `${dot ?? ''}${code ? kitName(word) : proseKitName(word)}${eq}`;
    });
    text = text.replaceAll('.ⓢtyle', '.style');
    // Prose's "paint kit" where it fell inside code: a flag, a placeholder, a field.
    if (!code) {
      text = text.replaceAll('--paint kit', '--kit').replaceAll('<paint kit>', '<kit>').replace(/\{paint kit([:,])/g, '{kit$1')
        .replaceAll('paint kits: [', 'paintKits: [').replace(/project(['’]s) `paint-kits`/g, 'project$1 `paintKits`');
    }
  }
  return text;
}

/** In prose, a style is a paint kit; a name in backticks is code. */
function proseKitName(word: string): string {
  if (/^[Ss]tyles?$/.test(word)) return word.replace(/^[Ss]tyle/, (s) => (s[0] === 'S' ? 'Paint kit' : 'paint kit'));
  return kitName(word);
}

/** The alias a workspace path is imported by, for a kit's or a technique's file. */
const workspaceAlias = (p: string) => {
  if (p.startsWith('work/paint-kits/')) return `#paint-kits/${p.slice(16)}`;
  return p.startsWith('work/techniques/') ? `#techniques/${p.slice(16)}` : undefined;
};
/** Whether two workspace paths sit in one kit's or one technique's folder. */
const sameHome = (a: string, b: string) => a.split('/').slice(0, 3).join('/') === b.split('/').slice(0, 3).join('/');
const workspaceRelative = (p: string) => p.replace(/^work\//, '');

/** Rewrites one import specifier written in `fromFile` (its old path) to where its target now lives. */
function rewriteSpecifier(spec: string, fromOld: string, fromNew: string): string {
  let targetOld: string | undefined;
  if (spec.startsWith('#lib/')) targetOld = `lib/${spec.slice(5)}`;
  else if (spec.startsWith('#styles/')) targetOld = `work/styles/${spec.slice(8)}`;
  else if (spec.startsWith('.')) targetOld = posix.normalize(posix.join(posix.dirname(fromOld), spec));
  if (!targetOld) return spec;
  const targetNew = moves.get(targetOld) ?? targetOld;
  if (targetNew === targetOld && fromNew === fromOld) return spec;
  if (spec.startsWith('#lib/')) return `#lib/${targetNew.slice(4)}`;
  if (spec.startsWith('#styles/')) return workspaceAlias(targetNew) ?? spec;
  // A relative import stays relative while both ends sit in one kit's or one technique's folder.
  if (fromNew.startsWith('work/') && targetNew.startsWith('work/') && !sameHome(fromNew, targetNew)) return workspaceAlias(targetNew) ?? spec;
  const rel = posix.relative(posix.dirname(fromNew), targetNew);
  return rel.startsWith('.') ? rel : `./${rel}`;
}

function rewriteImports(text: string, fromOld: string, fromNew: string): string {
  return text.replace(/((?:from|import)\s*\(?\s*)(['"])([^'"]+)\2/g, (_whole, lead: string, quote: string, spec: string) =>
    `${lead}${quote}${rewriteSpecifier(spec, fromOld, fromNew)}${quote}`);
}

/** Old repo paths and their bare names, mentioned in prose and configs, longest first. */
function rewritePaths(text: string): string {
  const pairs = [...moves].flatMap(([from, to]) => {
    const [a, b] = [posix.basename(from), posix.basename(to)];
    // A file's own name, as comments cite it; subject-painter.ts is also the engine's, so it's left to its paths.
    const bare = a !== b && a.includes('-') && !a.startsWith('subject-painter') ? [[a, b]] : [];
    return [[from, to], [workspaceRelative(from), workspaceRelative(to)]].concat(bare);
  });
  pairs.push(['lib/paint/style/', 'lib/paint/paint-kit/'], ['lib/paint/looks/', 'lib/paint/techniques/'], ['lib/paint/style', 'lib/paint/paint-kit'],
    ['lib/paint/looks', 'lib/paint/techniques'], ['work/styles/', 'work/paint-kits/'], ['work/styles', 'work/paint-kits'], ['styles/*/brushes', 'paint-kits/*/brushes'], ['#styles/*', '#paint-kits/*'], ['#styles/', '#paint-kits/'], ['@stamp-paint-styles', '@paint-kits'],
    ['stamp-paint-styles.ts', 'paint-kits.ts'], ['paint/style/', 'paint/paint-kit/'],
    ['painting styles', 'paint kits'], ['"work/styles"', '"work/paint-kits", "work/techniques"'], ['stamp-paint styles', 'paint kits'], ['stamp-paint style', 'paint kit'], ["'styles/*/brushes'", "'paint-kits/*/brushes'"]);
  for (const [from, to] of pairs.toSorted((a, b) => b[0].length - a[0].length)) text = text.split(from).join(to);
  return text;
}

// ---- run ---------------------------------------------------------------------------------------------------------

const studioFiles = tracked(STUDIO).filter((f) => !f.startsWith('work/'));
const workFiles = tracked(WORK).map((f) => `work/${f}`).filter((f) =>
  /^work\/(styles|brands|projects\/2026-11-clapper-sitcom)\//.test(f) || f === 'work/arch-baseline.json' || f === 'work/.gitignore');
const TEXT = /\.(ts|tsx|mjs|js|json|md|sh|css)$|(^|\/)(pre-commit|pre-push|post-checkout|\.gitignore)$/;

const files = [...studioFiles, ...workFiles].filter((f) => TEXT.test(f));
for (const file of files.filter((f) => /\.(ts|tsx)$/.test(f) && isPaintStyleFile(moves.get(f) ?? f))) {
  for (const [, , word] of readFileSync(join(STUDIO, file), 'utf8').matchAll(STYLE_WORD)) {
    if (!/^(style|styles|Style|Styles)$/.test(word) && kitName(word) !== word) kitRenames.set(word, kitName(word));
  }
}

for (const fromOld of files) {
  const fromNew = moves.get(fromOld) ?? fromOld;
  const before = readFileSync(join(STUDIO, fromOld), 'utf8');
  let text = renameMoves(fromOld, before);
  if (/\.(ts|tsx|mjs|js)$/.test(fromOld)) text = rewriteImports(text, fromOld, fromNew);
  text = rewriteWords(fromNew, rewritePaths(text));
  if (text !== before) writeFileSync(join(STUDIO, fromOld), text);
}

for (const [from, to] of moves) {
  const repo = from.startsWith('work/') ? WORK : STUDIO;
  const rel = (p: string) => relative(repo, join(STUDIO, p));
  mkdirSync(dirname(join(STUDIO, to)), { recursive: true });
  git(repo, 'mv', rel(from), rel(to));
}

// Each kit's brushes are licensed and untracked, so git leaves them; they go where the kit now lives.
for (const kit of ['crayon', 'felt-tip', 'gouache', 'photoshop', 'photoshop-flat', 'stained-glass', 'watercolor']) {
  const from = join(WORK, 'styles', kit, 'brushes');
  if (existsSync(from)) renameSync(from, join(WORK, 'paint-kits', kit, 'brushes'));
}

const pkg = join(STUDIO, 'package.json');
writeFileSync(pkg, readFileSync(pkg, 'utf8').replace('"#paint-kits/*": "./work/paint-kits/*",', '"#paint-kits/*": "./work/paint-kits/*",\n    "#techniques/*": "./work/techniques/*",'));
console.log(`moved ${moves.size} files`);
