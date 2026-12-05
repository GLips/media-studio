import type { ResolvedTuning, TuningCanvasGrip, TuningJson, TuningKnob, TuningValues } from '#lib/platform/tuning/models/tuning.ts';

export type TuningPictureEdit = {
  onSelectGrip?: (grip: TuningCanvasGrip) => void;
  onBegin: (knob: string) => void;
  onPreview: (values: TuningValues) => void;
  onLand: (values: TuningValues, audition?: TuningCanvasGrip['audition']) => void;
  onCancel: () => void;
};

export type TuningGripInput = TuningPictureEdit & {
  resolved: Pick<ResolvedTuning<never>, 'moveGrip'>; frame: number; values: TuningValues;
  grip: TuningCanvasGrip; knob: TuningKnob; sourceSize: { width: number; height: number };
};

type GripPointer = { id: number; x: number; y: number; width: number; height: number };
type PaintTick = { schedule: (fn: () => void) => number; cancel: (id: number) => void };

/** One capture owns its inverse and baseline through release, including while the host displays newer candidates. */
export class TuningPictureGesture {
  private readonly start: TuningGripInput;
  private readonly tick: PaintTick;
  private readonly pointer?: GripPointer;
  private pending: number | null = null;
  private open = true;
  private dx = 0;
  private dy = 0;
  private nudged: TuningJson | undefined;

  constructor(start: TuningGripInput, pointer?: GripPointer, tick: PaintTick = { schedule: fn => requestAnimationFrame(fn), cancel: id => cancelAnimationFrame(id) }) {
    this.start = start;
    this.pointer = pointer;
    this.tick = tick;
    start.onBegin(start.grip.knob);
  }

  get pointerId() { return this.pointer?.id; }

  private value() {
    const { values, knob, resolved, grip, frame } = this.start;
    if (this.nudged !== undefined) return { ...values, [knob.id]: this.nudged };
    const to = { x: grip.at.x + this.dx, y: grip.at.y + this.dy };
    return resolved.moveGrip(grip, frame, grip.at, to);
  }

  private queue() {
    if (this.pending !== null || !this.open) return;
    this.pending = this.tick.schedule(() => {
      this.pending = null;
      if (this.open) this.start.onPreview(this.value());
    });
  }

  move(id: number, x: number, y: number, gain: number) {
    const p = this.pointer;
    if (!this.open || !p || p.id !== id) return;
    if (this.start.grip.axis !== 'y') this.dx += (x - p.x) * gain / p.width;
    if (this.start.grip.axis !== 'x') this.dy += (y - p.y) * gain / p.height;
    p.x = x;
    p.y = y;
    this.queue();
  }

  nudge(dx: number, dy: number, ticks: number) {
    const { knob, sourceSize, grip } = this.start;
    if (!this.open || this.pointer || !(dx && grip.axis !== 'y' || dy && grip.axis !== 'x')) return;
    const current = this.nudged === undefined ? this.start.values[knob.id] : this.nudged, { step, min, max } = knob.editor;
    if (knob.editor.nudge) {
      const next = knob.editor.nudge(current, dx * ticks, dy * ticks);
      if (knob.editor.validate(next)) this.nudged = next;
    } else if (typeof current === 'number' && step !== undefined && min !== undefined && max !== undefined) {
      const next = Math.min(max, Math.max(min, current + (dx || dy) * ticks * step));
      const value = Number(next.toPrecision(12));
      if (knob.editor.validate(value)) this.nudged = value;
    } else {
      this.dx += dx * ticks / sourceSize.width;
      this.dy += dy * ticks / sourceSize.height;
    }
    this.queue();
  }

  finish(commit: boolean) {
    if (!this.open) return;
    this.open = false;
    if (this.pending !== null) this.tick.cancel(this.pending);
    if (!commit || (!this.dx && !this.dy && this.nudged === undefined)) { this.start.onCancel(); return; }
    const next = this.value();
    if (JSON.stringify(next) === JSON.stringify(this.start.values)) this.start.onCancel();
    else this.start.onLand(next, this.start.grip.audition);
  }
}
