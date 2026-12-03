import type { DrawingSchedule, RedrawToken, ScheduledDrawing } from '#lib/timing/drawings/models/drawing-schedule.ts';
import type { LayerNode, PaintingDocument } from '#lib/paint/document/models/painting-document.ts';
import type { ShotEffectImage } from '#lib/paint/shot/models/shot-effect.ts';
import { requireSubjectEvidence, type SubjectWithEvidence } from '#lib/paint/subject/models/subject-check.ts';
import { SubjectDiagnosticError } from '#lib/paint/subject/models/subject-diagnostic.ts';
import type { SubjectEvidenceKind } from '#lib/paint/subject/models/subject-evidence.ts';
import type { Subject } from '#lib/paint/subject/models/subject.ts';

/** The kind of a look's spans (a draw, its rounds, its canvas reads), as `studio trace` finds them. */
export const LOOK_TRACE_KIND = 'look';

/** The schedule supplying mark tokens to the layers this step draws. */
export type LookRedraw = DrawingSchedule;

/** A sheet as a draw finds it: the layers the draws ahead of it laid there, on its paper. */
export type LookSheetSoFar = Pick<PaintingDocument, 'widthPx' | 'heightPx' | 'layers' | 'paper' | 'medium'>;

/** Seek a birth in the current phase. The callback sees that pose and its own preceding draws on this sheet. */
export type LookDrawingAccess = {
  readonly current: ScheduledDrawing;
  readonly indexed: (index: number) => ScheduledDrawing;
  readonly source: object;
  readonly scope: string;
  readonly at: <T>(index: number, use: (subject: Subject, before: LookSheetSoFar, drawing: ScheduledDrawing) => T) => T;
};

type DrawSettings = { readonly redraw?: LookRedraw };
type LookDraw<N extends string, P extends object> = {
  readonly kind: 'draw';
  readonly name: N;
  readonly description: string;
  readonly params: Readonly<P> & DrawSettings;
  readonly changed: readonly string[];
  /**
   * `token`: this drawing's identity on the step's redraw schedule, for choices the draw deals itself (seed them with
   * redrawSeed). `before`: the sheet so far, sampled by lookCanvasSoFar for a refining pass.
   */
  readonly draw: (subject: Subject, token: RedrawToken, before: LookSheetSoFar, drawings?: LookDrawingAccess) => readonly LayerNode[];
  with(fields: Partial<P> & DrawSettings): LookDraw<N, P>;
};

/** A named subject-local pass. Its settings are the fields a derivation may change independently. */
export function lookDraw<const N extends string, P extends object, E extends SubjectEvidenceKind = never>(
  name: N, description: string, params: P & DrawSettings,
  draw: (subject: SubjectWithEvidence<E>, params: P, token: RedrawToken, before: LookSheetSoFar, drawings?: LookDrawingAccess) => readonly LayerNode[],
  evidence: readonly E[] = [],
): LookDraw<N, P> {
  function resolve(settings: P & DrawSettings): LookDraw<N, P> {
    // SAFETY: each key belongs to these settings, copied from the declared parameters plus redraw.
    const keys = Object.keys(settings) as (keyof typeof settings & string)[];
    return { kind: 'draw', name, description, params: settings, changed: keys.filter(key => settings[key] !== params[key]),
      draw(subject, token, before, drawings) {
        const checked = requireSubjectEvidence(subject, evidence, name);
        if (!checked.ok) throw new SubjectDiagnosticError(`look draw '${name}'`, checked.diagnostics);
        return draw(checked.value, settings, token, before, drawings);
      },
      with(fields) {
        for (const key of Object.keys(fields)) {
          if (key !== 'redraw' && !Object.hasOwn(params, key)) throw new Error(`unknown look field '${name}.${key}'`);
        }
        return resolve({ ...settings, ...fields });
      },
    };
  }
  return resolve(params);
}

/**
 * A placed sheet reads draws in deposit order, on a figure card cut to the silhouette (`card: 'figure'`, the default)
 * or on none, so its paint reaches past the body (`'none'`: rays, splatter). An image placement reads one sharp image.
 */
export type LookPlace<N extends string = string> = { readonly kind: 'place'; readonly name: N } & (
  | {
    readonly sheet: readonly string[]; readonly paper: PaintingDocument['paper']; readonly medium: PaintingDocument['medium'];
    readonly card?: 'figure' | 'none';
  }
  | { readonly image: string }
);

/**
 * An image from outside the look, named here and handed in by whoever places it (lookPlanes' `outside`): the light a
 * window is lit by, a plane of the shot behind the figure. The look can't know the shot's planes, so it names a role.
 */
export type LookOutsideImage = { readonly outside: string };

/** A sharp image operation names each upstream image, including placed images in stage space, or an outside image. */
export type LookProcess = Pick<ShotEffectImage, 'definition' | 'params'> & {
  readonly kind: 'process'; readonly name: string; readonly inputs: Readonly<Record<string, string | LookOutsideImage>>; readonly space: 'stage' | 'local';
};

export type LookStep = LookDraw<string, object> | LookPlace | LookProcess;

/** Checks all connections, including unused steps, before any drawing runs. */
export function checkLookGraph(steps: readonly LookStep[], show: readonly string[]): void {
  const named = new Map<string, LookStep>();
  for (const step of steps) {
    if (named.has(step.name)) throw new Error(`duplicate look step '${step.name}'`);
    named.set(step.name, step);
  }
  const done = new Set<string>(), visiting = new Set<string>();
  function read(owner: string, name: string, expected: readonly LookStep['kind'][]) {
    const step = named.get(name);
    if (!step) throw new Error(`${owner} reads unknown step '${name}'`);
    if (visiting.has(name)) throw new Error(`look cycle: ${[...visiting, name].join(' -> ')}`);
    if (!expected.includes(step.kind)) throw new Error(`${owner} reads '${name}' (${step.kind}), expected ${expected.join(' or ')}`);
    visit(step);
  }
  function visit(step: LookStep) {
    if (done.has(step.name)) return;
    visiting.add(step.name);
    if (step.kind === 'place' && 'sheet' in step) {
      if (new Set(step.sheet).size !== step.sheet.length) throw new Error(`duplicate draw in ${step.name}.sheet`);
      for (const name of step.sheet) read(`${step.name}.sheet`, name, ['draw']);
    } else if (step.kind === 'place') read(`${step.name}.image`, step.image, ['process', 'place']);
    else if (step.kind === 'process') {
      for (const [input, from] of Object.entries(step.inputs)) if (typeof from === 'string') read(`${step.name}.${input}`, from, ['process', 'place']);
    }
    visiting.delete(step.name);
    done.add(step.name);
  }
  steps.forEach(visit);
  if (new Set(show).size !== show.length) throw new Error('duplicate placed step in show');
  show.forEach((name) => read('show', name, ['place']));
}
