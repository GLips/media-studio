import { onPaintingCanvasDrawing, PaintingCanvasNeeded } from '#lib/paint/document/models/painting-canvas.ts';
import { tracedSync } from '#lib/platform/trace/models/trace-recorder.ts';
import type { LayerNode, PaintingDocument } from '#lib/paint/document/models/painting-document.ts';
import { layersOf } from '#lib/paint/document/models/painting-selection.ts';
import type { PaintMoment } from '#lib/paint/painting/models/stamp-paint-frame-state.ts';
import { painting, type PaintingEvaluation } from '#lib/paint/document/models/painting-source.ts';
import { shotPlaneImage, type ShotEffectImage, type ShotImageSource } from '#lib/paint/shot/models/shot-effect.ts';
import { shotFigure, shotPlace, type ShotFigure } from '#lib/paint/shot/models/shot-figure.ts';
import { scheduledSource, type PlaneProps } from '#lib/paint/shot/models/shot-props.ts';
import { subjectFigureSheet } from '#lib/paint/subject-painting/models/subject-figure-card.ts';
import type { Subject } from '#lib/paint/subject/models/subject.ts';
import { drawingSchedule, type DrawingSchedule, type RedrawToken, type ScheduledDrawing } from '#lib/timing/drawings/models/drawing-schedule.ts';
import { checkTechniqueGraph, TECHNIQUE_TRACE_KIND, type TechniqueDrawingAccess, type TechniquePlace, type TechniqueRedraw, type TechniqueSheetSoFar, type TechniqueStep } from './technique-step.ts';

/** A layer whose step redraws on its own schedule. */
type TechniqueSheetRedraw = { readonly key: string; readonly redraw: TechniqueRedraw };

type TechniqueGraph = { readonly steps: readonly TechniqueStep[]; readonly show: readonly string[] };

/**
 * A subject that moves: `poses` says which drawing each scene second shows, `at` projects the subject in that
 * drawing's pose (sample it at `drawing.time`). A new pose updates the sheet geometry. Each draw's own redraw
 * schedule determines when its seed changes.
 */
export type TechniquePosedSubject = { readonly poses: DrawingSchedule; readonly at: (drawing: ScheduledDrawing) => Subject };

/** The token a draw with no redraw schedule, or one painted with no moment, deals its marks by: one drawing held throughout. */
const TECHNIQUE_HELD_TOKEN: RedrawToken = drawingSchedule('held').at(0).token;

// Keyed by the steps, not the graph: a caller that shows other sheets spreads the graph afresh on every call.
const drawSources = new WeakMap<readonly TechniqueStep[], WeakMap<TechniquePosedSubject, object>>();
function sourceOf(technique: TechniqueGraph, posed: TechniquePosedSubject) {
  let sources = drawSources.get(technique.steps);
  if (!sources) { sources = new WeakMap(); drawSources.set(technique.steps, sources); }
  const source = sources.get(posed) ?? {};
  sources.set(posed, source);
  return source;
}

type SheetPlace = Extract<TechniquePlace, { readonly sheet: readonly string[] }>;
const isSheetPlace = (step: TechniqueStep | undefined): step is SheetPlace => step?.kind === 'place' && 'sheet' in step;

/**
 * Paint the visible sheets in show order, keeping their figure cards; on `card: 'none'`, a sheet is its group alone.
 * `at` (scene seconds) resolves each draw's redraw token, which it deals its choices by; left out, the held token. An
 * image placement is the shot's to draw (techniquePlanes), so a technique showing one has no still.
 */
export function techniqueSheets(
  technique: TechniqueGraph, subject: Subject | TechniquePosedSubject, size: Pick<PaintingDocument, 'widthPx' | 'heightPx'>, { at }: { readonly at?: number } = {},
): { name: string; document: PaintingDocument; redraws: TechniqueSheetRedraw[] }[] {
  checkTechniqueGraph(technique.steps, technique.show);
  const named = new Map(technique.steps.map((step) => [step.name, step]));
  const posed = 'poses' in subject ? subject : undefined, time = at ?? 0;
  const current = 'poses' in subject ? subject.at(subject.poses.at(time)) : subject;
  // A draw on two sheets is drawn once for each canvas it lands on: the same paper under the same layers draws once.
  const draws = new Map<string, PaintingDocument['layers']>();
  function layersOfDraw(name: string, before: TechniqueSheetSoFar, on: Subject, frame: number | undefined, drawings?: TechniqueDrawingAccess) {
    const step = named.get(name);
    if (step?.kind !== 'draw') throw new Error(`expected a draw at ${name}`);
    const { redraw } = step.params, token = redraw && frame !== undefined ? redraw.at(frame).token : TECHNIQUE_HELD_TOKEN;
    const key = JSON.stringify([name, before.paper, before.medium, before.layers.map((layer) => layer.key), drawings?.current.token, drawings?.current.time, token, drawings?.scope]);
    const layers = draws.get(key) ?? tracedSync(`technique ${name}`, (span) => {
      const drawn = step.draw(on, token, before, drawings);
      span?.add('layers', drawn.length, 'layers');
      return drawn;
    }, { kind: TECHNIQUE_TRACE_KIND });
    draws.set(key, layers);
    return layers;
  }
  return technique.show.map((name) => {
    const place = named.get(name);
    if (!isSheetPlace(place)) throw new Error(`'${name}' places an image, which a shot draws: place the technique with techniquePlanes`);
    const { paper, medium } = place;
    const children: LayerNode[] = [], laid = new Map<string, readonly LayerNode[]>();
    const accessFor = (position: number, moment?: ScheduledDrawing): TechniqueDrawingAccess | undefined => {
      if (!posed || !moment) return undefined;
      const scope = JSON.stringify([name, place.sheet[position], size.widthPx, size.heightPx]);
      const indexed = (index: number) => posed.poses.indexed(moment.time, index);
      return { current: moment, indexed, source: sourceOf(technique, posed), scope, subject: index => posed.at(indexed(index)),
        at(index, use) {
          const birth = indexed(index), on = posed.at(birth);
          return onPaintingCanvasDrawing(posed.at, JSON.stringify([scope, birth.token]), () => {
            const upstream: LayerNode[] = [];
            for (let i = 0; i < position; i++) {
              const before = { ...size, layers: [...upstream], paper, medium };
              upstream.push(...layersOfDraw(place.sheet[i], before, on, birth.time, accessFor(i, birth)));
            }
            return use(on, { ...size, layers: upstream, paper, medium }, birth);
          });
        },
      };
    };
    const moment = posed?.poses.at(time);
    for (const [position, draw] of place.sheet.entries()) {
      const layers = layersOfDraw(draw, { ...size, layers: [...children], paper, medium }, current, at, accessFor(position, moment));
      laid.set(draw, layers);
      children.push(...layers);
    }
    const sheet: LayerNode = place.card === 'none' ? { key: name, children } : subjectFigureSheet(current, children, { paper, key: name });
    const redraws = place.sheet.flatMap((id) => {
      const step = named.get(id);
      const redraw = step?.kind === 'draw' && step.params.redraw;
      return redraw ? (laid.get(id) ?? []).map((layer) => ({ key: layer.key, redraw })) : [];
    });
    return { name, document: { ...size, paper, medium, layers: [sheet] }, redraws };
  });
}

/** The subject in the pose frame `frame` shows, each pose projected once. */
function cachedPoses({ poses, at }: TechniquePosedSubject): TechniquePosedSubject {
  const subjects = new Map<RedrawToken, Subject>();
  return { poses, at(drawing) {
    const known = subjects.get(drawing.token) ?? at(drawing);
    subjects.set(drawing.token, known);
    return known;
  } };
}

/**
 * Sheet place `name` as a figure. Held still when nothing about it changes; else painted again for each pose and set
 * of redraw tokens its frames show, each painting kept for a seek back to it.
 */
function techniqueSheetFigure(technique: TechniqueGraph, place: SheetPlace, subject: Subject | TechniquePosedSubject, size: Pick<PaintingDocument, 'widthPx' | 'heightPx'>): ShotFigure {
  const posed = 'poses' in subject ? subject : undefined;
  const sheet = { steps: technique.steps, show: [place.name] };
  const schedules = [...new Set(place.sheet.flatMap((name) => {
    const step = technique.steps.find((candidate) => candidate.name === name);
    return step?.kind === 'draw' && step.params.redraw ? [step.params.redraw] : [];
  }))];
  if (!('poses' in subject) && !schedules.length) {
    try {
      const [{ document }] = techniqueSheets(sheet, subject, size);
      return shotFigure(painting({ default: () => document }), place.name);
    } catch (error) {
      // A canvas-dependent figure is evaluated when the shot has its device.
      if (!(error instanceof PaintingCanvasNeeded)) throw error;
    }
  }
  // Nothing is evicted, so a schedule redrawing every frame keeps a sheet per frame for the scene.
  const evaluations = new Map<string, { evaluation: PaintingEvaluation; redraws: TechniqueSheetRedraw[] }>();
  const evaluationAt = (frame: number) => {
    const key = JSON.stringify([posed?.poses.at(frame).token ?? null, ...schedules.map((schedule) => schedule.at(frame).token)]);
    const known = evaluations.get(key);
    if (known) return known;
    const [{ document, redraws }] = techniqueSheets(sheet, subject, size, { at: frame });
    const made = { evaluation: painting({ default: () => document }), redraws };
    evaluations.set(key, made);
    return made;
  };
  // A step with its own redraw schedule reseeds only its layers; the rest of the sheet keeps its marks.
  const source = ({ frame }: PaintMoment) => {
    const { evaluation, redraws } = evaluationAt(frame);
    return layersOf(evaluation, [place.name], { ground: 'transparent', redraw: new Map(redraws.map(({ key, redraw }) => [key, redraw.at(frame).token])) });
  };
  const figure = { kind: 'figure', card: place.name, source } as const;
  // One schedule for everything the sheet follows tells the shot when its drawings change, so history and warm solves
  // step with them; several leave the plane read every frame, each layer still keyed to its own token.
  const followed = [...new Set([...(posed ? [posed.poses] : []), ...schedules])];
  return followed.length === 1 ? scheduledSource(figure, followed[0]) : figure;
}

/**
 * Place each shown step at the actor's stage position. A sheet is a figure, repainted per pose and redraw tokens. A
 * process reads each input through its placement (`space: 'local'`) or as the shot shows it (`'stage'`). `outside`
 * hands in the images a process names by role; one left out is skipped if its effect marks it optional.
 */
export function techniquePlanes(
  technique: TechniqueGraph, subject: Subject | TechniquePosedSubject, size: Pick<PaintingDocument, 'widthPx' | 'heightPx'>, placement: (name: string) => Omit<PlaneProps, 'source'>,
  outside: Readonly<Record<string, ShotImageSource>> = {},
): PlaneProps[] {
  checkTechniqueGraph(technique.steps, technique.show);
  const named = new Map(technique.steps.map((step) => [step.name, step]));
  const figures = new Map<string, ShotFigure>();
  // One projection of each pose for every sheet, and so one drawing source: work a draw chains across drawings (a
  // window's carried merges) is built once for the shot, not once per sheet.
  const posed = 'poses' in subject ? cachedPoses(subject) : subject;
  function image(name: string): ShotFigure | ShotEffectImage {
    const step = named.get(name)!;
    if (isSheetPlace(step)) {
      const figure = figures.get(name) ?? techniqueSheetFigure(technique, step, posed, size);
      figures.set(name, figure);
      return figure;
    }
    if (step.kind === 'place') return image(step.image);
    if (step.kind === 'draw') throw new Error(`${name} is a draw: place it on a sheet before an effect reads it`);
    const inputs = Object.fromEntries(Object.entries(step.inputs).flatMap(([input, from]): [string, ShotImageSource][] => {
      if (typeof from !== 'string') {
        const given = outside[from.outside];
        if (given) return [[input, given]];
        if (step.definition.optional?.includes(input)) return [];
        throw new Error(`${name}.${input} reads the outside image '${from.outside}', which whoever places the technique hands in`);
      }
      if (step.space === 'local' || named.get(from)?.kind !== 'place') return [[input, image(from)]];
      if (!technique.show.includes(from)) throw new Error(`${name}.${input} reads '${from}' in stage space, which needs it shown`);
      return [[input, shotPlaneImage(placement(from).id)]];
    }));
    return { kind: 'effect', definition: step.definition, params: step.params, inputs };
  }
  return technique.show.map((name) => shotPlace(image(name), placement(name)));
}
