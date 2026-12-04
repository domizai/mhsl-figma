// Figma's main thread: talks to the document. The UI does all mHSL maths and sends plain sRGB.

import type { Coords, Rgb, Settings, Target, ToPlugin, ToUi, View } from '../shared/messages';
import { activePaint, colourKey, readSelection, storeCoords, writeColour } from './paints';
import { exportPalette, loadPalette, savePalette } from './palette';
import { gamutName, toDocument } from './profile';

const SETTINGS_KEY = 'settings';
// The only pages the plugin opens: the About panel's links.
const LINKS = new Set(['https://domizai.ch/', 'https://mhsl.space/', 'https://github.com/domizai/mpcs']);
const COLLECTION = 'mHSL';

// The menu command picks the tab the window opens on. The UI sets the size from then on.
const view: View = figma.command === 'palette' ? 'palette' : 'picker';
figma.showUI(__html__, { width: view === 'palette' ? 480 : 256, height: 560, themeColors: true });

const post = (msg: ToUi) => figma.ui.postMessage(msg);

let target: Target = 'fill';

const sendSelection = () => post({ type: 'selection', selection: readSelection(target), gamut: gamutName() });

figma.on('selectionchange', sendSelection);

// --- colour changes made outside the plugin ---------------------------------------------------------------------

// The colour each layer was last given by the plugin, so its own changes don't come back to the UI as news.
const lastWritten = new Map<string, string>();
let page = figma.currentPage;
let pendingRead = 0;

function onNodeChange(event: NodeChangeEvent) {
  const selected = new Set(figma.currentPage.selection.map((n) => n.id));
  const external = event.nodeChanges.some((change) => {
    if (change.type !== 'PROPERTY_CHANGE' || change.node.removed || !selected.has(change.node.id)) return false;
    if (!change.properties.includes(target === 'fill' ? 'fills' : 'strokes')) return false;
    const node = change.node as SceneNode;
    const paint = activePaint(node, target);
    const key = paint ? colourKey(target, paint.color, paint.opacity ?? 1) : 'none';
    return key !== lastWritten.get(node.id);
  });
  if (!external) return;
  if (pendingRead) clearTimeout(pendingRead);
  pendingRead = setTimeout(sendSelection, 50);
}

page.on('nodechange', onNodeChange);
figma.on('currentpagechange', () => {
  page.off('nodechange', onNodeChange);
  page = figma.currentPage;
  page.on('nodechange', onNodeChange);
  sendSelection();
});

// --- applying colours -------------------------------------------------------------------------------------------

type Apply = Extract<ToPlugin, { type: 'apply' }>;

// Drags send a colour every frame. Writing can wait for fonts, so only the latest colour is kept while a write
// runs, and a commit is never lost.
let queued: Apply | null = null;
let applying = false;

async function apply(msg: Apply) {
  queued = queued ? { ...msg, commit: msg.commit || queued.commit } : msg;
  if (applying) return;
  applying = true;
  try {
    while (queued) {
      const next = queued;
      queued = null;
      await applyNow(next);
    }
  } finally {
    applying = false;
  }
}

async function applyNow({ target, rgb, opacity, coords, commit }: Apply) {
  const color = toDocument(rgb);
  let failed = 0;
  for (const node of figma.currentPage.selection) {
    const result = await writeColour(node, target, color, opacity);
    if (result === 'failed') failed++;
    if (result !== 'written') continue;
    const written = activePaint(node, target);
    lastWritten.set(node.id, written ? colourKey(target, written.color, written.opacity ?? 1) : 'none');
    if (commit) storeCoords(node, target, coords, color);
  }
  if (!commit) return;
  figma.commitUndo();
  if (failed > 0) {
    const layers = failed === 1 ? 'a text layer' : `${failed} text layers`;
    figma.notify(`Couldn't change ${layers}: a font is missing.`, { error: true });
  }
}

// --- styles and variables ---------------------------------------------------------------------------------------

const hexOf = (rgb: Rgb) =>
  '#' + rgb.map((x) => Math.round(Math.min(1, Math.max(0, x)) * 255).toString(16).padStart(2, '0')).join('');

function describe(coords: Coords, rgb: Rgb, opacity: number) {
  const r = (x: number, d: number) => String(Number(x.toFixed(d)));
  const alpha = opacity < 1 ? ` at ${Math.round(opacity * 100)} % opacity` : '';
  const p3 = coords.g === 'display-p3' ? ' in Display P3' : '';
  return (
    `mHSL h ${r(coords.h, 1)}, s ${r(coords.s, 3)}, l ${r(coords.l, 1)} ` +
    `with weights H ${r(coords.w[0], 2)}, C ${r(coords.w[1], 2)}, L ${r(coords.w[2], 2)}. ${hexOf(rgb)}${p3}${alpha}.`
  );
}

function createStyle({ name, rgb, opacity, coords }: Extract<ToPlugin, { type: 'create-style' }>) {
  const style = figma.createPaintStyle();
  style.name = name;
  style.paints = [{ type: 'SOLID', color: toDocument(rgb), opacity }];
  style.description = describe(coords, rgb, opacity);
  style.setPluginData('mhsl', JSON.stringify(coords));
  figma.commitUndo();
  figma.notify(`Created colour style ‘${style.name}’`);
}

// Variable names can't contain some characters, and must be unique in their collection.
function variableName(name: string, taken: Set<string>) {
  const clean =
    name
      .replace(/[.{}$]/g, ' ')
      .split('/')
      .map((part) => part.trim())
      .filter(Boolean)
      .join('/') || 'Colour';
  let unique = clean;
  for (let i = 2; taken.has(unique); i++) unique = `${clean} ${i}`;
  return unique;
}

async function createVariable({ name, rgb, opacity, coords }: Extract<ToPlugin, { type: 'create-variable' }>) {
  const collections = await figma.variables.getLocalVariableCollectionsAsync();
  const collection =
    collections.find((c) => c.name === COLLECTION && !c.remote) ?? figma.variables.createVariableCollection(COLLECTION);
  const existing = await figma.variables.getLocalVariablesAsync('COLOR');
  const taken = new Set(existing.filter((v) => v.variableCollectionId === collection.id).map((v) => v.name));
  const variable = figma.variables.createVariable(variableName(name, taken), collection, 'COLOR');
  const c = toDocument(rgb);
  for (const mode of collection.modes) variable.setValueForMode(mode.modeId, { r: c.r, g: c.g, b: c.b, a: opacity });
  variable.description = describe(coords, rgb, opacity);
  variable.setPluginData('mhsl', JSON.stringify(coords));
  figma.commitUndo();
  figma.notify(`Created colour variable ‘${variable.name}’ in ${COLLECTION}`);
}

// --- messages ---------------------------------------------------------------------------------------------------

async function handle(msg: ToPlugin) {
  switch (msg.type) {
    case 'ready': {
      const settings = ((await figma.clientStorage.getAsync(SETTINGS_KEY)) ?? null) as Partial<Settings> | null;
      if (settings?.target === 'fill' || settings?.target === 'stroke') target = settings.target;
      post({ type: 'init', settings, selection: readSelection(target), palette: loadPalette(), view, gamut: gamutName() });
      break;
    }
    case 'resize':
      // As high as the content; 40 is the collapsed row.
      figma.ui.resize(Math.ceil(msg.width), Math.max(40, Math.ceil(msg.height)));
      break;
    case 'target':
      target = msg.target;
      sendSelection();
      break;
    case 'settings':
      await figma.clientStorage.setAsync(SETTINGS_KEY, msg.settings);
      break;
    case 'apply':
      await apply(msg);
      break;
    case 'create-style':
      createStyle(msg);
      break;
    case 'create-variable':
      await createVariable(msg);
      break;
    case 'notify':
      figma.notify(msg.message, { error: msg.error });
      break;
    case 'palette':
      savePalette(msg.palette);
      break;
    case 'open':
      if (LINKS.has(msg.url)) figma.openExternal(msg.url);
      break;
    case 'palette-export':
      await exportPalette(msg.kind, msg.swatches, msg.columns, msg.rows);
      break;
  }
}

figma.ui.onmessage = (msg: ToPlugin) => {
  handle(msg).catch((e: unknown) => {
    figma.notify(e instanceof Error ? e.message : String(e), { error: true });
  });
};
