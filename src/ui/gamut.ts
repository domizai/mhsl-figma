// The gamut the UI works in: the document's colour profile, sRGB or Display P3. Colours are the gamut's own values
// (gamma-encoded, 0–1), as Figma stores them, and s = 1 lies on the gamut's edge.

import mhsl, { srgb, toHex, type Gamut } from '../../vendor/mhsl/mhsl.js';
import p3 from '../../vendor/mhsl/mhsl-p3.js';
import type { GamutName, Rgb } from '../shared/messages';

export const GAMUTS: Record<GamutName, Gamut> = { srgb, 'display-p3': p3 };

let current: GamutName = 'srgb';

export const gamutName = () => current;
export const gamut = () => GAMUTS[current];
/** The options for the mHSL functions. */
export const inGamut = () => ({ gamut: GAMUTS[current] });
/** The canvas colour space for the gamut. */
export const colourSpace = (): PredefinedColorSpace => (current === 'display-p3' ? 'display-p3' : 'srgb');

export function setGamutName(name: GamutName) {
  current = name;
}

const cssP3 = typeof CSS !== 'undefined' && CSS.supports('color', 'color(display-p3 1 0 0)');
const n4 = (x: number) => String(Number(x.toFixed(4)));

/** CSS for a colour of the gamut: a hex code in sRGB, color(display-p3 …) in Display P3, or where the browser
 *  can't show that, the colour brought into sRGB at the same hue and lightness. */
export function cssColour(rgb: Rgb): string {
  if (current === 'srgb') return toHex(rgb);
  if (cssP3) return `color(display-p3 ${rgb.map(n4).join(' ')})`;
  return mhsl.fromChannels(rgb, [0, 1, 0], inGamut()).hex;
}

/** The same colour in another gamut, moved inside it at the same hue and lightness if it lies outside. */
export function convertRgb(rgb: Rgb, from: GamutName, to: GamutName): Rgb {
  if (from === to) return rgb;
  const { r, g, b } = mhsl.fromChannels(rgb, [0, 1, 0], { gamut: GAMUTS[from] }).regamut(GAMUTS[to]).channels;
  return [r, g, b];
}

/** Whether a colour of the gamut lies inside sRGB, and how it shows on an sRGB screen. */
export function srgbOf(rgb: Rgb): { inside: boolean; hex: string } {
  if (current === 'srgb') return { inside: true, hex: toHex(rgb) };
  const c = mhsl.fromChannels(rgb, [0, 1, 0], inGamut());
  return { inside: c.inSrgb, hex: c.hex };
}
