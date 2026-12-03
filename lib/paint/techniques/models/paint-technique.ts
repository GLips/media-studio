import type { LookDescription } from './look-catalog.ts';
import { checkTechniqueGraph, type TechniqueStep } from './technique-step.ts';

type Plan<S extends TechniqueStep> = LookDescription & { readonly name: string; readonly steps: readonly S[]; readonly show: readonly string[] };
type Field = readonly [step: string, field: string];
type Bindings = Readonly<Record<string, readonly [Field, ...Field[]]>>;
type DrawField<S extends TechniqueStep> = S extends { kind: 'draw'; params: infer P } ? readonly [S['name'], keyof P & string] : never;
type ValueAt<S extends TechniqueStep, F extends Field> = Extract<S, { name: F[0] }> extends { params: infer P } ? P[F[1] & keyof P] : never;
type KnobValues<S extends TechniqueStep, K extends Bindings> = { [N in keyof K]?: ValueAt<S, K[N][number]> };
type Replacements<S extends TechniqueStep> = { [N in S['name']]?: (inherited: Extract<S, { name: N }>) => TechniqueStep & { name: N } };
type Replaced<S extends TechniqueStep, R> = Exclude<S, { name: keyof R }> | ReturnType<Extract<R[keyof R], (...args: never[]) => TechniqueStep>>;

/** A catalog entry with a checked plan. with() writes each published control to its bound fields. */
export type PaintTechnique<S extends TechniqueStep, K extends Bindings> = Plan<S> & {
  readonly knobs: K;
  with(values: KnobValues<S, K>): PaintTechnique<S, K>;
};

function resolveTechnique<S extends TechniqueStep, K extends Bindings>(plan: Plan<S>, knobs: K): PaintTechnique<S, K> {
  checkTechniqueGraph(plan.steps, plan.show);
  const named = new Map(plan.steps.map(step => [step.name, step]));
  for (const [knob, targets] of Object.entries(knobs)) {
    for (const [name, field] of targets) {
      const target = named.get(name);
      if (target?.kind !== 'draw' || (field !== 'redraw' && !Object.hasOwn(target.params, field))) {
        throw new Error(`technique knob '${knob}' targets missing draw field '${name}.${field}'`);
      }
    }
  }
  const technique: PaintTechnique<S, K> = { ...plan, knobs, with(values) {
    const fields = new Map<string, object>();
    for (const name of Object.keys(values)) {
      if (!Object.hasOwn(knobs, name)) throw new Error(`unknown technique knob '${name}'`);
      // SAFETY: each own key names the corresponding typed value in KnobValues.
      const value = values[name as keyof K];
      for (const [target, field] of knobs[name]) {
        const edit = fields.get(target) ?? {};
        if (Object.hasOwn(edit, field)) throw new Error(`conflicting writes to ${target}.${field}`);
        fields.set(target, { ...edit, [field]: value });
      }
    }
    const replace = Object.fromEntries([...fields].map(([name, edit]) => [name, (step: S) => {
      if (step.kind !== 'draw') throw new Error(`expected a draw at '${name}'`);
      return step.with(edit);
    }]));
    // SAFETY: with() preserves the operation and its declared settings for each bound draw.
    return resolveTechnique({ ...plan, steps: replacedSteps(plan.steps, replace) as S[] }, knobs);
  } };
  return technique;
}

/** Publish a recipe and its knobs. Bind a knob to one or more [draw name, parameter] pairs. */
export function defineTechnique<const S extends TechniqueStep, const K extends Readonly<Record<string, readonly [DrawField<S>, ...DrawField<S>[]]>>>(
  plan: Plan<S>, knobs: K,
): PaintTechnique<S, K> {
  return resolveTechnique(plan, knobs);
}

function replacedSteps<S extends TechniqueStep>(steps: readonly S[], edits: Readonly<Record<string, (step: S) => TechniqueStep>>): TechniqueStep[] {
  for (const name of Object.keys(edits)) if (!steps.some(step => step.name === name)) throw new Error(`unknown technique step '${name}'`);
  return steps.map(step => {
    if (!Object.hasOwn(edits, step.name)) return step;
    const next = edits[step.name](step);
    if (next.name !== step.name) throw new Error(`replacement of ${step.name} must keep its name`);
    return next;
  });
}

/**
 * A step a derivation adds, and the ordered stack it joins: `show`, or a sheet place's draws as `<place>.sheet`, before
 * or after a member, else last. Without `to` it joins none, for another added step to read.
 */
export type TechniqueAddition<T extends TechniqueStep = TechniqueStep> = {
  readonly step: T; readonly to?: 'show' | `${string}.sheet`; readonly before?: string; readonly after?: string;
};

/** `members` with `name` put where `addition` says, or why it can't go there. */
function joined(members: readonly string[], name: string, { to, before, after }: TechniqueAddition): string[] {
  const anchor = before ?? after;
  if (before !== undefined && after !== undefined) throw new Error(`add ${name} to ${to}: say before or after, not both`);
  if (anchor === undefined) return [...members, name];
  const at = members.indexOf(anchor);
  if (at < 0) throw new Error(`add ${name} to ${to}: '${anchor}' isn't in ${to}`);
  return members.toSpliced(before === undefined ? at + 1 : at, 0, name);
}

/** `plan` with each addition's step appended and joined to its stack. The graph check that follows catches name clashes. */
function addedSteps(plan: { readonly steps: readonly TechniqueStep[]; readonly show: readonly string[] }, additions: readonly TechniqueAddition[]): { steps: TechniqueStep[]; show: string[] } {
  let steps: TechniqueStep[] = [...plan.steps], show = [...plan.show];
  for (const addition of additions) {
    const { step, to } = addition;
    if (to === undefined && (addition.before !== undefined || addition.after !== undefined)) throw new Error(`add ${step.name}: before and after need a stack to name`);
    if (to === 'show') show = joined(show, step.name, addition);
    else if (to !== undefined) {
      const owner = to.slice(0, -'.sheet'.length), place = steps.find(({ name }) => name === owner);
      if (place?.kind !== 'place' || !('sheet' in place)) throw new Error(`add ${step.name} to ${to}: '${owner}' isn't a sheet place`);
      steps = steps.map((candidate) => (candidate === place ? { ...place, sheet: joined(place.sheet, step.name, addition) } : candidate));
    }
    steps.push(step);
  }
  return { steps, show };
}

/**
 * Replace named steps against the last resolved plan, then add steps (TechniqueAddition), then check every connection and
 * inherited knob binding.
 */
export function deriveTechnique<S extends TechniqueStep, K extends Bindings, R extends object = {}, const A extends readonly TechniqueAddition[] = []>(
  base: PaintTechnique<S, K>,
  patch: { readonly name?: string; readonly replace?: R & NoInfer<Replacements<S>>; readonly add?: A },
): PaintTechnique<Replaced<S, R> | A[number]['step'], K> {
  // SAFETY: replace's keys name S's steps, each callback typed by Replacements<S>; replacedSteps dispatches by name.
  const replaced = replacedSteps(base.steps, (patch.replace ?? {}) as Record<string, (step: S) => TechniqueStep>);
  const { steps, show } = addedSteps({ steps: replaced, show: base.show }, patch.add ?? []);
  // SAFETY: Replaced maps each replaced name to its callback's result, and addedSteps appends A's steps and copies
  // places with only their sheet lists changed, so every step is one of these.
  const derived = steps as (Replaced<S, R> | A[number]['step'])[];
  return resolveTechnique({ ...base, name: patch.name ?? base.name, steps: derived, show }, base.knobs);
}

/** Print resolved parameters, coordinate space, ordered sheet membership and visible outputs. */
export function printTechnique(technique: Plan<TechniqueStep> & { readonly knobs: Bindings }): string {
  return [technique.name, ...technique.steps.map((step) => {
    if (step.kind === 'draw') {
      const changed = step.changed.length ? ` changed: ${step.changed.join(', ')}` : '';
      return `${step.name}  draw  ${step.description} (local) ${JSON.stringify({ ...step.params, redraw: step.params.redraw ? 'scheduled' : 'inherited' })}${changed}`;
    }
    if (step.kind === 'place') {
      return `${step.name}  place  ${'sheet' in step ? `sheet [${step.sheet.join(', ')}]${step.card === 'none' ? ' on no card' : ''}` : step.image} (stage)`;
    }
    return `${step.name}  process  ${step.definition.name} ${JSON.stringify(step.inputs)} (${step.space})`;
  }), `show  ${technique.show.join(', ')}`, ...Object.entries(technique.knobs).map(([name, targets]) =>
    `${name}  knob  ${targets.map(([step, field]) => `${step}.${field}`).join(', ')}`)].join('\n');
}
