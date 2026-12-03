// The palette on Figma's side: kept in the document, so it travels with the file, and exported as colour
// variables, paint styles or a frame of swatches. Exporting again updates what an earlier export made, by name.

import type { Palette, PaletteExport, PaletteSwatch } from '../shared/messages';
import { toDocument } from './profile';

const DATA_KEY = 'mhsl.palette';
export const PALETTE_NAME = 'mHSL palette';

export function loadPalette(): Palette | null {
  const raw = figma.root.getPluginData(DATA_KEY);
  if (!raw) return null;
  try {
    return JSON.parse(raw) as Palette;
  } catch (_e) {
    return null;
  }
}

export function savePalette(palette: Palette) {
  figma.root.setPluginData(DATA_KEY, JSON.stringify(palette));
}

const solid = (s: PaletteSwatch): SolidPaint => ({ type: 'SOLID', color: toDocument(s.srgb) });

async function exportVariables(swatches: PaletteSwatch[]) {
  const collections = await figma.variables.getLocalVariableCollectionsAsync();
  const collection =
    collections.find((c) => c.name === PALETTE_NAME && !c.remote) ?? figma.variables.createVariableCollection(PALETTE_NAME);
  const existing = new Map(
    (await figma.variables.getLocalVariablesAsync('COLOR'))
      .filter((v) => v.variableCollectionId === collection.id)
      .map((v) => [v.name, v]),
  );
  let created = 0;
  for (const s of swatches) {
    let variable = existing.get(s.name);
    if (!variable) {
      variable = figma.variables.createVariable(s.name, collection, 'COLOR');
      created++;
    }
    const c = toDocument(s.srgb);
    for (const mode of collection.modes) variable.setValueForMode(mode.modeId, { r: c.r, g: c.g, b: c.b, a: 1 });
    variable.description = s.hex;
  }
  const names = new Set(swatches.map((s) => s.name));
  const stale = [...existing.keys()].filter((name) => !names.has(name)).length;
  return { created, updated: swatches.length - created, stale, what: 'colour variable', where: `in ${PALETTE_NAME}` };
}

async function exportStyles(swatches: PaletteSwatch[]) {
  const prefix = `${PALETTE_NAME}/`;
  const existing = new Map(
    (await figma.getLocalPaintStylesAsync()).filter((s) => s.name.startsWith(prefix)).map((s) => [s.name, s]),
  );
  let created = 0;
  for (const s of swatches) {
    const name = prefix + s.name;
    let style = existing.get(name);
    if (!style) {
      style = figma.createPaintStyle();
      style.name = name;
      created++;
    }
    style.paints = [solid(s)];
    style.description = s.hex;
  }
  const names = new Set(swatches.map((s) => prefix + s.name));
  const stale = [...existing.keys()].filter((name) => !names.has(name)).length;
  return { created, updated: swatches.length - created, stale, what: 'colour style', where: `under ${PALETTE_NAME}` };
}

const CELL = 48;
const GAP = 4;
const PAD = 24;

// The matrix as a frame of named swatches, each bound to the palette's variable of the same name if there is one,
// with its hex code if Inter can be loaded.
async function exportCanvas(swatches: PaletteSwatch[], columns: number, rows: number) {
  const font: FontName = { family: 'Inter', style: 'Regular' };
  const labels = await figma.loadFontAsync(font).then(
    () => true,
    () => false,
  );
  const collection = (await figma.variables.getLocalVariableCollectionsAsync()).find((c) => c.name === PALETTE_NAME && !c.remote);
  const variables = new Map(
    collection
      ? (await figma.variables.getLocalVariablesAsync('COLOR')).filter((v) => v.variableCollectionId === collection.id).map((v) => [v.name, v])
      : [],
  );

  const frame = figma.createFrame();
  frame.name = PALETTE_NAME;
  frame.resize(PAD * 2 + columns * CELL + (columns - 1) * GAP, PAD * 2 + rows * CELL + (rows - 1) * GAP);
  frame.fills = [{ type: 'SOLID', color: { r: 1, g: 1, b: 1 } }];
  frame.cornerRadius = 8;

  for (const s of swatches) {
    const x = PAD + (s.column - 1) * (CELL + GAP);
    const y = PAD + (s.row - 1) * (CELL + GAP);
    const rect = figma.createRectangle();
    rect.name = s.name;
    rect.resize(CELL, CELL);
    rect.x = x;
    rect.y = y;
    rect.cornerRadius = 4;
    const variable = variables.get(s.name);
    rect.fills = [variable ? figma.variables.setBoundVariableForPaint(solid(s), 'color', variable) : solid(s)];
    frame.appendChild(rect);
    if (!labels) continue;
    const text = figma.createText();
    text.fontName = font;
    text.fontSize = 8;
    text.characters = s.hex.slice(1).toUpperCase();
    text.fills = [{ type: 'SOLID', color: s.dark ? { r: 1, g: 1, b: 1 } : { r: 0, g: 0, b: 0 }, opacity: 0.8 }];
    text.x = x + 4;
    text.y = y + CELL - 14;
    text.name = s.hex;
    frame.appendChild(text);
  }

  const center = figma.viewport.center;
  frame.x = Math.round(center.x - frame.width / 2);
  frame.y = Math.round(center.y - frame.height / 2);
  figma.currentPage.appendChild(frame);
  figma.currentPage.selection = [frame];
  figma.viewport.scrollAndZoomIntoView([frame]);
  const bound = swatches.filter((s) => variables.has(s.name)).length;
  const note = bound === swatches.length ? ', bound to the palette’s variables' : bound > 0 ? `, ${bound} bound to the palette’s variables` : '';
  figma.notify(`Added ${swatches.length} swatches to the canvas${note}.`);
}

export async function exportPalette(kind: PaletteExport, swatches: PaletteSwatch[], columns: number, rows: number) {
  if (kind === 'canvas') {
    await exportCanvas(swatches, columns, rows);
  } else {
    const r = kind === 'variables' ? await exportVariables(swatches) : await exportStyles(swatches);
    const parts = [r.created && `created ${r.created}`, r.updated && `updated ${r.updated}`].filter(Boolean).join(' and ');
    const what = swatches.length === 1 ? r.what : `${r.what}s`;
    const stale =
      r.stale === 1
        ? ` One other ${r.what} is no longer in the palette and was left as it is.`
        : r.stale > 1
          ? ` ${r.stale} others are no longer in the palette and were left as they are.`
          : '';
    figma.notify(`${parts[0].toUpperCase()}${parts.slice(1)} ${what} ${r.where}.${stale}`);
  }
  figma.commitUndo();
}
