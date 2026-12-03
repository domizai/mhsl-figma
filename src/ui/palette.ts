// mHSL palettes, ported from mpcs/site/src/palette.js (blending, tints and shades) and
// mpcs/site/components/palette-matrix.js (the matrix layout), so the plugin makes the same colours as mhsl.space.
//
// The steps between colours are blended under BLEND, (1, 0, 1): there c₁ is the same at every hue and, over the
// middle of the lightness range, at every lightness, so blending s evenly blends colourfulness evenly. The tints
// and shades keep h and s under TONE, (0, 0, 1): there c₁ is level over the middle of the lightness range for each
// hue, so a row keeps the base's colourfulness, and beyond it follows that hue's own gamut edge to black and white.
// Both reach little, so s goes above 1 for vivid colours; the colourfulness s · c₁ is lowered only where it would
// leave sRGB, to the gamut edge at the same hue and lightness.

import { alchFromLinear, alchToLinear, encode, fromSrgb, toLinear, toSrgb } from '../../vendor/mhsl/mhsl.js';
import type { Hsl, Rgb, Weights } from '../shared/messages';

export const BLEND: Weights = [0.5, 0, 0.5];
export const TONE: Weights = [0, 0, 1];
const EDGE: Weights = [0, 1, 0];
// s for a colour whose c₁ is 0 (black, white): none of it can be seen.
const MAX_S = 50;

export const MAX_STEPS = 256;
export const MAX_TONES = 50;

// mHSL { h, s, l } of a colour under weights, s not capped at 1.
function coordsOf(rgb: Rgb, weights: Weights): Hsl {
  const { h, s, l } = fromSrgb(rgb, weights, { clamp: false });
  return { h, s: Number.isFinite(s) ? Math.min(s, MAX_S) : MAX_S, l };
}

/** The colour at { h, s, l } under weights, s possibly above 1, lowered to the gamut edge where it would leave
 *  sRGB. Gamma-encoded sRGB. */
export function colorAt({ h, s, l }: Hsl, weights: Weights): Rgb {
  if (s <= 1) return toSrgb({ h, s, l }, weights);
  const edge = toLinear({ h, s: 1, l }, EDGE);
  const { l: ell, c: cMax, h: theta } = alchFromLinear(edge);
  const c1 = alchFromLinear(toLinear({ h, s: 1, l }, weights)).c;
  const c = s * c1;
  if (!(c < cMax)) return edge.map(encode) as Rgb;
  const rgb = alchToLinear({ l: ell, c, h: theta });
  return rgb.map((v) => encode(Math.min(1, Math.max(0, v)))) as Rgb;
}

/** A continuous gradient through two or more colours, as a function of t in [0, 1]. Lightness and saturation
 *  change linearly between stops, hue takes the shorter way round, or the longer one with longHue. */
export function paletteGradient(stops: Rgb[], { longHue = false } = {}) {
  if (stops.length < 2) throw new Error('A palette needs at least two colours.');
  const coords = stops.map((rgb) => coordsOf(rgb, BLEND));

  // Greys have no hue: borrow it from a neighbour so they don't swing to red.
  coords.forEach((c, i) => {
    if (c.s > 1e-6) return;
    const neighbour =
      coords.slice(i + 1).find((n) => n.s > 1e-6) ??
      coords
        .slice(0, i)
        .reverse()
        .find((n) => n.s > 1e-6);
    if (neighbour) c.h = neighbour.h;
  });

  const segments = stops.length - 1;
  return (position: number): Rgb => {
    const t = Math.min(Math.max(position, 0), 1) * segments;
    const k = Math.min(Math.floor(t), segments - 1);
    const f = t - k;
    const a = coords[k];
    const b = coords[k + 1];
    let dh = b.h - a.h;
    if (dh > 180) dh -= 360;
    if (dh < -180) dh += 360;
    if (longHue && dh !== 0) dh -= Math.sign(dh) * 360;
    const h = (((a.h + f * dh) % 360) + 360) % 360;
    return colorAt({ h, s: a.s + f * (b.s - a.s), l: a.l + f * (b.l - a.l) }, BLEND);
  };
}

/** Evenly spaced colours from the first stop to the last. The stops themselves come out exactly as given. */
export function interpolatePalette(stops: Rgb[], steps: number, options?: { longHue?: boolean }): Rgb[] {
  if (steps < stops.length) throw new Error('Use at least as many steps as colours.');
  const at = paletteGradient(stops, options);
  const colors = Array.from({ length: steps }, (_, i) => at(i / (steps - 1)));
  const segments = stops.length - 1;
  for (let k = 0; k <= segments; k++) {
    const i = (k / segments) * (steps - 1);
    if (Number.isInteger(i)) colors[i] = stops[k];
  }
  return colors;
}

/** Shades and tints of one colour: hue and saturation stay, lightness moves in even steps of 100 / (steps + 1),
 *  black and white left out. Shades darkest first, tints lightest last. */
export function toneScale(rgb: Rgb, steps: number): { shades: Rgb[]; tints: Rgb[] } {
  const { h, s, l } = coordsOf(rgb, TONE);
  const step = 100 / (steps + 1);
  const tone = (k: number) => colorAt({ h, s, l: l + k * step }, TONE);
  // Half a step of slack, so a base just off a level doesn't add a near-black or near-white swatch.
  const below = Math.max(0, Math.ceil(l / step - 0.5) - 1);
  const above = Math.max(0, Math.ceil((100 - l) / step - 0.5) - 1);
  return {
    shades: Array.from({ length: below }, (_, i) => tone(i - below)),
    tints: Array.from({ length: above }, (_, i) => tone(i + 1)),
  };
}

export type PaletteSettings = { stops: Rgb[]; steps: number; tones: number; longHue: boolean };
export type Row = { base: Rgb; shades: Rgb[]; tints: Rgb[] };

/** The blended colours, each with its tints and shades. Null while the palette can't be blended. */
export function blendPalette({ stops, steps, tones, longHue }: PaletteSettings): Row[] | null {
  if (stops.length < 2 || steps < stops.length) return null;
  return interpolatePalette(stops, steps, { longHue }).map((base) => ({ base, ...toneScale(base, tones) }));
}

// --- the matrix -------------------------------------------------------------------------------------------------

export type Cell = {
  rgb: Rgb;
  /** 1-based grid position. */
  column: number;
  row: number;
  /** The blended colour it belongs to, from 0, and its tone: negative for shades, 0 for the colour, positive for
   *  tints. */
  index: number;
  tone: number;
  /** As in the site's exports: 01/base, 01/dark-1, 01/light-2. */
  name: string;
};

/** One column per blended colour, tints above and shades below in even steps of lightness from it, so every
 *  column lines up on its colour. With more tones than colours the matrix is turned: the colours in a column and
 *  the tints to the right. */
export function matrixOf(rows: Row[]): { columns: number; rows: number; cells: Cell[] } {
  const above = Math.max(...rows.map((r) => r.tints.length));
  const below = Math.max(...rows.map((r) => r.shades.length));
  const toneCount = above + below + 1;
  const turned = toneCount > rows.length;
  const pad = String(rows.length).length > 2 ? 3 : 2;
  const cells = rows.flatMap(({ base, shades, tints }, i) => {
    const column = [...tints.slice().reverse(), base, ...shades.slice().reverse()];
    return column.map((rgb, k) => {
      const tone = tints.length - k;
      const position = above - tints.length + k + 1; // 1 is the lightest
      const label = tone < 0 ? `dark-${-tone}` : tone > 0 ? `light-${tone}` : 'base';
      return {
        rgb,
        column: turned ? toneCount + 1 - position : i + 1,
        row: turned ? i + 1 : position,
        index: i,
        tone,
        name: `${String(i + 1).padStart(pad, '0')}/${label}`,
      };
    });
  });
  return { columns: turned ? toneCount : rows.length, rows: turned ? rows.length : toneCount, cells };
}
