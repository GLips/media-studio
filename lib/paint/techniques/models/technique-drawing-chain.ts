// technique-drawing-chain.ts: work that each drawing builds on the one before it in its phase, as a patchwork carries
// its merges forward so pieces near a threshold hold still. The chain starts afresh at each phase's first drawing, so
// a drawing's value is a pure function of its phase's poses, whichever drawing is asked for first.
import type { Subject } from '#lib/paint/subject/models/subject.ts';
import type { RedrawToken } from '#lib/timing/drawings/models/drawing-schedule.ts';
import type { TechniqueDrawingAccess } from './technique-step.ts';

/**
 * A chain of `build`'s values: each drawing's built from the one before's (undefined on a phase's first). Asked for a
 * drawing, it builds the earlier ones it lacks and keeps each per moving subject, so each is built once however many
 * draws ask. Make one per set of settings and keep it.
 */
export function techniqueDrawingChain<T>(build: (subject: Subject, before: T | undefined) => T) {
  const built = new WeakMap<object, Map<RedrawToken, T>>();
  return (drawings: TechniqueDrawingAccess, subject: Subject): T => {
    const values = built.get(drawings.source) ?? new Map<RedrawToken, T>();
    built.set(drawings.source, values);
    const tokenAt = (index: number) => drawings.indexed(index).token;
    if (values.has(drawings.current.token)) return values.get(drawings.current.token)!;
    let from = drawings.current.index;
    while (from > 0 && !values.has(tokenAt(from - 1))) from--;
    let before = from > 0 ? values.get(tokenAt(from - 1)) : undefined;
    for (let index = from; index < drawings.current.index; index++) {
      before = build(drawings.subject(index), before);
      values.set(tokenAt(index), before);
    }
    const value = build(subject, before);
    values.set(drawings.current.token, value);
    return value;
  };
}
