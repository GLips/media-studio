import type { TuningLoop } from './tuning-loop.ts';

export type TuningJoin = TuningLoop & { park: number; loop: boolean };
export type TuningRun = { origin: number; time: number; rate: number; join?: TuningJoin; resume?: boolean };
type Position = { frame: number; locatedAt: number };
type Resting = Position & { mode: 'paused' };
type Running = Position & { mode: 'playing'; run: TuningRun };
type Dragging = Position & { mode: 'scrubbing'; before: Resting | Running };
type Playhead = Resting | Running | Dragging;

type Command =
  | { kind: 'position'; frame: number; run?: TuningRun; locate?: boolean }
  | { kind: 'tick'; clock: TuningRun; frame: number }
  | { kind: 'finish'; clock: TuningRun; frame: number; next?: TuningRun }
  | { kind: 'grab'; frame: number }
  | { kind: 'drag'; frame: number }
  | { kind: 'release'; frame: number; time: number; loop?: TuningLoop }
  | { kind: 'cancel'; time: number };

export const pausedPlayhead = (frame: number): Playhead => ({ mode: 'paused', frame, locatedAt: frame });

function position(frame: number, locatedAt: number, run?: TuningRun): Running | Resting {
  return run ? { mode: 'playing', frame, locatedAt, run } : { mode: 'paused', frame, locatedAt };
}

/** A drag owns the displayed frame until release. A clock sample belongs only to the run that requested it. */
export function nextPlayhead(state: Playhead, command: Command): Playhead {
  switch (command.kind) {
    case 'position':
      return state.mode === 'scrubbing' ? state : position(command.frame, command.locate ? command.frame : state.locatedAt, command.run);
    case 'tick':
      return state.mode === 'playing' && state.run === command.clock && command.frame !== state.frame ? { ...state, frame: command.frame } : state;
    case 'finish':
      return state.mode === 'playing' && state.run === command.clock ? position(command.frame, command.frame, command.next) : state;
    case 'grab':
      return state.mode === 'scrubbing' ? state : { mode: 'scrubbing', frame: command.frame, locatedAt: state.locatedAt, before: state };
    case 'drag':
      return state.mode === 'scrubbing' && command.frame !== state.frame ? { ...state, frame: command.frame } : state;
    case 'release': {
      if (state.mode !== 'scrubbing') return state;
      const { frame, loop } = command;
      const inside = !loop || (loop.from <= frame && frame <= loop.end);
      const run = inside && state.before.mode === 'playing' ? { origin: frame, time: command.time, rate: state.before.run.rate } : undefined;
      return position(frame, frame, run);
    }
    case 'cancel': {
      if (state.mode !== 'scrubbing') return state;
      const { before } = state;
      return before.mode === 'paused' ? before : { ...before, run: { ...before.run, origin: before.frame, time: command.time } };
    }
    default: return command satisfies never;
  }
}
