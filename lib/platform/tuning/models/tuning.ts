import type { PerformanceBindings, DirectablePart } from './tuning-object.ts';
import type { PoseBreakage } from './pose-joint.ts';

// Contracts shared by authored pieces, the live reviewer and the render worker. Only descriptors and values cross the wire.

export type TuningJson = null | boolean | number | string | readonly TuningJson[] | { readonly [k: string]: TuningJson };
export type TuningValues = Readonly<Record<string, TuningJson>>; // complete, validated, canonical key order
export type TuningMoment = { scene: string; cue: string; offsetFrames?: number } | { scene: string; edge: 'start' | 'end'; offsetFrames?: number };
export type TuningSpan = { from: TuningMoment; to: TuningMoment }; // half-open after clock resolution
export type TuningSubject =
  | { kind: 'video'; composition: string }
  | { kind: 'blockout'; composition: string; scene: string }
  | { kind: 'still'; design: string; preset: string; variant: string }
  | { kind: 'frame'; composition: string; at: TuningMoment };
export type TuningRoundKey = { project: string; subject: TuningSubject; epoch: string };
export type TuningTake = { key: string; label: string; values: TuningValues };
export type TuningSnapshot = { round: TuningRoundKey; values: TuningValues; revision: number };
export type TuningSeen = { frame: number; side: 'A' | 'B'; quality: 'draft' | 'proxy' | 'checked'; imageHash?: string };
export type TuningNoteContext = { snapshot: TuningSnapshot; seen: TuningSeen; target?: string }; // point/marks stay on thread
export type TuningPlacement = { target?: string; spans?: readonly TuningSpan[] };
export type TuningKnob<T extends TuningJson = TuningJson> = {
  id: string; label: string; description?: string; initial: T; unit?: string;
  comparison?: readonly [{ label: string; value: T }, { label: string; value: T }];
  placements: readonly TuningPlacement[]; live: 'picture' | 'proxy' | 'checked-only';
  editor: TuningEditor<T>; // resolved locally, never serialized into a review record
};
export type TuningGroup = {
  id: string; label: string; description?: string; knobs: readonly TuningKnob[]; placements?: readonly TuningPlacement[];
};
export type TuningEditor<T extends TuningJson> = {
  validate(value: TuningJson): value is T;
  /** Built-in control the reviewer can present for this domain value. */
  view: 'number' | 'choice' | 'curve' | 'timing' | 'feel' | 'response' | 'color' | 'custom' | 'property' | 'strip' | 'events';
  /** Translate an incompatible setting from a previous round. Return undefined to report a carry omission. */
  carry?(saved: TuningJson, previousUnit: string | undefined, values: TuningValues): T | undefined;
  min?: number; max?: number; step?: number; choices?: readonly T[];
  narrowReason?: string;
  /** Representative extremes of a nonnumeric domain for the models-only tuning gate. */
  extremes?: readonly T[];
  /** The motion drawn in the feel editor, sampled over the whole gesture at normalized time. */
  response?(this: void, value: T, progress: number, values: TuningValues): number;
  /** A palette entry can retain a named value used in earlier rounds. */
  swatches?: readonly TuningSwatch[];
  /** Optional authored steps for a domain such as a palette or a world-space vector. */
  nudge?(value: T, dx: number, dy: number): T;
  stride?(action: 'further' | 'back-off', from: T, to: T, current: T): { value: T; label: string };
};
export type TuningEdge = { span: TuningSpan; grip: 'from' | 'to'; changesSceneEnd: boolean };
/** A picture or sound phrase on the candidate timeline. Intervals use absolute frame numbers and an exclusive end. */
export type TuningTrack = { label: string; intervals: readonly { from: number; end: number; label: string }[] };
/** A director's moment on the resolved candidate clock. Headline and detail IDs address the same authored controls. */
export type TuningBeat = {
  id: string; scene?: string; label: string; description: string; from: number; end: number;
  controls: readonly string[]; details?: readonly string[];
  /** The sampled property that shows the consequence of directing this beat. */
  curve?: string;
};
export type TuningResolvedLane = {
  id: string; intervals: readonly { from: number; end: number }[];
  grip?: { frame: number; edge: TuningEdge; bounds?: { min: number; max: number; extend?: boolean } };
  curve?: readonly { frame: number; value: number }[];
};
export type TuningRect = { x: number; y: number; width: number; height: number }; // normalized
export type TuningPoint = { x: number; y: number };
export type TuningSwatch = { label: string; color: string; value?: string };
export type TuningCanvasGrip = { knob: string; target: string; at: TuningPoint; axis: 'x' | 'y' | 'both'; label?: string;
  guide?: readonly TuningPoint[]; audition?: { from: number; end: number; park: number; loop: boolean } };
export type TuningCurveValue = 'original' | { x1: number; y1: number; x2: number; y2: number };
export type ResolvedTuning<Piece> = PerformanceBindings & {
  objects?: readonly DirectablePart[]; values?: TuningValues; pictureInputs?(this: void, frame: number): string; pictureHistory?(frame: number): readonly number[];
  piece: Piece; fps: number; frames: number; lanes: readonly TuningResolvedLane[];
  tracks?: readonly TuningTrack[]; beats?: readonly TuningBeat[];
  /** Known rig failures at this exposure, in normalized picture coordinates. */
  breakages?(frame: number): readonly PoseBreakage<TuningPoint>[];
  /** Numeric landmarks from the same model used to draw this exposure. */
  samplePose?(frame: number): readonly number[];
  magnets: readonly { frame: number; label: string; kind: 'word' | 'beat' | 'cue' }[];
  region(target: string, frame: number): TuningRect | null;
  grips(this: void, frame: number): readonly TuningCanvasGrip[];
  moveGrip(this: void, grip: TuningCanvasGrip, frame: number, from: TuningPoint, to: TuningPoint): TuningValues;
  moveEdge(id: string, desiredFrame: number): TuningValues; // inverse of this clock, checks grid/bounds
};
export type Tuning<Piece> = {
  objects: readonly DirectablePart[]; migrate?(saved: TuningValues): TuningValues;
  groups: readonly TuningGroup[]; knobs: readonly TuningKnob[]; presets: readonly TuningTake[];
  resolve(subject: TuningSubject, values: TuningValues): ResolvedTuning<Piece>;
};
export type TuningChange =
  | { kind: 'land'; values: TuningValues }
  | { kind: 'keep'; take: TuningTake }
  | { kind: 'pair'; a: TuningTake; b: TuningTake; answer: 'a' | 'b' | 'indistinguishable' }
  | { kind: 'sign'; values: TuningValues; seen: TuningSeen };
export type TuningWrite = { round: TuningRoundKey; expectedRevision: number; operationId: string; change: TuningChange };
export type TuningFrameRequest = { round: TuningRoundKey; values: TuningValues; frame: number }; // full size, local
export type TuningFrameJob = { id: string; request: TuningFrameRequest } & (
  | { state: 'queued' | 'drawing' }
  | { state: 'ready'; imageUrl: string; imageHash: string }
  | { state: 'failed'; reason: string }
);
export type TuningCarryIssue = { takeKey: string; take: string; id: string; control: string; value: TuningJson; reason: string };
export type TuningRoundView = {
  carryIssues?: readonly TuningCarryIssue[];
  current: TuningSnapshot; original: TuningTake; takes: readonly TuningTake[];
  state: 'available' | 'open' | 'decided'; decisionId?: string;
};
export type TuningReview = {
  read(round: TuningRoundKey): Promise<TuningRoundView>;
  write(op: TuningWrite): Promise<{ result: 'saved' | 'conflict'; view: TuningRoundView }>;
  requestFrame(input: TuningFrameRequest): Promise<TuningFrameJob>;
  frameJob(id: string): Promise<TuningFrameJob>;
};

/** A storyboard-owned timing control provides the span and the one edge its binding can move. */
export type TuningTimingKnob = TuningKnob<number> & {
  editor: TuningEditor<number> & { view: 'timing' };
  edge: TuningEdge;
};
