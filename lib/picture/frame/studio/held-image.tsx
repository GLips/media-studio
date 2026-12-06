import { useCallback, useContext, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { useVideoFormat } from './video-format.ts';
import { usePictureDraft } from './picture-draft.ts';
import { PicturePreviewCache } from './picture-preview-cache.ts';
import { rehearsalBudget, rehearsalBytes } from './picture-preview-budget.ts';

type Plate = { canvas: HTMLCanvasElement; dispose: () => void };
const plates = new Map<string, Plate>();
const fit = { width: '100%', height: '100%', objectFit: 'cover' } as const;

function sourceSize(frame: CanvasImageSource) {
  if ('videoWidth' in frame) return [frame.videoWidth, frame.videoHeight];
  if ('naturalWidth' in frame) return [frame.naturalWidth, frame.naturalHeight];
  if ('displayWidth' in frame) return [frame.displayWidth, frame.displayHeight];
  if (typeof frame.width === 'number' && typeof frame.height === 'number') return [frame.width, frame.height];
  return undefined;
}

function touch(plate: Plate) {
  rehearsalBudget.touch(plate.dispose, plate.canvas.width * plate.canvas.height * 4);
}

/** A static 2D source beneath animated layers. A decoder or canvas painter publishes its held image once.
 * The source should cover the picture; include all source/appearance inputs in identity. */
export function HeldImage({ identity, children }: { identity: string; children: (publish?: (image: CanvasImageSource) => void) => ReactNode }) {
  const preview = useContext(PicturePreviewCache), draft = usePictureDraft();
  const { width, height } = useVideoFormat();
  const key = preview && draft?.cacheFrames && JSON.stringify([preview.generation, identity, width, height, draft.scale]);
  const [captured, setCaptured] = useState<{ key: string; plate: Plate } | null>(null);
  const plate = key && (captured?.key === key ? captured.plate : plates.get(key));
  const visible = useRef<HTMLCanvasElement>(null);
  const publish = useCallback((image: CanvasImageSource) => {
    if (!key || !draft) return;
    const existing = plates.get(key);
    if (existing) { setCaptured({key, plate: existing}); return; }
    const size = sourceSize(image);
    if (!size || !size[0] || !size[1]) return;
    if (size[0] * size[1] * 4 > rehearsalBytes) return;
    // Preserve the decoder's source raster. CSS fits it once, exactly as it fits the live image.
    const canvas = document.createElement('canvas');
    [canvas.width, canvas.height] = size;
    canvas.getContext('2d')!.drawImage(image, 0, 0, canvas.width, canvas.height);
    const saved = { canvas, dispose: () => { plates.delete(key); } };
    plates.set(key, saved); touch(saved); setCaptured({key, plate: saved});
  }, [key, draft]);
  useLayoutEffect(() => {
    if (!plate || !visible.current) return;
    if (key && plates.get(key) === plate) touch(plate);
    visible.current.getContext('2d')!.drawImage(plate.canvas, 0, 0);
  }, [plate, key]);
  return plate ? <canvas ref={visible} width={plate.canvas.width} height={plate.canvas.height} style={fit} /> : children(key ? publish : undefined);
}
