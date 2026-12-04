// Figma stores paint colours in the document's colour profile, and the UI works in that profile's gamut, so colours
// pass between them unchanged. Legacy (unmanaged) documents count as sRGB.

import type { GamutName, Rgb } from '../shared/messages';

export const gamutName = (): GamutName => (figma.root.documentColorProfile === 'DISPLAY_P3' ? 'display-p3' : 'srgb');

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

/** The UI's values as a Figma colour. */
export const toDocument = ([r, g, b]: Rgb): RGB => ({ r: clamp01(r), g: clamp01(g), b: clamp01(b) });

/** A Figma colour as the UI's values. */
export const fromDocument = (c: RGB): Rgb => [c.r, c.g, c.b];
