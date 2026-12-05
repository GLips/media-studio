import { useCallback, useEffect, useEffectEvent, useReducer, useRef, useState } from 'react';
import { reviewShuttleRate } from './review-shuttle.ts';
import { boundedLoop, clampTuningFrame, loopFrameAt, type TuningLoop } from './tuning-loop.ts';
import { nextPlayhead, pausedPlayhead, type TuningJoin, type TuningRun } from './tuning-playhead.ts';
export type { TuningJoin } from './tuning-playhead.ts';

type Marks = { scope: string; range: TuningLoop; manual: boolean };

/** Both panes and their audio run from one clock. A loop stays armed through value edits and pauses. */
export function useTuningTransport(initial: number, fps: number, frames: number, readPlayback?: () => { frame: number; playing: boolean } | undefined) {
  const [head, dispatch] = useReducer(nextPlayhead, initial, pausedPlayhead);
  const { frame, locatedAt } = head;
  const run = head.mode === 'playing' ? head.run : undefined;
  const [looping, enableLoop] = useState(false);
  const [marks, setMarks] = useState<Marks>({ scope: '', manual: false, range: { from: initial, end: initial + fps * 2 } });
  const region = boundedLoop(marks.range, frames);
  const marked = looping ? region : undefined;
  const mediaStarted = useRef<TuningRun | undefined>(undefined);
  const previous = useRef({ frame: initial, rate: 0, looping: false });

  function seek(f: number, length = frames) {
    dispatch({ kind: 'position', frame: clampTuningFrame(f, length), locate: true });
  }
  function start(f: number, rate: number, join?: TuningJoin, resume = false) {
    const origin = clampTuningFrame(f, frames);
    dispatch({ kind: 'position', frame: origin, run: { origin, time: performance.now(), rate, join, resume } });
  }
  function play(f: number, rate = 1) {
    const bounds = looping ? region : { from: 0, end: frames - 1 };
    let origin = f;
    if (f < bounds.from || f > bounds.end) origin = rate < 0 ? bounds.end : bounds.from;
    else if (rate < 0 && f === bounds.from) origin = bounds.end;
    else if (rate > 0 && f === bounds.end) origin = bounds.from;
    start(origin, rate);
  }
  function locate(f: number) {
    const origin = clampTuningFrame(f, frames);
    dispatch({ kind: 'position', frame: origin, locate: true, run: run && { origin, time: performance.now(), rate: run.rate } });
  }
  function replay(join: TuningJoin, resume = false) {
    if (looping && run) return;
    start(join.from, 1, join, resume);
  }
  const propose = useCallback((scope: string, range: TuningLoop) => {
    setMarks(old => {
      if (scope === old.scope && (old.manual || (old.range.from === range.from && old.range.end === range.end))) return old;
      return { scope, range, manual: false };
    });
  }, []);
  function setRegion(range: TuningLoop) {
    setMarks(old => ({ ...old, manual: true, range: boundedLoop(range, frames) }));
  }
  function playLoop(range: TuningLoop) {
    const next = boundedLoop(range, frames);
    setRegion(next);
    enableLoop(true);
    start(next.from, 1);
  }
  function toggleLoop() {
    enableLoop(!looping);
    if (!looping || run) start(looping ? frame : region.from, run?.rate ?? 1);
  }
  const advance = useEffectEvent((active: TuningRun, now: number) => {
    if (run !== active) return false;
    const tick = (f: number) => dispatch({ kind: 'tick', clock: active, frame: f });
    if (readPlayback && active.rate > 0) {
      const range = active.join ? boundedLoop(active.join, frames) : marked;
      const repeats = active.join?.loop ?? looping;
      if (repeats && range && range.from === range.end) { tick(range.from); return true; }
      const media = readPlayback();
      if (media?.playing) {
        mediaStarted.current = active;
        tick(clampTuningFrame(media.frame, frames));
      } else if (media && mediaStarted.current === active) {
        const end = range?.end ?? frames - 1;
        const next = active.resume && end < frames - 1 ? { origin: end + 1, time: now, rate: 1 } : undefined;
        dispatch({ kind: 'finish', clock: active, frame: next?.origin ?? active.join?.park ?? end, next });
        return false;
      }
      return true;
    }
    const elapsed = Math.trunc((now - active.time) * fps * active.rate / 1000);
    const range = active.join ? boundedLoop(active.join, frames) : region;
    if (active.join?.loop || (!active.join && looping)) {
      tick(loopFrameAt(active.origin, elapsed, range));
      return true;
    }
    const next = active.origin + elapsed;
    const end = active.join ? range.end : frames - 1;
    if (next >= 0 && next <= end) { tick(next); return true; }
    const nextRun = active.resume && end < frames - 1 ? { origin: end + 1, time: now, rate: 1 } : undefined;
    dispatch({ kind: 'finish', clock: active, frame: nextRun?.origin ?? active.join?.park ?? (active.rate < 0 ? 0 : end), next: nextRun });
    return false;
  });
  useEffect(() => {
    if (!run) return undefined;
    let raf = 0;
    const tick = (now: number) => {
      if (advance(run, now)) raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [run]);
  return {
    frame: clampTuningFrame(frame, frames), playing: !!run, rate: run?.rate ?? 0, region, looping, locatedAt,
    playback: readPlayback && run && run.rate > 0 ? { started: run.time, from: run.origin,
      range: run.join ? boundedLoop(run.join, frames) : marked, loop: run.join?.loop ?? looping } : undefined,
    seek, locate, play, replay, setRegion, propose, playLoop, toggleLoop,
    stepBy: (amount: number) => seek(frame + amount),
    shuttle: (direction: -1 | 1) => play(frame, reviewShuttleRate(run?.rate ?? 0, direction)),
    beginScrub: (f: number) => dispatch({ kind: 'grab', frame: clampTuningFrame(f, frames) }),
    scrubTo: (f: number) => dispatch({ kind: 'drag', frame: clampTuningFrame(f, frames) }),
    endScrub: (f: number) => dispatch({ kind: 'release', frame: clampTuningFrame(f, frames), time: performance.now(), loop: looping ? region : undefined }),
    cancelScrub: () => dispatch({ kind: 'cancel', time: performance.now() }),
    pause: () => dispatch({ kind: 'position', frame }),
    begin: () => {
      previous.current = { frame: clampTuningFrame(frame, frames), rate: run?.rate ?? 0, looping: looping && !!run };
      if (!looping) dispatch({ kind: 'position', frame });
    },
    preview: (f: number, length = frames) => {
      if (!previous.current.looping) dispatch({ kind: 'position', frame: clampTuningFrame(f, length) });
    },
    cancel: () => {
      if (!previous.current.looping) {
        if (previous.current.rate) play(previous.current.frame, previous.current.rate);
        else seek(previous.current.frame);
      }
    },
    land: (join?: TuningJoin) => {
      if (previous.current.looping) return;
      if (join) replay(join, previous.current.rate !== 0);
      else if (previous.current.rate) play(frame, previous.current.rate);
    },
  };
}
