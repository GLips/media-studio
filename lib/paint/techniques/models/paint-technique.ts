// paint-technique.ts: a technique is a recipe of draws and placements that paints with whatever kit it's bound to. It
// names the brush roles it needs and the medium's capabilities its washes rely on; a kit supplies the brushes, paper,
// medium and pigments. A scene binds it once, at the point of use (bindTechnique), and places what binding returns.

import type { BrushRole } from '#lib/paint/brush/models/brush-role.ts';
import type { BrushRef } from '#lib/paint/brush/models/stamp-brush.ts';
import type { MediumName } from '#lib/paint/document/models/painting-document.ts';
import { PAINT_MEDIA, paintMediumCan, type PaintCapability } from '#lib/paint/materials/models/paint-medium.ts';
import type { PaintKit, Paper } from '#lib/paint/paint-kit/models/paint-kit.ts';
import type { LookDescription } from './look-catalog.ts';
import { checkTechniqueGraph, type TechniqueStep } from './technique-step.ts';

/**
 * What a technique's steps are built from once it's bound: the kit's name, its brush for each role the technique needs
 * (a swapped one sized as the brush it replaces, BrushRef's `sizedAs`), and the kit's paper, medium, pigments and palette.
 */
export type TechniqueBinding<Role extends string = string> = {
  readonly kit: string;
  readonly roles: { readonly [K in Role]: BrushRef };
  readonly paper: Paper;
  readonly medium: MediumName;
  readonly pigments: NonNullable<PaintKit['paint']>['pigments'];
  readonly palette: PaintKit['palette'];
};

type Plan<S extends TechniqueStep> = { readonly steps: readonly S[]; readonly show: readonly string[] };
type Field = readonly [step: string, field: string];
type Bindings = Readonly<Record<string, readonly [Field, ...Field[]]>>;
type DrawField<S extends TechniqueStep> = S extends { kind: 'draw'; params: infer P } ? readonly [S['name'], keyof P & string] : never;
type ValueAt<S extends TechniqueStep, F extends Field> = Extract<S, { name: F[0] }> extends { params: infer P } ? P[F[1] & keyof P] : never;
type KnobValues<S extends TechniqueStep, K extends Bindings> = { [N in keyof K]?: ValueAt<S, K[N][number]> };

/**
 * A technique as it's written: its name and catalog description, the roles it needs, the capabilities its kit's
 * medium must have (`mediumCan`, e.g. `wet-history` for washes that dry in place), the kit it paints with unless a
 * scene names another (`defaultKit`; without one a scene must), and its plan, built from a binding.
 */
export type TechniqueDefinition<S extends TechniqueStep, Role extends string> = LookDescription & {
  readonly name: string;
  readonly needs: readonly BrushRole<Role>[];
  readonly mediumCan?: readonly PaintCapability[];
  readonly defaultKit?: PaintKit;
  readonly plan: (binding: TechniqueBinding<Role>) => Plan<S>;
};

/**
 * A technique with its published controls: with() writes each knob to its bound draw fields, whatever kit it binds
 * to; withKnobs() publishes a set of knobs in place of these, each bound to one or more [draw name, parameter] pairs.
 */
export type PaintTechnique<S extends TechniqueStep, K extends Bindings, Role extends string = string> = TechniqueDefinition<S, Role> & {
  readonly knobs: K;
  with(values: KnobValues<S, K>): PaintTechnique<S, K, Role>;
  withKnobs<const N extends Readonly<Record<string, readonly [DrawField<S>, ...DrawField<S>[]]>>>(knobs: N): PaintTechnique<S, N, Role>;
};

/** A technique bound to a kit: the plan techniqueSheets and techniquePlanes place, `kit` naming what it paints with. */
export type BoundTechnique<S extends TechniqueStep = TechniqueStep> = LookDescription & Plan<S> & {
  readonly name: string; readonly kit: string; readonly knobs: Bindings;
};

/** `knobs`' targets, each a draw field `steps` holds, or the first that isn't. */
function checkKnobTargets(steps: readonly TechniqueStep[], knobs: Bindings): void {
  const named = new Map(steps.map(step => [step.name, step]));
  for (const [knob, targets] of Object.entries(knobs)) {
    for (const [name, field] of targets) {
      const target = named.get(name);
      if (target?.kind !== 'draw' || (field !== 'redraw' && !Object.hasOwn(target.params, field))) {
        throw new Error(`technique knob '${knob}' targets missing draw field '${name}.${field}'`);
      }
    }
  }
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

/** Each draw's field edits `values` makes through `knobs`, refusing an unknown knob or two writes to one field. */
function knobEdits<S extends TechniqueStep, K extends Bindings>(knobs: K, values: KnobValues<S, K>): Map<string, object> {
  const fields = new Map<string, object>();
  for (const [name, value] of Object.entries(values)) {
    if (!Object.hasOwn(knobs, name)) throw new Error(`unknown technique knob '${name}'`);
    for (const [target, field] of knobs[name]) {
      const edit = fields.get(target) ?? {};
      if (Object.hasOwn(edit, field)) throw new Error(`conflicting writes to ${target}.${field}`);
      fields.set(target, { ...edit, [field]: value });
    }
  }
  return fields;
}

function knobbedTechnique<S extends TechniqueStep, K extends Bindings, Role extends string>(definition: TechniqueDefinition<S, Role>, knobs: K): PaintTechnique<S, K, Role> {
  return { ...definition, knobs, withKnobs: (published) => knobbedTechnique(definition, published), with(values) {
    const edits = knobEdits(knobs, values);
    const plan = (binding: TechniqueBinding<Role>): Plan<S> => {
      const base = definition.plan(binding);
      const replace = Object.fromEntries([...edits].map(([name, edit]) => [name, (step: S) => {
        if (step.kind !== 'draw') throw new Error(`expected a draw at '${name}'`);
        return step.with(edit);
      }]));
      // SAFETY: with() keeps each bound draw's operation and declared settings, so every step stays one of S.
      return { ...base, steps: replacedSteps(base.steps, replace) as S[] };
    };
    return knobbedTechnique({ ...definition, plan }, knobs);
  } };
}

/**
 * Publish a technique, with no knobs: give it some with `.withKnobs(...)`. They're a second call because the knobs are
 * checked against the steps `plan` returns, which TypeScript infers only once the definition is.
 */
export function defineTechnique<const S extends TechniqueStep, const Role extends string>(definition: TechniqueDefinition<S, Role>): PaintTechnique<S, {}, Role> {
  return knobbedTechnique(definition, {});
}

/**
 * A step a derivation adds, and the ordered stack it joins: `show`, or a sheet place's draws as `<place>.sheet`, before
 * or after a member, else last. Without `to` it joins none, for another added step to read.
 */
export type TechniqueAddition<T extends TechniqueStep = TechniqueStep> = {
  readonly step: T; readonly to?: 'show' | `${string}.sheet`; readonly before?: string; readonly after?: string;
};
type AddedStep<A> = A extends { readonly step: infer T } ? T : never;
type Replacements<S extends TechniqueStep, Role extends string> = {
  [N in S['name']]?: (inherited: Extract<S, { name: N }>, binding: TechniqueBinding<Role>) => TechniqueStep & { name: N };
};
type Replaced<S extends TechniqueStep, R> = Exclude<S, { name: keyof R }> | ReturnType<Extract<R[keyof R], (...args: never[]) => TechniqueStep>>;

/** `members` with `name` put where `addition` says, or why it can't go there. */
function joined(members: readonly string[], name: string, { to, before, after }: Omit<TechniqueAddition, 'step'>): string[] {
  const anchor = before ?? after;
  if (before !== undefined && after !== undefined) throw new Error(`add ${name} to ${to}: say before or after, not both`);
  if (anchor === undefined) return [...members, name];
  const at = members.indexOf(anchor);
  if (at < 0) throw new Error(`add ${name} to ${to}: '${anchor}' isn't in ${to}`);
  return members.toSpliced(before === undefined ? at + 1 : at, 0, name);
}

/** `plan` with each addition's step appended and joined to its stack. The graph check that follows catches name clashes. */
function addedSteps(plan: Plan<TechniqueStep>, additions: readonly TechniqueAddition[]): { steps: TechniqueStep[]; show: string[] } {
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
 * Change what a technique draws: replace named steps (from the inherited step and the binding), then add what `add`
 * builds from the binding and the plan so far. `needs` adds roles the new steps paint with; `defaultKit` replaces the
 * kit unless a scene names one. Knobs carry over. A swap of material alone is a binding's job.
 */
export function deriveTechnique<
  S extends TechniqueStep, K extends Bindings, Role extends string, const Added extends string = never, R extends object = {},
  const A extends readonly TechniqueAddition[] = [],
>(
  base: PaintTechnique<S, K, Role>,
  patch: {
    readonly name?: string; readonly needs?: readonly BrushRole<Added>[]; readonly defaultKit?: PaintKit;
    readonly replace?: R & NoInfer<Replacements<S, Role | Added>>; readonly add?: (binding: TechniqueBinding<Role | Added>, inherited: Plan<Replaced<S, R>>) => A;
  },
): PaintTechnique<Replaced<S, R> | AddedStep<A[number]>, K, Role | Added> {
  const inheritedRoles = new Set<string>(base.needs.map(({ key }) => key));
  const needs = [...base.needs, ...(patch.needs ?? []).filter(({ key }) => !inheritedRoles.has(key))];
  const plan = (binding: TechniqueBinding<Role | Added>) => {
    const inherited = base.plan(binding);
    // SAFETY: replace's keys name S's steps, each callback typed by Replacements<S>; replacedSteps dispatches by name.
    const replace = Object.fromEntries(Object.entries(patch.replace ?? {}).map(([name, build]) =>
      [name, (step: S) => (build as (step: S, binding: TechniqueBinding<Role | Added>) => TechniqueStep)(step, binding)]));
    // SAFETY: Replaced maps each replaced name to its callback's result, which replacedSteps puts in its place.
    const replaced = { steps: replacedSteps(inherited.steps, replace) as Replaced<S, R>[], show: inherited.show };
    const { steps, show } = addedSteps(replaced, patch.add?.(binding, replaced) ?? []);
    // SAFETY: addedSteps appends A's steps and copies places with only their sheet lists changed.
    return { steps: steps as (Replaced<S, R> | AddedStep<A[number]>)[], show };
  };
  const defaultKit = patch.defaultKit ?? base.defaultKit;
  return knobbedTechnique({
    name: patch.name ?? base.name, palettes: base.palettes, sampling: base.sampling, needs, plan,
    ...(base.mediumCan && { mediumCan: base.mediumCan }), ...(defaultKit && { defaultKit }),
  }, base.knobs);
}

/** A scene's choices when it binds a technique: the kit, then any of its parts or roles replaced. */
export type TechniqueBindingChoice = {
  /** The kit to paint with, replacing the technique's default in full. */
  readonly kit?: PaintKit;
  /** A brush for a role, by role key: the kit's own replaced, or one the kit lacks supplied. */
  readonly roles?: Readonly<Record<string, BrushRef>>;
  /** Roles whose brush paints at the diameter each step states, rather than sized to draw the default kit's width. */
  readonly keepDiameter?: readonly string[];
  readonly paper?: Paper;
  readonly paint?: PaintKit['paint'];
  readonly palette?: PaintKit['palette'];
};

const sameBrush = (a: BrushRef, b: BrushRef) => a.kit === b.kit && a.brush === b.brush;

/** The name documents give `kit`'s medium, or why a technique bound to it can't paint. */
function boundMedium(technique: { readonly name: string; readonly mediumCan?: readonly PaintCapability[] }, kit: PaintKit): MediumName {
  if (!kit.paint) throw new Error(`technique ${technique.name} paints its sheets in a medium, and kit ${kit.name} mixes flat colour: bind a kit with paint`);
  const { medium } = kit.paint;
  // SAFETY: PAINT_MEDIA's keys are MediumName, by its type.
  const name = (Object.keys(PAINT_MEDIA) as MediumName[]).find((key) => PAINT_MEDIA[key].name === medium.name);
  if (!name) throw new Error(`technique ${technique.name}: kit ${kit.name} paints in ${medium.name}, which a painting can't name (${Object.keys(PAINT_MEDIA).join(', ')})`);
  const lacking = (technique.mediumCan ?? []).filter((capability) => !paintMediumCan(medium, capability));
  if (lacking.length) throw new Error(`technique ${technique.name} needs a medium with ${lacking.join(' and ')}, and kit ${kit.name} paints in ${medium.name}, which has none`);
  return name;
}

/**
 * `technique` bound to `choice.kit` or its default, with `choice` laid over it. Each needed role resolves once, for
 * inherited steps too; a brush unlike the default kit's is sized to its width (`sizedAs`) unless in keepDiameter.
 * Throws, naming technique, kit and role, on a missing role (never borrowed) or a medium its washes can't use.
 */
export function bindTechnique<S extends TechniqueStep, K extends Bindings, Role extends string>(
  technique: PaintTechnique<S, K, Role>, choice: TechniqueBindingChoice = {},
): BoundTechnique<S> {
  const chosen = choice.kit ?? technique.defaultKit;
  if (!chosen) throw new Error(`technique ${technique.name} has no default kit: bind it with one, bindTechnique(${technique.name}, { kit })`);
  const { roles: _roles, kit: _kit, keepDiameter = [], ...parts } = choice;
  const kit: PaintKit = { ...chosen, ...parts, roles: { ...chosen.roles, ...choice.roles } };
  const roles = Object.fromEntries(technique.needs.map(({ key, description }) => {
    const ref = kit.roles[key];
    if (!ref) throw new Error(`technique ${technique.name} needs a ${key} brush (${description}), and kit ${kit.name} has none: bind one, roles: { ${key}: … }`);
    const stated = keepDiameter.includes(key) ? undefined : technique.defaultKit?.roles[key];
    return [key, stated && !sameBrush(stated, ref) ? { kit: ref.kit, brush: ref.brush, sizedAs: { kit: stated.kit, brush: stated.brush } } : { kit: ref.kit, brush: ref.brush }];
  }));
  const medium = boundMedium(technique, kit);
  // SAFETY: roles holds an entry for each role in technique.needs, which is Role's keys, built above.
  const binding = { kit: kit.name, roles: roles as TechniqueBinding<Role>['roles'], paper: kit.paper, medium, pigments: kit.paint?.pigments ?? {}, palette: kit.palette };
  const { steps, show } = technique.plan(binding);
  checkTechniqueGraph(steps, show);
  checkKnobTargets(steps, technique.knobs);
  return { name: technique.name, kit: kit.name, palettes: technique.palettes, sampling: technique.sampling, steps, show, knobs: technique.knobs };
}

/** Print resolved parameters, coordinate space, ordered sheet membership and visible outputs. */
export function printTechnique(technique: BoundTechnique): string {
  return [`${technique.name} (${technique.kit})`, ...technique.steps.map((step) => {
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
