import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { boundedLoop, clampTuningFrame, loopFrameAt, type TuningLoop } from './tuning-loop.ts';

export type TuningJoin = TuningLoop & { park: number; loop: boolean };
type Run = { origin: number; time: number; join?: TuningJoin; resume?: boolean };
type Marks = { scope: string; range: TuningLoop; manual: boolean };

/** Both panes and their audio run from one clock. A loop stays armed through value edits and pauses. */
export function useTuningTransport(initial: number, fps: number, frames: number, readPlayback?: () => { frame: number; playing: boolean } | undefined) {
  const [frame, setFrame] = useState(initial);
  const [run, setRun] = useState<Run | null>(null);
  const [looping, enableLoop] = useState(false);
  const [marks, setMarks] = useState<Marks>({ scope: '', manual: false, range: { from: initial, end: initial + fps * 2 } });
  const [locatedAt, setLocatedAt] = useState(initial);
  const region = boundedLoop(marks.range, frames);
  const mediaStarted = useRef(false);
  const previous = useRef({ frame: initial, playing: false, looping: false });

  function seek(f: number, length = frames) {
    setRun(null);
    const next = clampTuningFrame(f, length);
    setFrame(next);
    setLocatedAt(next);
  }
  function start(f: number, join?: TuningJoin, resume = false) {
    mediaStarted.current = false;
    const origin = clampTuningFrame(f, frames);
    setFrame(origin);
    setRun({ origin, time: performance.now(), join, resume });
  }
  function play(f: number) {
    start(looping ? loopFrameAt(f, 0, region) : f);
  }
  function locate(f: number) {
    setLocatedAt(f);
    if (run) start(f);
    else seek(f);
  }
  function replay(join: TuningJoin, resume = false) {
    if (looping && run) return;
    start(join.from, join, resume);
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
  function toggleLoop() {
    enableLoop(!looping);
    if (!looping || run) start(looping ? frame : region.from);
  }
  const advance = useEffectEvent((active: Run, now: number) => {
    if (readPlayback && !active.join) {
      if (looping && region.from === region.end) { setFrame(region.from); return true; }
      const media = readPlayback();
      if (media?.playing) {
        mediaStarted.current = true;
        setFrame(clampTuningFrame(media.frame, frames));
      } else if (media && mediaStarted.current) {
        seek(looping ? region.from : frames - 1);
        return false;
      }
      return true;
    }
    const elapsed = Math.floor((now - active.time) * fps / 1000);
    const range = active.join ? boundedLoop(active.join, frames) : region;
    if (active.join?.loop || (!active.join && looping)) {
      setFrame(loopFrameAt(active.origin, elapsed, range));
      return true;
    }
    const next = active.origin + elapsed;
    const end = active.join ? range.end : frames - 1;
    if (next <= end) { setFrame(next); return true; }
    if (active.resume && end < frames - 1) play(end + 1);
    else seek(active.join?.park ?? end);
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
    frame: clampTuningFrame(frame, frames), playing: run !== null, region, looping, locatedAt,
    playback: readPlayback && run && !run.join ? { started: run.time, from: run.origin, range: looping ? region : undefined } : undefined,
    seek, locate, play, replay, setRegion, propose, toggleLoop,
    pause: () => setRun(null),
    begin: () => {
      previous.current = { frame: clampTuningFrame(frame, frames), playing: run !== null, looping: looping && run !== null };
      if (!looping) setRun(null);
    },
    preview: (f: number, length = frames) => {
      if (!previous.current.looping) setFrame(clampTuningFrame(f, length));
    },
    cancel: () => {
      if (!previous.current.looping) {
        if (previous.current.playing) play(previous.current.frame);
        else seek(previous.current.frame);
      }
    },
    land: (join?: TuningJoin) => {
      if (previous.current.looping) return;
      if (join) replay(join, previous.current.playing);
      else if (previous.current.playing) play(frame);
    },
  };
}
