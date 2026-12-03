// Where colours lie in the fields and sliders. u runs left to right and v bottom to top, both 0–1. The shader in
// render.ts does the same mapping per pixel.

import type { Hsl } from '../shared/messages';

/** hl: hue–lightness field, sl: saturation–lightness field, hs: hue–saturation disc, h/s/l: sliders. */
export type Kind = 'hl' | 'sl' | 'hs' | 'h' | 's' | 'l';

export const isSlider = (kind: Kind) => kind === 'h' || kind === 's' || kind === 'l';

const clamp01 = (x: number) => Math.min(1, Math.max(0, x));
const wrap360 = (h: number) => ((h % 360) + 360) % 360;

/** The coordinates at a point, the others taken from base. */
export function hslAt(kind: Kind, u: number, v: number, base: Hsl): Hsl {
  u = clamp01(u);
  v = clamp01(v);
  switch (kind) {
    case 'hl':
      return { h: u * 360, s: base.s, l: v * 100 };
    case 'sl':
      return { h: base.h, s: u, l: v * 100 };
    case 'hs': {
      const x = u * 2 - 1;
      const y = v * 2 - 1;
      const r = Math.hypot(x, y);
      return { h: r > 1e-9 ? wrap360((Math.atan2(y, x) * 180) / Math.PI) : base.h, s: Math.min(1, r), l: base.l };
    }
    case 'h':
      return { ...base, h: u * 360 };
    case 's':
      return { ...base, s: u };
    case 'l':
      return { ...base, l: u * 100 };
  }
}

/** The point [u, v] of a colour. */
export function pointOf(kind: Kind, { h, s, l }: Hsl): [u: number, v: number] {
  switch (kind) {
    case 'hl':
      return [h / 360, l / 100];
    case 'sl':
      return [s, l / 100];
    case 'hs': {
      const a = (h * Math.PI) / 180;
      return [(1 + s * Math.cos(a)) / 2, (1 + s * Math.sin(a)) / 2];
    }
    case 'h':
      return [h / 360, 0.5];
    case 's':
      return [s, 0.5];
    case 'l':
      return [l / 100, 0.5];
  }
}

/** Which coordinates a field or slider shows across, and so which changes make it redraw. */
export function dependsOn(kind: Kind): (keyof Hsl)[] {
  switch (kind) {
    case 'hl':
      return ['s'];
    case 'sl':
      return ['h'];
    case 'hs':
      return ['l'];
    case 'h':
      return ['s', 'l'];
    case 's':
      return ['h', 'l'];
    case 'l':
      return ['h', 's'];
  }
}
