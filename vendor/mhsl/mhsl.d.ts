// Type definitions for mhsl.js 0.1.0

/** mHSL coordinates: h hue in degrees (0–360, Munsell-spaced), s saturation (0–1), l lightness (0–100). */
export type Hsl = { h: number; s: number; l: number };

/** Weights [hue, chroma, lightness], each 0–1; only their ratios matter. Default [0, 1, 0]. */
export type Weights = [h: number, c: number, l: number];

/** aLCh26 coordinates: l lightness (CAM16 J, 0–100), c colourfulness (CAM16 M), h OKLab hue in degrees. */
export type Alch = { l: number; c: number; h: number };

/** sRGB or linear light, 0–1. */
export type Rgb = [r: number, g: number, b: number];
export type Channels = { r: number; g: number; b: number };

/** An RGB gamut for mHSL: mhsl.srgb (the default) or a gamut module such as mhsl-p3.js. s = 1 lies on its edge. */
export interface Gamut {
  /** The CSS colour space, e.g. 'srgb', 'display-p3'. */
  readonly name: string;
  /** Linear RGB to CIE XYZ (white Y = 1). */
  readonly rgbToXyz: readonly (readonly number[])[];
  readonly thetaCount: number;
  readonly thetaStep: number;
  readonly ell: readonly number[];
  readonly logMin: number;
  readonly logMax: number;
  readonly split: readonly number[];
  readonly residuals: string;
}

/** sRGB, the default gamut. */
export const srgb: Gamut;

/** Options: the gamut s refers to (sRGB if left out), e.g. { gamut: p3 }. */
export type Options = { gamut?: Gamut };

export interface Color {
  /** mHSL coordinates under the colour's weights. */
  readonly value: Hsl;
  /** The weights the coordinates refer to, as given. */
  readonly weights: Weights;
  /** The gamut whose edge s refers to. */
  readonly gamut: Gamut;
  /** Gamma-encoded RGB in the colour's gamut, 0–1, unrounded. For sRGB the same as srgb. */
  readonly channels: Channels;
  /** CSS in the colour's gamut: '#rrggbb' for sRGB, 'color(display-p3 r g b)' for Display P3. */
  readonly css: string;
  /** False if the colour lies outside sRGB; srgb, rgb, hex and linear then give it brought into sRGB at the same
   *  hue and lightness. */
  readonly inSrgb: boolean;
  /** 8-bit sRGB, 0–255. */
  readonly rgb: Channels;
  /** Gamma-encoded sRGB, 0–1, unrounded. */
  readonly srgb: Channels;
  /** Linear-light sRGB, 0–1. */
  readonly linear: Channels;
  /** '#rrggbb' (sRGB). */
  readonly hex: string;
  /** aLCh26 coordinates. */
  readonly alch: Alch;
  /** False if the input lay beyond what the weights reach in the gamut; the colour was then moved to s = 1 at the
   *  same h and l. */
  readonly reachable: boolean;
  /** A new colour with some coordinates (or the weights, or the gamut) changed, e.g. color.with({ l: 30 }). New
   *  weights or a new gamut keep the coordinates, so the colour changes; reweight() and regamut() keep the colour. */
  with(changes: Partial<Hsl> & { weights?: Weights; gamut?: Gamut }): Color;
  /** The same colour under other weights; moved to s = 1 if they can't reach it. */
  reweight(weights: Weights): Color;
  /** The same colour in another gamut; moved to s = 1 if it lies outside it or beyond the weights' reach. */
  regamut(gamut: Gamut): Color;
  /** The CSS (css). */
  toString(): string;
}

export type ColorInput = Hsl | Channels | number[] | string | Color;

/** RGB, hex, rgb() and hsl() are read as sRGB and expressed in the gamut. Given a colour, the same colour under
 *  new weights or in a new gamut. */
declare function mhsl(input: ColorInput, weights?: Weights, options?: Options): Color;
declare namespace mhsl {
  /** sRGB, the default gamut. */
  const srgb: Gamut;
  /** Gamma-encoded sRGB, 0–1, kept exactly if the weights reach it. */
  function fromSrgb(srgb: Rgb | Channels, weights?: Weights, options?: Options): Color;
  /** 8-bit sRGB, 0–255. */
  function fromRgb(rgb: Rgb | Channels, weights?: Weights, options?: Options): Color;
  /** '#rrggbb' or '#rgb', the # optional. */
  function fromHex(hex: string, weights?: Weights, options?: Options): Color;
  /** CSS rgb() with 0–255 channels, hsl() as classic HSL, color(srgb …) or color(<the gamut's name> …). */
  function fromCss(css: string, weights?: Weights, options?: Options): Color;
  /** Linear-light sRGB, 0–1. */
  function fromLinear(linear: Rgb | Channels, weights?: Weights, options?: Options): Color;
  /** Gamma-encoded RGB of the gamut itself, 0–1, kept exactly if the weights reach it. */
  function fromChannels(channels: Rgb | Channels, weights?: Weights, options?: Options): Color;
}
export default mhsl;

/** mHSL to gamma-encoded sRGB. A colour outside sRGB (in a wider gamut) is brought in at the same hue and lightness. */
export function toSrgb(coords: Hsl, weights?: Weights, options?: Options): Rgb;
/** Gamma-encoded sRGB to mHSL, s relative to the gamut. Greys come back with h 0 and s 0. */
export function fromSrgb(srgb: Rgb, weights?: Weights, options?: Options & { clamp?: boolean }): Hsl;
/** mHSL to linear-light sRGB, as toSrgb(). */
export function toLinear(coords: Hsl, weights?: Weights, options?: Options): Rgb;
/** Linear-light sRGB to mHSL, s relative to the gamut. */
export function fromLinear(linear: Rgb, weights?: Weights, options?: Options & { clamp?: boolean }): Hsl;
/** mHSL to gamma-encoded RGB of the gamut. */
export function toChannels(coords: Hsl, weights?: Weights, options?: Options): Rgb;
/** Gamma-encoded RGB of the gamut to mHSL. */
export function fromChannels(channels: Rgb, weights?: Weights, options?: Options & { clamp?: boolean }): Hsl;

/** CIE XYZ (white Y = 1, D65) to aLCh26. */
export function alchFromXyz(xyz: Rgb): Alch;
/** aLCh26 to CIE XYZ; NaN where no real colour has these coordinates. */
export function alchToXyz(alch: Alch): Rgb;
/** Linear-light sRGB to aLCh26. */
export function alchFromLinear(linear: Rgb): Alch;
/** aLCh26 to linear-light sRGB, unclipped. */
export function alchToLinear(alch: Alch): Rgb;

/** Normalised weights. Throws if a weight is outside 0–1. */
export function normaliseWeights(weights?: Weights): Weights;
/** One sRGB channel, gamma-encoded to linear light. */
export function decode(c: number): number;
/** One channel, linear light to gamma-encoded. Clamps to 0–1. */
export function encode(c: number): number;
/** '#rrggbb' from gamma-encoded sRGB. */
export function toHex(srgb: Rgb): string;
/** 8-bit channels, 0–255 integers. */
export function to8bit(srgb: Rgb): Rgb;
/** Reads #rgb, #rrggbb, rgb(r, g, b) and CSS hsl() as classic HSL. Returns null if it can't. */
export function parseSrgb(text: string): Rgb | null;
