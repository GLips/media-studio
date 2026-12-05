import { existsSync } from 'node:fs';
import { join } from 'node:path';
import { loadRenderSnapshot, readRenderSource } from '#lib/output/render/engine/render-snapshot.ts';
import type { Tuning, TuningSeen, TuningSnapshot } from '#lib/platform/tuning/models/tuning.ts';
import { initialTuningValues, tuningSnapshotDigest } from '#lib/platform/tuning/models/tuning-values.ts';
import { resolveProjectMedia, type ProjectLocation } from './project-media.ts';

/** Ordinary exports render Original. Only matching bytes from the same two clean commits certify those settings. */
export function reviewedTuningRender(at: ProjectLocation, path: string, tuning: Tuning<unknown>, snapshot: TuningSnapshot, seen: TuningSeen) {
  if (seen.quality !== 'checked' || !seen.imageHash || !existsSync(join(at.dir, path))) return undefined;
  if (tuningSnapshotDigest(snapshot) !== tuningSnapshotDigest({ ...snapshot, values: initialTuningValues(tuning.knobs) })) return undefined;
  const loaded = loadRenderSnapshot(resolveProjectMedia(at, path));
  if (loaded.kind !== 'snapshot' || loaded.snapshot.render.hash !== seen.imageHash || loaded.snapshot.render.path !== path) return undefined;
  const made = loaded.snapshot.source, now = readRenderSource();
  if (made.engine.dirty || now.engine.dirty || !made.workspace || !now.workspace || made.workspace.dirty || now.workspace.dirty
    || made.engine.commit !== now.engine.commit || made.workspace.commit !== now.workspace.commit) return undefined;
  return { on: 'render' as const, path, hash: seen.imageHash };
}
