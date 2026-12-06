import { createContext } from 'react';

/** A prepared sublayer's texture can be evicted independently of its scene and pane. */
export type PicturePreviewLayer = { bytes: number; resident: () => boolean; settle: () => Promise<void> };

/** Identity of live preview pixels, separate from serializable render props.
 * A layer may declare a held exposure whose identity is independent of other tracks. */
export const PicturePreviewCache = createContext<{
  readonly generation: string;
  readonly pane?: string;
  readonly inputs: (frame: number) => string;
  readonly layer?: (frame: number, id: string, entry: PicturePreviewLayer) => void;
  readonly forgetLayer?: (id: string) => void;
} | null>(null);
