// Figma stores paint colours in the document's colour profile. The picker works in sRGB, so in a Display P3
// document the values are converted on the way in and out. Legacy (unmanaged) documents are treated as sRGB.

import type { Rgb } from '../shared/messages';

// Linear-light sRGB to linear-light Display P3 and back, both D65 (CSS Color 4).
const SRGB_TO_P3 = [
  [0.8224621, 0.177538, 0.0],
  [0.0331941, 0.9668058, 0.0],
  [0.0170827, 0.0723974, 0.9105199],
];
const P3_TO_SRGB = [
  [1.2249401, -0.2249404, 0.0],
  [-0.0420569, 1.0420571, 0.0],
  [-0.0196376, -0.0786361, 1.0982735],
];

// The sRGB transfer curve, which Display P3 shares, extended to negative values.
function decode(c: number): number {
  const a = Math.abs(c);
  const v = a <= 0.04045 ? a / 12.92 : Math.pow((a + 0.055) / 1.055, 2.4);
  return c < 0 ? -v : v;
}
function encode(c: number): number {
  const a = Math.abs(c);
  const v = a <= 0.0031308 ? a * 12.92 : 1.055 * Math.pow(a, 1 / 2.4) - 0.055;
  return c < 0 ? -v : v;
}

function convert(rgb: Rgb, m: number[][]): Rgb {
  const lin = rgb.map(decode);
  return m.map((row) => encode(row[0] * lin[0] + row[1] * lin[1] + row[2] * lin[2])) as Rgb;
}

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export const isP3 = () => figma.root.documentColorProfile === 'DISPLAY_P3';

/** sRGB (0–1) to a colour for the document. */
export function toDocument(srgb: Rgb): RGB {
  const [r, g, b] = isP3() ? convert(srgb, SRGB_TO_P3) : srgb;
  return { r: clamp01(r), g: clamp01(g), b: clamp01(b) };
}

/** A colour of the document to sRGB. In a P3 document the values can lie outside 0–1. */
export function fromDocument(c: RGB): Rgb {
  const rgb: Rgb = [c.r, c.g, c.b];
  return isP3() ? convert(rgb, P3_TO_SRGB) : rgb;
}
