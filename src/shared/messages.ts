// Messages between Figma's main thread (src/plugin) and the UI (src/ui), and the types both share.
// All colours in messages are gamma-encoded sRGB, 0–1. The main thread converts to and from the document's colour
// profile, so the UI never has to know about Display P3 documents.

export type Rgb = [r: number, g: number, b: number];
/** Weights [hue, chroma, lightness], normalised to sum 1. */
export type Weights = [h: number, c: number, l: number];
/** mHSL coordinates: h 0–360, s 0–1, l 0–100. */
export type Hsl = { h: number; s: number; l: number };

/** Which paint of a layer the picker works on. */
export type Target = 'fill' | 'stroke';
/** The 2D fields shown: hue–lightness, or saturation–lightness next to the hue–saturation disc. */
export type FieldMode = 'hl' | 'sl-hs';

/** The mHSL coordinates and weights a colour was picked with, stored on the layer so it can be restored exactly. */
export type Coords = Hsl & { w: Weights };

export type Settings = {
  hsl: Hsl;
  weights: Weights;
  opacity: number;
  mode: FieldMode;
  target: Target;
  /** The width of the window on the Palette tab, which you can drag. */
  paletteWidth: number;
};

/** A colour of the palette: its exact sRGB, and the coordinates it was picked with, if it was. */
export type PaletteStop = { srgb: Rgb; coords: Coords | null };
/** The palette, stored in the document: its colours, the blended steps between them, and the tints and shades of
 *  each step. */
export type Palette = { stops: PaletteStop[]; steps: number; tones: number; longHue: boolean };
/** One swatch of the palette's matrix, for exporting. column and row are 1-based. */
export type PaletteSwatch = { name: string; srgb: Rgb; hex: string; dark: boolean; column: number; row: number };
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
  colour: { srgb: Rgb; opacity: number; coords: Coords | null } | null;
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
  | { type: 'apply'; target: Target; srgb: Rgb; opacity: number; coords: Coords; commit: boolean }
  | { type: 'create-style'; name: string; srgb: Rgb; opacity: number; coords: Coords }
  | { type: 'create-variable'; name: string; srgb: Rgb; opacity: number; coords: Coords }
  | { type: 'notify'; message: string; error?: boolean }
  | { type: 'palette'; palette: Palette }
  /** Opens one of the About panel's links in the browser. */
  | { type: 'open'; url: string }
  | { type: 'palette-export'; kind: PaletteExport; swatches: PaletteSwatch[]; columns: number; rows: number };

export type ToUi =
  | { type: 'init'; settings: Partial<Settings> | null; selection: SelectionInfo; palette: Palette | null; view: View }
  | { type: 'selection'; selection: SelectionInfo };
