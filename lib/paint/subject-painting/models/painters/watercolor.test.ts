import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AnyApplication, LayerNode } from '#lib/paint/document/models/painting-document.ts';
import type { SurfaceEvidence } from '#lib/paint/subject/models/subject-evidence.ts';
import { SUBJECT_HIDDEN, subjectVisible, type SubjectArea } from '#lib/paint/subject/models/subject-geometry.ts';
import { requireSubjectEvidence } from '#lib/paint/subject/models/subject-check.ts';
import { defineSubject, type Subject } from '#lib/paint/subject/models/subject.ts';
import { GOUACHE_SUBJECT_DEFAULTS, paintGouacheSubject, type GouacheSubjectBinding } from './gouache.ts';
import type { LitSubject } from './subject-light-zones.ts';
import { paintWatercolorSubject, WATERCOLOR_SUBJECT_DEFAULTS, type WatercolorSubjectBinding, type WatercolorSubjectOptions } from './watercolor.ts';

const rect = (x0: number, y0: number, x1: number, y1: number): SubjectArea => ({ rings: [[{ x: x0, y: y0 }, { x: x1, y: y0 }, { x: x1, y: y1 }, { x: x0, y: y1 }]] });

/** A ball's surface over 160 px square, as a projection would sample it: every area below lies on it. */
function ballSurface(): SurfaceEvidence {
  const cell = 4, columns = 41, rows = 41, size = columns * rows;
  const coverage = new Float32Array(size), normals = new Float32Array(3 * size), depth = new Float32Array(size);
  for (let j = 0; j < rows; j++) {
    for (let i = 0; i < columns; i++) {
      const at = j * columns + i, x = (i * cell - 80) / 100, y = (j * cell - 80) / 100, r = Math.hypot(x, y);
      coverage[at] = 100 * (1 - r);
      if (r >= 1) continue;
      const z = Math.sqrt(1 - r * r);
      normals.set([x, y, z], 3 * at);
      depth[at] = 200 - 100 * z;
    }
  }
  return { convention: 'view-x-right-y-down-z-toward-viewer', layout: { x0: 0, y0: 0, cell, columns, rows }, coverage, normals, depth, part: new Int16Array(columns * rows).fill(-1), restPosition: new Float32Array(3 * columns * rows) };
}

const keyLight = { x: -0.5, y: -0.6, z: 0.62 }, keyLength = Math.hypot(keyLight.x, keyLight.y, keyLight.z);

/**
 * A frog of rectangles on a ball's surface, lit from the top left; its arm is on the far side, or hidden; `bib` adds a
 * cream belly marking; `belly` is the belly's material.
 */
const frog = (armShows = true, bib = false, belly: 'skin' | 'sand' = 'skin') => defineSubject({
  id: 'frog',
  materials: [
    { id: 'skin', localColor: '#5e9b3c' }, { id: 'ink', localColor: '#1a1a1a', preserveLocalColor: true }, { id: 'cream', localColor: '#f4ecd0' }, { id: 'sand', localColor: '#c8a860' },
  ],
  parts: [
    { id: 'body', material: 'skin', visibility: subjectVisible(rect(20, 60, 140, 110)) },
    { id: 'belly', material: belly, tags: ['belly'], visibility: subjectVisible(rect(40, 110, 120, 140)) },
    { id: 'head', material: 'skin', visibility: subjectVisible(rect(40, 15, 120, 60)) },
    { id: 'arm', material: 'skin', side: 'far', visibility: armShows ? subjectVisible(rect(140, 70, 152, 100)) : SUBJECT_HIDDEN },
  ],
  features: [
    { kind: 'landmark', id: 'eye-left', owner: 'head', groups: ['face'], tags: ['eye'], visibility: subjectVisible({ at: { x: 60, y: 30 } }) },
    { kind: 'landmark', id: 'eye-right', owner: 'head', groups: ['face'], tags: ['eye'], visibility: subjectVisible({ at: { x: 100, y: 30 } }) },
    { kind: 'region', id: 'mouth', owner: 'head', material: 'ink', groups: ['face'], visibility: subjectVisible(rect(70, 45, 90, 52)) },
    { kind: 'region', id: 'bib', owner: 'body', material: 'cream', tags: ['belly'], visibility: bib ? subjectVisible(rect(50, 80, 110, 106)) : SUBJECT_HIDDEN },
    { kind: 'path', id: 'brow', owner: 'head', groups: ['face'], line: 'authored', visibility: subjectVisible({ runs: [{ points: [{ x: 55, y: 22 }, { x: 65, y: 20 }], closed: false }] }) },
  ],
  frames: [{ id: 'face', owner: 'head', from: { kind: 'landmarks', left: 'eye-left', right: 'eye-right' } }],
  silhouette: subjectVisible({ rings: [[{ x: 20, y: 15 }, { x: 152, y: 15 }, { x: 152, y: 140 }, { x: 20, y: 140 }]] }),
  surface: ballSurface(),
  illumination: { convention: 'view-x-right-y-down-z-toward-viewer', key: { direction: { x: keyLight.x / keyLength, y: keyLight.y / keyLength, z: keyLight.z / keyLength }, intensity: 1 }, fills: [] },
});

const brush = (name: string) => ({ style: 'test', brush: name });
const watercolorBinding: WatercolorSubjectBinding = {
  brushes: { wash: brush('wash'), wet: brush('wet'), mark: brush('mark'), texture: brush('texture'), detail: brush('detail'), line: brush('line') },
  pigments: { cool: '#3050a0', warm: '#6a4a30', sky: '#5090c0' },
};
const gouacheBinding: GouacheSubjectBinding = { brushes: { block: brush('block'), detail: brush('detail') }, paperColor: '#f6efde' };

/** `subject` as the painters read it: it carries its surface and light, or the test fails here. */
function lit(subject: Subject): LitSubject {
  const checked = requireSubjectEvidence(subject, ['surface', 'illumination'], 'test');
  if (!checked.ok) throw new Error('the fixture carries no surface or light');
  return checked.value;
}
/** Each painter, its options over its defaults; gouache with its contours on, as its look draws it. */
const painters = {
  watercolor: (subject: Subject, options: { shadowDepth?: number } = {}) => paintWatercolorSubject(lit(subject), watercolorBinding, Object.assign({}, WATERCOLOR_SUBJECT_DEFAULTS, options)),
  gouache: (subject: Subject, options: { shadowDepth?: number } = {}) => paintGouacheSubject(lit(subject), gouacheBinding, Object.assign({}, GOUACHE_SUBJECT_DEFAULTS, { contours: true }, options)),
};

const applicationsOf = (layers: readonly LayerNode[]): AnyApplication[] =>
  layers.flatMap((node) => [...applicationsOf(node.children ?? []), ...(node.washes ?? []).flatMap(({ applications }) => applications)]);
/** Every application in the layers keyed `key`. */
const applicationsIn = (layers: readonly LayerNode[], key: string) => applicationsOf(layers.filter((layer) => layer.key === key));
/** Every key the layers hold: layers', washes' and applications'. */
function documentKeys(layers: readonly LayerNode[], into = new Set<string>()): Set<string> {
  for (const node of layers) {
    into.add(node.key);
    documentKeys(node.children ?? [], into);
    for (const wash of node.washes ?? []) {
      into.add(wash.key);
      for (const { key } of wash.applications) if (key) into.add(key);
    }
  }
  return into;
}
/** The rings of each region footprint, once each. */
const footprintRings = (footprints: readonly { kind: string; region?: { kind: string; rings?: unknown } }[]) =>
  [...new Set(footprints.map((footprint) => JSON.stringify(footprint.kind === 'region' && footprint.region?.kind === 'polygon' && footprint.region.rings)))];
const seeds = (layers: readonly LayerNode[]) => new Set(applicationsOf(layers).map(({ key, seed }) => `${key} ${seed}`));

for (const [name, paint] of Object.entries(painters)) {
  test(`${name}: a part given a material of its own splits off its wash and light, and no other part's key or seed moves`, () => {
    const before = seeds(paint(frog())), after = seeds(paint(frog(true, false, 'sand')));
    const added = [...after].filter((each) => !before.has(each));
    assert.ok(added.length > 0 && added.every((each) => each.includes('material:sand')), `added: ${added.join(', ')}`);
    // The skin wash, now without the belly, keeps its key and seed: only what changed where is repainted.
    assert.deepEqual([...before].filter((each) => !after.has(each) && !each.includes('material:skin')), []);
  });

  test(`${name}: hiding a far part drops only its far band and its stretch of the silhouette`, () => {
    const hidden = documentKeys(paint(frog(false)));
    assert.deepEqual([...documentKeys(paint(frog()))].filter((each) => !hidden.has(each) && !each.startsWith('frog.lines.silhouette.part:arm')), ['frog.light.far.material:skin']);
  });

  test(`${name}: shadowDepth 0 lays no shade at all, and an option out of range is refused`, () => {
    assert.ok(!paint(frog(), { shadowDepth: 0 }).some(({ key }) => key === 'frog.light'));
    assert.throws(() => paint(frog(), { shadowDepth: 3 }), /shadowDepth is 3, outside 0\.\.2/);
  });

  test(`${name}: a pupil keeps the paper of the lighter glint inside it, and the form keeps a cream marking's`, () => {
    const glint = rect(76, 30, 82, 36);
    const eyed = defineSubject({
      id: 'frog',
      materials: [{ id: 'skin', localColor: '#5e9b3c' }, { id: 'iris', localColor: '#2a2016' }, { id: 'shine', localColor: '#fbfaf4' }],
      parts: [{ id: 'head', material: 'skin', visibility: subjectVisible(rect(40, 15, 120, 60)) }],
      features: [
        { kind: 'region', id: 'pupil', owner: 'head', material: 'iris', visibility: subjectVisible(rect(70, 25, 90, 45)) },
        { kind: 'region', id: 'glint', owner: 'head', material: 'shine', visibility: subjectVisible(glint) },
      ],
      frames: [],
      silhouette: subjectVisible(rect(40, 15, 120, 60)),
      surface: ballSurface(),
      illumination: frog().illumination,
    });
    const pupil = applicationsOf(paint(eyed)).find(({ key }) => key === 'frog.features.feature:pupil');
    assert.deepEqual(footprintRings(pupil && 'reserves' in pupil ? pupil.reserves ?? [] : []), [JSON.stringify(glint.rings)]);
    const form = applicationsIn(paint(frog(true, true)), 'frog.form').flatMap((application) => ('reserves' in application ? application.reserves ?? [] : []));
    assert.deepEqual(footprintRings(form), [JSON.stringify(rect(50, 80, 110, 106).rings)]);
  });
}

/** The frog's form washes: each application's area and clips, as the form layer lays them. */
const formAreas = (layers: readonly LayerNode[]) => applicationsIn(layers, 'frog.form')
  .flatMap((application) => (application.kind === 'fill' ? (application.clips ?? []).concat(application.area) : []));
/** How far a point lies from the frog's silhouette, the box 20..152 × 15..140. */
const offSilhouette = ({ x, y }: { x: number; y: number }) => Math.min(Math.abs(x - 20), Math.abs(x - 152), Math.abs(y - 15), Math.abs(y - 140));
const watercolor = (subject: Subject, options: Partial<WatercolorSubjectOptions> = {}) => paintWatercolorSubject(lit(subject), watercolorBinding, Object.assign({}, WATERCOLOR_SUBJECT_DEFAULTS, options));

test('watercolour bleeds past the silhouette and nowhere inside the figure; bleed 0 stops it at the outline', () => {
  const bleeding = (layers: readonly LayerNode[]) => formAreas(layers).filter(({ edge }) => edge?.kind === 'bleed').length;
  const opened = (layers: readonly LayerNode[]) => formAreas(layers).flatMap(({ boundaries }) => boundaries ?? []);
  const plain = watercolor(frog());
  // The washes bleed all round; their clips open only where they meet the silhouette.
  assert.ok(bleeding(plain) > 0 && opened(plain).length > 0);
  // Within a cell and a half of the ball's 4 px samples: how far a traced edge may wander from the silhouette.
  assert.ok(opened(plain).every(({ path }) => path.every((point) => offSilhouette(point) <= 6)), 'a clip opens inside the figure');
  const held = watercolor(frog(), { bleed: 0 });
  assert.equal(bleeding(held), 0);
  assert.deepEqual(opened(held), []);
});

test('the one silhouette is inked stretch by stretch, keyed by the part each bounds', () => {
  for (const layers of [painters.watercolor(frog()), painters.gouache(frog())]) {
    assert.deepEqual(applicationsIn(layers, 'frog.lines.silhouette').map(({ key }) => key), [
      'frog.lines.silhouette.part:body', 'frog.lines.silhouette.part:belly', 'frog.lines.silhouette.part:head', 'frog.lines.silhouette.part:arm',
    ]);
  }
});

test('watercolour inks an occluding edge only where it parts two materials: a seam inside one form is left to the washes', () => {
  const seams = defineSubject({
    id: 'toy',
    materials: [{ id: 'skin', localColor: '#5e9b3c' }, { id: 'cream', localColor: '#f4ecd0' }],
    parts: [
      { id: 'body', material: 'skin', visibility: subjectVisible(rect(20, 20, 100, 140)) },
      { id: 'arm', material: 'skin', visibility: subjectVisible(rect(100, 20, 140, 80)) },
      { id: 'sac', material: 'cream', visibility: subjectVisible(rect(100, 80, 140, 140)) },
    ],
    features: [
      { kind: 'path', id: 'arm-edge', owner: 'arm', line: 'occluding-edge', visibility: subjectVisible({ runs: [{ points: [{ x: 100, y: 22 }, { x: 100, y: 78 }], closed: false }] }) },
      { kind: 'path', id: 'sac-edge', owner: 'sac', line: 'occluding-edge', visibility: subjectVisible({ runs: [{ points: [{ x: 100, y: 82 }, { x: 100, y: 138 }], closed: false }] }) },
    ],
    frames: [],
    silhouette: subjectVisible(rect(20, 20, 140, 140)),
    surface: ballSurface(),
    illumination: frog().illumination,
  });
  const inked = paintWatercolorSubject(lit(seams), watercolorBinding, WATERCOLOR_SUBJECT_DEFAULTS).filter(({ key }) => key.startsWith('toy.lines')).map(({ key }) => key);
  assert.deepEqual(inked, ['toy.lines.silhouette', 'toy.lines.feature:sac-edge']);
});
