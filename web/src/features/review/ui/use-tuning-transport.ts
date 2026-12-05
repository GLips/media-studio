import { useEffect, useEffectEvent, useRef, useState } from 'react';

export type TuningJoin = { from: number; end: number; park: number; loop: boolean };
type Run = { origin: number; time: number; join?: TuningJoin; resume?: boolean };

const clamp = (f: number, length: number) => Math.max(0, Math.min(length - 1, Math.round(f)));

/** Both panes read one clock. Seeks and releases replace the running audition, including its pending park. */
export function useTuningTransport(initial: number, fps: number, frames: number) {
  const [frame, setFrame] = useState(initial);
  const [run, setRun] = useState<Run | null>(null);
  const previous = useRef({ frame, playing: false });
  const seek = (f: number, length = frames) => {
    setRun(null);
    setFrame(clamp(f, length));
  };
  const play = (from: number) => {
    setFrame(clamp(from, frames));
    setRun({ origin: clamp(from, frames), time: performance.now() });
  };
  const replay = (join: TuningJoin, resume = false) => {
    setFrame(clamp(join.from, frames));
    setRun({ origin: clamp(join.from, frames), time: performance.now(), join, resume });
  };
  const finish = useEffectEvent((ended: Run, end: number) => {
    if (ended.join?.loop) replay(ended.join, ended.resume);
    else if (ended.join && ended.resume && end < frames - 1) play(end + 1);
    else seek(ended.join?.park ?? end);
  });
  useEffect(() => {
    if (!run) return undefined;
    let raf = 0;
    const tick = (now: number) => {
      const next = run.origin + Math.floor(((now - run.time) * fps) / 1000);
      const end = Math.min(frames - 1, run.join?.end ?? frames - 1);
      if (next > end) {
        finish(run, end);
        return;
      }
      setFrame(next);
      raf = requestAnimationFrame(tick);
    };
    raf = requestAnimationFrame(tick);
    return () => cancelAnimationFrame(raf);
  }, [run, fps, frames]);
  return {
    frame: clamp(frame, frames),
    playing: run !== null,
    seek,
    play,
    replay,
    pause: () => setRun(null),
    setJoinLoop: (loop:boolean) => setRun(clock => clock?.join ? {...clock,join:{...clock.join,loop}} : clock),
    begin: () => {
      previous.current = { frame: clamp(frame, frames), playing: run !== null };
      setRun(null);
    },
    cancel: () => (previous.current.playing ? play(previous.current.frame) : seek(previous.current.frame)),
    land: (join?: TuningJoin) => {
      if (join) replay(join, previous.current.playing);
    },
  };
}
