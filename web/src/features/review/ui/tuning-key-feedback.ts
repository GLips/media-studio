import type { PropertyRun } from '#lib/platform/tuning/models/property-keys.ts';
import type { BoundProperty } from '#lib/platform/tuning/models/property-track.ts';
import { tuningTime } from './tuning-time.ts';

/** Report the release on the picture clock, including when one drawing spans several delivered frames. */
export function tuningKeyFeedback(track: BoundProperty, run: PropertyRun, frame: number, fps: number) {
  const keyed = `${track.label} keyed at ${tuningTime(frame, fps)}.`;
  const last = run.keys[run.keys.length - 1].at;
  const lastFrame = track.clock.toFrame(last);
  const next = track.layer.runs[track.layer.runs.indexOf(run)+1];
  if (run.hold) return `${keyed} ${next ? 'Held into the next keyed passage.' : 'Held to the cut.'}`;
  const release = track.clock.toFrame(last + run.after);
  if (next && track.clock.toFrame(Math.max(last, next.keys[0].at-next.before)) < release)
    return `${keyed} The next keyed passage takes over during the return.`;
  if (release > track.end) return `${keyed} The cut comes before the full return.`;
  const when = lastFrame > frame ? ` after the last key at ${tuningTime(lastFrame, fps)}` : '';
  if (!run.after) return `${keyed} Original motion resumes on the drawing after ${tuningTime(lastFrame,fps)}.`;
  if (track.choices) return `${keyed} Original motion resumes at ${tuningTime(release, fps)}.`;
  return `${keyed} Blends back over ${tuningTime(release-lastFrame, fps)}${when}.`;
}
