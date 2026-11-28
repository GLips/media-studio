// picture-draft.ts: whether this render draws the picture as a draft (VideoProps.draft, a playblast), for whatever
// draws its own pixels (a three.js stage) to draw quickly instead.

import { createContext, useContext } from 'react';
import type { PictureDraft } from '../models/picture-draft.ts';

/** The draft this render draws, which Video.tsx provides; null, the default, for the real picture. */
export const PictureDraftContext = createContext<PictureDraft | null>(null);

export const usePictureDraft = (): PictureDraft | null => useContext(PictureDraftContext);
