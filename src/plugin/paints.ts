// Reading and writing the colour of layers. The picker works on one paint per layer: the topmost visible paint of
// the fills or strokes, if it is solid. A layer without visible paints gets a new solid paint on top. A layer whose
// topmost visible paint is a gradient, image or video is left alone, so the picker never paints over it.

import type { Coords, SelectionInfo, Target } from '../shared/messages';
import { fromDocument } from './profile';

type Stored = Coords & { c: [number, number, number] };

export type WriteResult = 'written' | 'blocked' | 'unsupported' | 'failed';

const DATA_KEY: Record<Target, string> = { fill: 'mhsl.fill', stroke: 'mhsl.stroke' };

/** Index of the paint the picker works on, -1 if there is no visible paint, null if the top one isn't solid. */
function activeIndex(paints: readonly Paint[]): number | null {
  for (let i = paints.length - 1; i >= 0; i--) {
    if (paints[i].visible === false) continue;
    return paints[i].type === 'SOLID' ? i : null;
  }
  return -1;
}

/** The paints of a layer, or null if it takes none of this kind. For text with several fills, the first run's. */
function paintsOf(node: SceneNode, target: Target): readonly Paint[] | null {
  if (target === 'stroke') return 'strokes' in node ? node.strokes : null;
  if (!('fills' in node)) return null;
  if (node.fills !== figma.mixed) return node.fills;
  if (node.type === 'TEXT') return node.getStyledTextSegments(['fills'])[0]?.fills ?? [];
  return null;
}

/** The solid paint the picker works on, null if there is none. */
export function activePaint(node: SceneNode, target: Target): SolidPaint | null {
  const paints = paintsOf(node, target);
  if (!paints) return null;
  const i = activeIndex(paints);
  return i === null || i < 0 ? null : (paints[i] as SolidPaint);
}

/** The paints with the picker's colour put in. A paint bound to a variable is detached, as in Figma's own picker. */
function withColour(paints: readonly Paint[], color: RGB, opacity: number): Paint[] | null {
  const i = activeIndex(paints);
  if (i === null) return null;
  if (i < 0) return [...paints, { type: 'SOLID', color, opacity }];
  const old = paints[i] as SolidPaint;
  const next = paints.slice();
  next[i] = old.blendMode ? { type: 'SOLID', color, opacity, blendMode: old.blendMode } : { type: 'SOLID', color, opacity };
  return next;
}

/** A key for comparing colours, rounded so that values read back from the document still match. */
export const colourKey = (target: Target, color: RGB, opacity: number) =>
  [target, color.r, color.g, color.b, opacity].map((x) => (typeof x === 'number' ? x.toFixed(4) : x)).join(' ');

/** The coordinates stored on the layer, if its colour is still the one they were stored with. */
function storedCoords(node: SceneNode, target: Target, color: RGB): Coords | null {
  const raw = node.getPluginData(DATA_KEY[target]);
  if (!raw) return null;
  try {
    const d = JSON.parse(raw) as Stored;
    const same = Math.abs(d.c[0] - color.r) < 1e-4 && Math.abs(d.c[1] - color.g) < 1e-4 && Math.abs(d.c[2] - color.b) < 1e-4;
    return same ? { h: d.h, s: d.s, l: d.l, w: d.w, ...(d.g ? { g: d.g } : {}) } : null;
  } catch (_e) {
    return null;
  }
}

export function storeCoords(node: SceneNode, target: Target, coords: Coords, color: RGB) {
  const data: Stored = { ...coords, c: [color.r, color.g, color.b] };
  node.setPluginData(DATA_KEY[target], JSON.stringify(data));
}

export function readSelection(target: Target): SelectionInfo {
  const selection = figma.currentPage.selection;
  let eligible = 0;
  let blocked = 0;
  let name: string | null = null;
  let first: string | null = null;
  let mixed = false;
  let colour: SelectionInfo['colour'] = null;
  for (const node of selection) {
    const paints = paintsOf(node, target);
    if (!paints) continue;
    eligible++;
    name = node.name;
    const i = activeIndex(paints);
    if (i === null) {
      blocked++;
      continue;
    }
    const paint = i < 0 ? null : (paints[i] as SolidPaint);
    const key = paint ? colourKey(target, paint.color, paint.opacity ?? 1) : 'none';
    if (first === null) first = key;
    else if (key !== first) mixed = true;
    if (paint && !colour) {
      colour = { rgb: fromDocument(paint.color), opacity: paint.opacity ?? 1, coords: storedCoords(node, target, paint.color) };
    }
  }
  return { target, count: selection.length, eligible, name: eligible === 1 ? name : null, colour, mixed, blocked };
}

const loadedFonts = new Set<string>();

async function loadFonts(node: TextNode) {
  const fonts = node.getRangeAllFontNames(0, node.characters.length);
  await Promise.all(
    fonts.map(async (font) => {
      const key = `${font.family}\u0000${font.style}`;
      if (loadedFonts.has(key)) return;
      await figma.loadFontAsync(font);
      loadedFonts.add(key);
    }),
  );
}

// Text whose runs have different fills: each run keeps its own paints, with the colour put in. Needs its fonts.
async function writeTextRuns(node: TextNode, color: RGB, opacity: number): Promise<WriteResult> {
  try {
    await loadFonts(node);
  } catch (_e) {
    return 'failed';
  }
  let written = false;
  for (const run of node.getStyledTextSegments(['fills'])) {
    const next = withColour(run.fills, color, opacity);
    if (!next) continue;
    node.setRangeFills(run.start, run.end, next);
    written = true;
  }
  return written ? 'written' : 'blocked';
}

export async function writeColour(node: SceneNode, target: Target, color: RGB, opacity: number): Promise<WriteResult> {
  if (target === 'stroke') {
    if (!('strokes' in node)) return 'unsupported';
    const next = withColour(node.strokes, color, opacity);
    if (!next) return 'blocked';
    node.strokes = next;
    return 'written';
  }
  if (!('fills' in node)) return 'unsupported';
  if (node.fills === figma.mixed) return node.type === 'TEXT' ? writeTextRuns(node, color, opacity) : 'unsupported';
  const next = withColour(node.fills, color, opacity);
  if (!next) return 'blocked';
  node.fills = next;
  return 'written';
}
