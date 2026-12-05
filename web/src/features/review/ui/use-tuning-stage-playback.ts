import { useCallback, useEffectEvent, useLayoutEffect, useRef, useState, type RefObject } from 'react';
import type { PlayerRef } from '@remotion/player';

import type { StagePictures } from './tuning-stage-player.tsx';

type Sources = Omit<StagePictures, 'onDrawn'>;
type Request = { started?: number; origin: number; end: number; from: number; advancing: boolean };
export type DrawnStage = { frame: number; buffering: () => boolean };

function stageCanvas(player: PlayerRef, other: HTMLDivElement | null) {
  const selector = 'canvas[data-rehearsal-capacity]';
  return [player.getContainerNode()?.querySelector<HTMLCanvasElement>(selector), other?.querySelector<HTMLCanvasElement>(selector)];
}

/** Prepare a short GPU passage while paused. The same player then runs its cached frames and native audio. */
export function useTuningStagePlayback(player: RefObject<PlayerRef | null>, request: Request, sources: Sources,
  screen: HTMLDivElement | null, muted: boolean) {
  const drawn = useRef<DrawnStage | null>(null);
  const onDrawn = useCallback((stamp: DrawnStage) => { drawn.current = stamp; }, []);
  const [progress, prepare] = useState<number | null>(null);
  const prior = useRef<{ sources: Sources; from: number; end: number; canvases: ReturnType<typeof stageCanvas> } | null>(null);
  const start = useEffectEvent((cmd: Request, version: Sources, peer: HTMLDivElement | null) => {
    const handle = player.current;
    if (!handle) return undefined;
    handle.pause();
    const seek = (frame: number) => { if (handle.getCurrentFrame() !== frame) handle.seekTo(frame); };
    seek(cmd.origin);
    if (!cmd.advancing) {
      const stop = requestAnimationFrame(() => prepare(null));
      return () => cancelAnimationFrame(stop);
    }
    const play = () => { prepare(null); seek(cmd.origin); handle.play(); };
    let raf = 0;
    function begin() {
      const initial = drawn.current;
      if (!initial || initial.buffering()) { raf = requestAnimationFrame(begin); return; }
      const canvases = stageCanvas(handle!, peer);
      const sizes = canvases.flatMap(canvas => canvas ? [Number(canvas.dataset.rehearsalCapacity)] : []);
      const length = cmd.end - cmd.from + 1;
      const previous = prior.current;
      const ready = previous && previous.sources === version && previous.from <= cmd.from && cmd.end <= previous.end &&
        canvases.every((canvas, index) => canvas === previous.canvases[index]);
      if (ready || length < 2 || !sizes.length || length > Math.min(...sizes)) { play(); return; }
      let cursor = cmd.from;
      prepare(0); seek(cursor);
      function advance() {
        const stamp = drawn.current;
        if (stamp?.frame === cursor && !stamp.buffering()) {
          if (cursor === cmd.end) {
            prior.current = {sources:version, from:cmd.from, end:cmd.end, canvases};
            play(); return;
          }
          cursor++;
          prepare(Math.floor(100 * (cursor - cmd.from) / length));
          seek(cursor);
        }
        raf = requestAnimationFrame(advance);
      }
      raf = requestAnimationFrame(advance);
    }
    raf = requestAnimationFrame(begin);
    return () => cancelAnimationFrame(raf);
  });
  const { started, origin, end, from, advancing } = request;
  useLayoutEffect(() => start({started, origin, end, from, advancing}, sources, screen), [started, origin, end, from, advancing, sources, screen]);
  useLayoutEffect(() => {
    const handle = player.current;
    if (!handle) return;
    if (muted || !advancing || progress !== null) handle.mute();
    else handle.unmute();
  }, [muted, advancing, progress, player]);
  return { onDrawn, progress };
}
