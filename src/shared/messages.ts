// Messages between Figma's main thread (src/plugin) and the UI (src/ui), and the types both share.
// All colours in messages are the document's own values: gamma-encoded RGB, 0–1, in the document's colour profile,
// as Figma stores them. The UI works in the document's gamut, sRGB or Display P3, which the main thread reports.

export type Rgb = [r: number, g: number, b: number];
/** The gamut the picker works in: the document's colour profile. Legacy (unmanaged) documents count as sRGB. */
export type GamutName = 'srgb' | 'display-p3';
/** Weights [hue, chroma, lightness], normalised to sum 1. */
export type Weights = [h: number, c: number, l: number];
/** mHSL coordinates: h 0–360, s 0–1, l 0–100. */
export type Hsl = { h: number; s: number; l: number };

/** Which paint of a layer the picker works on. */
export type Target = 'fill' | 'stroke';
/** The 2D fields shown: hue–lightness, or saturation–lightness next to the hue–saturation disc. */
export type FieldMode = 'hl' | 'sl-hs';

/** The mHSL coordinates and weights a colour was picked with, stored on the layer so it can be restored exactly,
 *  and the gamut s refers to (sRGB if missing, as stored before P3 was supported). */
export type Coords = Hsl & { w: Weights; g?: GamutName };

export type Settings = {
  hsl: Hsl;
  weights: Weights;
  opacity: number;
  mode: FieldMode;
  target: Target;
  /** The width of the window on the Palette tab, which you can drag. */
  paletteWidth: number;
  /** The window is collapsed to one row. */
  collapsed: boolean;
};

/** A colour of the palette: its exact values in the palette's gamut, and the coordinates it was picked with, if it
 *  was. Palettes stored before P3 was supported have srgb instead of rgb. */
export type PaletteStop = { rgb: Rgb; coords: Coords | null; srgb?: Rgb };
/** The palette, stored in the document: its colours, the blended steps between them, and the tints and shades of
 *  each step, all in the gamut it was made in (sRGB if missing). */
export type Palette = { stops: PaletteStop[]; steps: number; tones: number; longHue: boolean; gamut?: GamutName };
/** One swatch of the palette's matrix, for exporting, in the document's values. column and row are 1-based. */
export type PaletteSwatch = { name: string; rgb: Rgb; hex: string; dark: boolean; column: number; row: number };
export type PaletteExport = 'variables' | 'styles' | 'canvas';

/** The window's two tabs; the plugin's menu commands open one or the other. */
export type View = 'picker' | 'palette';

export type SelectionInfo = {
  target: Target;
  /** Selected layers. */
  count: number;
  /** Selected layers that can take this kind of paint. */
  eligible: number;
  /** The layer's name if exactly one layer is eligible. */
  name: string | null;
  /** The colour of the first eligible layer whose top paint is solid. */
  colour: { rgb: Rgb; opacity: number; coords: Coords | null } | null;
  /** The eligible layers don't all have the same colour. */
  mixed: boolean;
  /** Eligible layers whose top paint is a gradient, image or video, which the picker leaves alone. */
  blocked: number;
};

export type ToPlugin =
  | { type: 'ready' }
  | { type: 'resize'; width: number; height: number }
  | { type: 'target'; target: Target }
  | { type: 'settings'; settings: Settings }
  /** commit: the end of a drag or an edit; makes an undo step and stores the coordinates on the layers. */
  | { type: 'apply'; target: Target; rgb: Rgb; opacity: number; coords: Coords; commit: boolean }
  | { type: 'create-style'; name: string; rgb: Rgb; opacity: number; coords: Coords }
  | { type: 'create-variable'; name: string; rgb: Rgb; opacity: number; coords: Coords }
  | { type: 'notify'; message: string; error?: boolean }
  | { type: 'palette'; palette: Palette }
  /** Opens one of the About panel's links in the browser. */
  | { type: 'open'; url: string }
  | { type: 'palette-export'; kind: PaletteExport; swatches: PaletteSwatch[]; columns: number; rows: number };

export type ToUi =
  | { type: 'init'; settings: Partial<Settings> | null; selection: SelectionInfo; palette: Palette | null; view: View; gamut: GamutName }
  | { type: 'selection'; selection: SelectionInfo; gamut: GamutName };
