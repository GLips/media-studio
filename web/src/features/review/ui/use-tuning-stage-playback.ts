import { useCallback, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { PlayerRef } from '@remotion/player';
import type { StagePictures } from './tuning-stage-player.tsx';
import { warmStagePassage } from './tuning-stage-warmth.ts';
import { prepareStagePictures, type PreparedPictures } from './tuning-prepared-clip.tsx';

type Sources = Omit<StagePictures, 'onDrawn' | 'prepared'>;
type Request = { started?: number; origin: number; end: number; from: number; advancing: boolean; loop: boolean; fps: number; frames: number };
export type DrawnStage = { frame: number; buffering: () => boolean };
type Prepared = { sources: Sources; from: number; end: number; pictures: PreparedPictures };

/** Start live. If the committed source frames repeatedly miss their deadlines, prepare the composed passage. */
export function useTuningStagePlayback(player: RefObject<PlayerRef | null>, request: Request, sources: Sources, muted: boolean) {
  const drawn = useRef<DrawnStage | null>(null);
  const onDrawn = useCallback((stamp: DrawnStage) => { drawn.current = stamp; }, []);
  const [busy, prepare] = useState(false), [progress, report] = useState<number | null>(null), [failure, fail] = useState<string | null>(null);
  const [prepared, show] = useState<Prepared | null>(null), [retry, again] = useState(0);
  const lastPrepared = useRef<Prepared | null>(null);
  const start = useEffectEvent((cmd: Request, version: Sources, retrying: number) => {
    const handle = player.current;
    if (!handle) return undefined;
    const controller = new AbortController();
    let raf = 0;
    handle.pause();
    const seek = (frame: number) => { if (handle.getCurrentFrame() !== frame) handle.seekTo(frame); };
    seek(cmd.origin);
    function play() { prepare(false); fail(null); handle?.play(); }
    const run = () => {
      fail(null); prepare(false);
      if (!cmd.advancing) { show(null); return; }
      const known = lastPrepared.current;
      if (cmd.loop && known?.sources === version && known.from <= cmd.from && cmd.end < known.end) {
        show(known); play(); return;
      }
      show(null); play();
      let last = -1, ticks = 0, started = performance.now(), slow = 0, capturedTo = -1, triedLayers = false;
      let next: Promise<{ clip: Prepared } | { error: unknown }> | undefined;
      const read = async (from: number, end: number) => ({ sources: version, from, end,
        pictures: await prepareStagePictures(version, version.subject, from, end, cmd.fps, controller.signal) });
      async function switchTo(from: number, end: number, resume: number) {
        handle!.pause(); report(null); prepare(true);
        try {
          const result = next ? await next : { clip: await read(from, end) };
          if ('error' in result) throw result.error;
          const ready = result.clip;
          if (controller.signal.aborted) return;
          show(ready); lastPrepared.current = ready; capturedTo = end;
          raf = requestAnimationFrame(() => {
            if (controller.signal.aborted) return;
            seek(resume); play();
            if (!cmd.loop && end < cmd.frames) {
              // Render the next bounded window while this one plays. Observe rejection immediately;
              // report it only if the director reaches that window.
              next = read(end, Math.min(cmd.frames, end + Math.ceil(4 * cmd.fps))).then(clip => ({ clip }), (error: Error) => ({ error }));
              raf = requestAnimationFrame(sample);
            }
          });
        } catch (error) {
          if (controller.signal.aborted) return;
          prepare(false); fail(error instanceof Error ? error.message : String(error));
        }
      }
      async function recover(from: number, end: number, resume: number) {
        if (triedLayers || !version.warmth.canPrepare(version, from, end - 1, cmd.fps)) {
          await switchTo(from, end, resume); return;
        }
        triedLayers = true;
        handle!.pause(); report(null); prepare(true);
        try {
          const ready = await warmStagePassage(version.warmth, version, from, end - 1, cmd.fps, { seek, resume, signal: controller.signal,
            progress: report, settled: frame => drawn.current?.frame === frame && !drawn.current.buffering() });
          if (controller.signal.aborted) return;
          if (!ready) { await switchTo(from, end, resume); return; }
          play(); started = performance.now(); ticks = 0; last = -1; slow = 0;
          raf = requestAnimationFrame(sample);
        } catch (error) {
          if (!controller.signal.aborted) { prepare(false); fail(error instanceof Error ? error.message : String(error)); }
        }
      }
      function sample(now: number) {
        if (controller.signal.aborted) return;
        const current = handle!.getCurrentFrame();
        if (capturedTo >= 0) {
          if (current + 1 >= capturedTo) {
            void switchTo(capturedTo, Math.min(cmd.frames, capturedTo + Math.ceil(4 * cmd.fps)), capturedTo); return;
          }
        } else {
          const frame = drawn.current?.frame;
          if (frame !== undefined && frame !== last) { last = frame; ticks++; }
          const elapsed = now - started;
          if (elapsed >= 500) {
            const expected = Math.min(cmd.frames, elapsed * cmd.fps / 1000);
            // A single cold pipeline or decode should amortize across subsequent frames.
            slow = ticks < expected * .89 ? slow + 1 : 0;
            ticks = 0; started = now;
            if (slow >= 2 && cmd.frames > 1) {
              const from = cmd.loop ? cmd.from : current;
              const end = cmd.loop ? cmd.end + 1 : Math.min(cmd.frames, cmd.end >= from ? cmd.end + 1 : from + Math.ceil(4 * cmd.fps));
              void recover(from, end, cmd.loop ? cmd.origin : current); return;
            }
          }
        }
        if (handle!.isPlaying() || drawn.current?.buffering()) raf = requestAnimationFrame(sample);
      }
      if (retrying && failure) { void switchTo(cmd.from, cmd.end + 1, cmd.origin); return; }
      raf = requestAnimationFrame(sample);
    };
    raf = requestAnimationFrame(run);
    return () => { controller.abort(); cancelAnimationFrame(raf); };
  });
  const { started, origin, end, from, advancing, fps, frames, loop } = request;
  useLayoutEffect(() => start({started, origin, end, from, advancing, fps, frames, loop}, sources, retry),
    [started, origin, end, from, advancing, fps, frames, loop, sources, retry]);
  useLayoutEffect(() => {
    const handle = player.current;
    if (muted || !advancing || busy || failure) handle?.mute();
    else handle?.unmute();
  }, [muted, advancing, busy, failure, player]);
  return { onDrawn, busy, progress, failure, retry: () => again(n => n + 1), prepared: prepared?.sources === sources && advancing ? prepared.pictures : undefined };
}
