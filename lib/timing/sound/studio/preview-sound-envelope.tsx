// Remotion decodes and positions each source. Its volume callback runs once per picture frame.
// Schedule the render's envelope on the same Web Audio clock so a short fade survives a slow frame.
import { useContext, useLayoutEffect, useMemo, type ReactNode } from 'react';
import { Internals } from 'remotion';
import { soundEnvelopeGainAt, soundEnvelopeOf, type SoundEnvelope } from '../models/sound-clip.ts';

/** Routes a clip through its gain envelope, retaining the Player's master volume, mute and playback rate. */
export function PreviewSoundEnvelope({ volume, duration, fps, id, children }: {
  volume: (seconds: number) => number; duration: number; fps: number; id: string; children: (automated: boolean) => ReactNode;
}) {
  const shared = useContext(Internals.SharedAudioContext);
  const sequence = useContext(Internals.SequenceContext);
  const { playbackRate } = Internals.usePlaybackRate();
  const clipTime = (sequence?.absoluteFrom ?? 0) / fps;
  const rate = playbackRate * (sequence?.playbackRate ?? 1);
  const bus = useMemo(() => shared?.audioContext && shared.gainNode
    ? { ...shared, gainNode: shared.audioContext.createGain() } : shared, [shared]);
  const gain = bus === shared ? undefined : bus?.gainNode;
  const envelope = useMemo(() => soundEnvelopeOf(volume, duration, id), [volume, duration, id]);
  useLayoutEffect(() => {
    if (!gain || !shared?.gainNode) return undefined;
    gain.connect(shared.gainNode);
    return () => { gain.disconnect(); };
  }, [gain, shared?.gainNode]);
  useLayoutEffect(() => {
    if (!gain || !shared) return undefined;
    const schedule = () => {
      const now = gain.context.currentTime;
      const start = shared.audioSyncAnchor.value + clipTime / playbackRate;
      schedulePreviewEnvelope(gain.gain, envelope, now, start, rate);
    };
    schedule();
    return shared.audioSyncAnchorEmitter.subscribe(schedule).remove;
  }, [shared, gain, envelope, clipTime, playbackRate, rate]);
  return <Internals.SharedAudioContext value={bus}>{children(!!gain)}</Internals.SharedAudioContext>;
}

type GainAutomation = {
  cancelScheduledValues(time: number): void;
  setValueAtTime(level: number, time: number): void;
  linearRampToValueAtTime(level: number, time: number): void;
};

/** Replace the clip's gain automation at a play, seek, loop wrap or gain edit on the Player's clock. */
export function schedulePreviewEnvelope(gain: GainAutomation,
  envelope: SoundEnvelope, now: number, start: number, rate: number): void {
  const elapsed = (now - start) * rate;
  gain.cancelScheduledValues(now);
  gain.setValueAtTime(soundEnvelopeGainAt(envelope, elapsed), now);
  if (typeof envelope === 'number') return;
  for (const [seconds, level] of envelope) {
    if (seconds > elapsed) gain.linearRampToValueAtTime(level, start + seconds / rate);
  }
}
