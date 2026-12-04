// The plugin's main thread (src/plugin) against a mock of Figma's API: selection, paints, undo, plugin data,
// Display P3, styles, variables, the palette and its exports, outside changes, links. Bundled with esbuild and run
// in a fresh context per test, as Figma runs it.

import { test } from 'node:test';
import assert from 'node:assert/strict';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const { outputFiles } = await esbuild.build({
  entryPoints: [fileURLToPath(new URL('../src/plugin/code.ts', import.meta.url))],
  bundle: true,
  format: 'iife',
  target: 'es2017',
  write: false,
});
const code = outputFiles[0].text;

// Objects from the vm context have other prototypes; compare them as JSON.
const eq = (a, b, m) => assert.equal(JSON.stringify(a), JSON.stringify(b), m);
const close = (a, b, eps = 1e-4) => a.every((x, i) => Math.abs(x - b[i]) < eps);
const solid = (r, g, b, opacity = 1) => ({ type: 'SOLID', color: { r, g, b }, opacity, blendMode: 'NORMAL', visible: true });

function mockFigma({ command = 'picker' } = {}) {
  const out = [];
  const notes = [];
  const opened = [];
  const sizes = [];
  const cols = [];
  const vars = [];
  const styles = [];
  const created = [];
  let commits = 0;
  let nodeChange = null;
  const data = () => {
    const d = {};
    return { getPluginData: (k) => d[k] ?? '', setPluginData: (k, v) => (d[k] = v), _d: d };
  };
  const node = (type) => {
    const n = { type, children: [], ...data(), resize(w, h) { this.width = w; this.height = h; }, appendChild(c) { this.children.push(c); } };
    created.push(n);
    return n;
  };
  const mixed = Symbol('mixed');
  const root = { documentColorProfile: 'SRGB', ...data() };
  const figma = {
    command,
    mixed,
    root,
    currentPage: { selection: [], on: (type, cb) => type === 'nodechange' && (nodeChange = cb), off() {}, appendChild() {} },
    showUI() {},
    ui: { postMessage: (m) => out.push(m), onmessage: null, resize: (w, h) => sizes.push([w, h]) },
    on() {},
    notify: (m) => notes.push(m),
    commitUndo: () => commits++,
    openExternal: (url) => opened.push(url),
    clientStorage: { getAsync: async () => undefined, setAsync: async () => {} },
    createPaintStyle: () => { const s = { ...data() }; styles.push(s); return s; },
    getLocalPaintStylesAsync: async () => styles,
    createFrame: () => node('FRAME'),
    createRectangle: () => node('RECTANGLE'),
    createText: () => node('TEXT'),
    loadFontAsync: async () => {},
    viewport: { center: { x: 500, y: 300 }, scrollAndZoomIntoView() {} },
    variables: {
      getLocalVariableCollectionsAsync: async () => cols,
      createVariableCollection: (name) => { const c = { name, id: 'c' + cols.length, remote: false, modes: [{ modeId: 'm1' }, { modeId: 'm2' }] }; cols.push(c); return c; },
      getLocalVariablesAsync: async () => vars,
      createVariable: (name, col) => { const v = { name, variableCollectionId: col.id, values: {}, setValueForMode(m, val) { this.values[m] = val; }, ...data() }; vars.push(v); return v; },
      setBoundVariableForPaint: (paint, field, v) => ({ ...paint, boundVariables: { color: { type: 'VARIABLE_ALIAS', id: v.name } } }),
    },
  };
  vm.runInNewContext(code, { figma, __html__: '', console, setTimeout, clearTimeout });
  const send = async (m) => {
    figma.ui.onmessage(m);
    for (let i = 0; i < 20; i++) await new Promise((r) => setTimeout(r, 0));
  };
  return { figma, send, out, notes, opened, sizes, cols, vars, styles, created, data, mixed, root, commits: () => commits, nodeChange: (e) => nodeChange(e) };
}

const coords = { h: 30, s: 0.5, l: 60, w: [0, 1, 0] };

function layers(m) {
  const rect = { id: '1', name: 'Rect', type: 'RECTANGLE', fills: [solid(0.2, 0.4, 0.6)], strokes: [], ...m.data() };
  const photo = { id: '2', name: 'Photo', type: 'RECTANGLE', fills: [solid(1, 0, 0), { type: 'IMAGE', visible: true }], strokes: [], ...m.data() };
  const group = { id: '3', name: 'Group', type: 'GROUP', ...m.data() };
  const runs = [{ start: 0, end: 3, fills: [solid(1, 0, 0)] }, { start: 3, end: 6, fills: [solid(0, 0, 1)] }];
  const text = {
    id: '4', name: 'Text', type: 'TEXT', fills: m.mixed, strokes: [], characters: 'abcdef', ...m.data(),
    getStyledTextSegments: () => runs.map((r) => ({ ...r })),
    getRangeAllFontNames: () => [{ family: 'Inter', style: 'Regular' }],
    setRangeFills: (s, e, f) => { runs.find((x) => x.start === s).fills = f; },
  };
  const hidden = { id: '5', name: 'Hidden', type: 'RECTANGLE', fills: [solid(0, 1, 0), { ...solid(1, 1, 1), visible: false }], strokes: [], ...m.data() };
  return { rect, photo, group, text, runs, hidden };
}

test('reads the selection and applies colours to the right paints', async () => {
  const m = mockFigma();
  const { rect, photo, group, text, runs, hidden } = layers(m);
  m.figma.currentPage.selection = [rect, photo, group, text, hidden];
  await m.send({ type: 'ready' });
  const sel = m.out.at(-1).selection;
  assert.equal(m.out.at(-1).type, 'init');
  eq([sel.count, sel.eligible, sel.blocked, sel.mixed], [5, 4, 1, true]);
  assert.ok(close(sel.colour.rgb, [0.2, 0.4, 0.6]));

  await m.send({ type: 'apply', target: 'fill', rgb: [0.9, 0.5, 0.3], opacity: 0.8, coords, commit: false });
  assert.equal(m.commits(), 0, 'no undo step mid-drag');
  assert.equal(rect._d['mhsl.fill'], undefined, 'no plugin data mid-drag');
  await m.send({ type: 'apply', target: 'fill', rgb: [0.9, 0.6, 0.3], opacity: 0.8, coords, commit: true });
  assert.equal(m.commits(), 1);
  eq(rect.fills, [{ type: 'SOLID', color: { r: 0.9, g: 0.6, b: 0.3 }, opacity: 0.8, blendMode: 'NORMAL' }]);
  assert.equal(photo.fills[1].type, 'IMAGE');
  eq(photo.fills[0].color, { r: 1, g: 0, b: 0 }, 'image on top: left alone');
  assert.ok(runs.every((r) => close([r.fills[0].color.r, r.fills[0].color.g, r.fills[0].color.b], [0.9, 0.6, 0.3])), 'every text run');
  eq(hidden.fills[0].color, { r: 0.9, g: 0.6, b: 0.3 }, 'a hidden paint on top is skipped');
  assert.ok(rect._d['mhsl.fill'] && text._d['mhsl.fill'] && !photo._d['mhsl.fill']);
});

test('restores stored coordinates only while the colour is unchanged', async () => {
  const m = mockFigma();
  const { rect } = layers(m);
  m.figma.currentPage.selection = [rect];
  await m.send({ type: 'apply', target: 'fill', rgb: [0.9, 0.6, 0.3], opacity: 0.8, coords, commit: true });
  await m.send({ type: 'target', target: 'fill' });
  eq(m.out.at(-1).selection.colour.coords, coords);
  assert.equal(m.out.at(-1).selection.colour.opacity, 0.8);
  rect.fills = [solid(0.1, 0.1, 0.1)];
  await m.send({ type: 'target', target: 'fill' });
  assert.equal(m.out.at(-1).selection.colour.coords, null);
});

test('adds a stroke to a layer without one', async () => {
  const m = mockFigma();
  const { rect } = layers(m);
  m.figma.currentPage.selection = [rect];
  await m.send({ type: 'target', target: 'stroke' });
  assert.equal(m.out.at(-1).selection.colour, null);
  await m.send({ type: 'apply', target: 'stroke', rgb: [0, 0, 0], opacity: 1, coords, commit: true });
  assert.equal(rect.strokes.length, 1);
});

test('reports the document’s gamut and passes its values through unchanged', async () => {
  const m = mockFigma();
  const { rect } = layers(m);
  m.figma.currentPage.selection = [rect];
  await m.send({ type: 'ready' });
  assert.equal(m.out.at(-1).gamut, 'srgb');
  m.root.documentColorProfile = 'LEGACY';
  await m.send({ type: 'target', target: 'fill' });
  assert.equal(m.out.at(-1).gamut, 'srgb', 'legacy counts as sRGB');
  m.root.documentColorProfile = 'DISPLAY_P3';
  await m.send({ type: 'apply', target: 'fill', rgb: [1, 0, 0], opacity: 1, coords: { ...coords, g: 'display-p3' }, commit: true });
  eq(rect.fills[0].color, { r: 1, g: 0, b: 0 }, 'P3 values written as they are');
  await m.send({ type: 'target', target: 'fill' });
  assert.equal(m.out.at(-1).gamut, 'display-p3');
  eq(m.out.at(-1).selection.colour.rgb, [1, 0, 0], 'and read as they are');
  eq(m.out.at(-1).selection.colour.coords.g, 'display-p3');
  await m.send({ type: 'create-style', name: 'P3 red', rgb: [1, 0, 0], opacity: 1, coords: { ...coords, g: 'display-p3' } });
  assert.match(m.styles[0].description, /#ff0000 in Display P3\.$/);
});

test('creates styles and variables, with valid and unique variable names', async () => {
  const m = mockFigma();
  await m.send({ type: 'create-style', name: 'mHSL/H30 S50 L60', rgb: [0.9, 0.6, 0.3], opacity: 1, coords });
  assert.equal(m.styles[0].name, 'mHSL/H30 S50 L60');
  assert.match(m.styles[0].description, /^mHSL h 30, s 0.5, l 60 with weights H 0, C 1, L 0\. #e6994d\.$/);
  await m.send({ type: 'create-variable', name: 'Brand.primary/ {x}', rgb: [0.9, 0.6, 0.3], opacity: 0.5, coords });
  await m.send({ type: 'create-variable', name: 'Brand.primary/ {x}', rgb: [0.9, 0.6, 0.3], opacity: 0.5, coords });
  assert.equal(m.cols.length, 1);
  eq(m.vars.map((v) => v.name), ['Brand primary/x', 'Brand primary/x 2']);
  eq(Object.keys(m.vars[0].values), ['m1', 'm2'], 'every mode');
  assert.equal(m.vars[0].values.m1.a, 0.5);
});

test('stores the palette in the document and exports it', async () => {
  const m = mockFigma({ command: 'palette' });
  await m.send({ type: 'ready' });
  assert.equal(m.out.at(-1).view, 'palette');
  assert.equal(m.out.at(-1).palette, null);
  const palette = { stops: [{ rgb: [0.1, 0.2, 0.3], coords: null }, { rgb: [0.9, 0.4, 0.3], coords: null }], steps: 3, tones: 2, longHue: false };
  await m.send({ type: 'palette', palette });
  eq(JSON.parse(m.root._d['mhsl.palette']), palette);
  await m.send({ type: 'ready' });
  eq(m.out.at(-1).palette, palette, 'read back on the next start');

  const swatches = [
    { name: '01/base', rgb: [0.1, 0.2, 0.3], hex: '#1a334d', dark: true, column: 1, row: 2 },
    { name: '01/light-1', rgb: [0.5, 0.6, 0.7], hex: '#8099b3', dark: false, column: 1, row: 1 },
  ];
  await m.send({ type: 'palette-export', kind: 'variables', swatches, columns: 1, rows: 2 });
  eq(m.vars.map((v) => v.name), ['01/base', '01/light-1']);
  assert.equal(m.cols[0].name, 'mHSL palette');
  await m.send({ type: 'palette-export', kind: 'variables', swatches: [{ ...swatches[0], rgb: [0, 0, 0] }], columns: 1, rows: 1 });
  assert.equal(m.vars.length, 2, 'updated by name');
  eq(m.vars[0].values.m1, { r: 0, g: 0, b: 0, a: 1 });
  assert.match(m.notes.at(-1), /^Updated 1 colour variable in mHSL palette\. One other colour variable is no longer in the palette and was left as it is\.$/);

  await m.send({ type: 'palette-export', kind: 'styles', swatches, columns: 1, rows: 2 });
  await m.send({ type: 'palette-export', kind: 'styles', swatches, columns: 1, rows: 2 });
  eq(m.styles.map((s) => s.name), ['mHSL palette/01/base', 'mHSL palette/01/light-1']);
  assert.match(m.notes.at(-1), /^Updated 2 colour styles under mHSL palette\.$/);

  await m.send({ type: 'palette-export', kind: 'canvas', swatches, columns: 1, rows: 2 });
  const frame = m.created.find((n) => n.type === 'FRAME');
  eq([frame.width, frame.height], [24 * 2 + 48, 24 * 2 + 48 * 2 + 4]);
  const rects = frame.children.filter((c) => c.type === 'RECTANGLE');
  eq(rects.map((r) => [r.name, r.x, r.y]), [['01/base', 24, 76], ['01/light-1', 24, 24]]);
  assert.equal(rects[0].fills[0].boundVariables.color.id, '01/base', 'bound to its variable');
  eq(frame.children.filter((t) => t.type === 'TEXT').map((t) => t.characters), ['1A334D', '8099B3']);
  assert.match(m.notes.at(-1), /^Added 2 swatches to the canvas, bound to the palette’s variables\.$/);
});

test('passes on colour changes made outside the plugin, not its own', async () => {
  const m = mockFigma();
  const { rect } = layers(m);
  m.figma.currentPage.selection = [rect];
  await m.send({ type: 'apply', target: 'fill', rgb: [0.3, 0.3, 0.3], opacity: 1, coords, commit: true });
  const change = (properties) => m.nodeChange({ nodeChanges: [{ type: 'PROPERTY_CHANGE', node: rect, properties }] });
  const settle = () => new Promise((r) => setTimeout(r, 120));
  const before = m.out.length;
  change(['fills']);
  await settle();
  assert.equal(m.out.length, before, 'its own change');
  rect.fills = [solid(0.9, 0.1, 0.1)];
  change(['fills']);
  await settle();
  assert.equal(m.out.length, before + 1, 'a change made in Figma');
  assert.ok(close(m.out.at(-1).selection.colour.rgb, [0.9, 0.1, 0.1]));
  change(['pluginData']);
  await settle();
  assert.equal(m.out.length, before + 1, 'plugin data only');
});

test('opens only the About panel’s links', async () => {
  const m = mockFigma();
  await m.send({ type: 'open', url: 'https://mhsl.space/' });
  await m.send({ type: 'open', url: 'https://example.com/' });
  eq(m.opened, ['https://mhsl.space/']);
});

test('sizes the window to the content, down to the collapsed row', async () => {
  const m = mockFigma();
  await m.send({ type: 'resize', width: 256, height: 40 });
  await m.send({ type: 'resize', width: 480.4, height: 612.2 });
  assert.deepEqual(m.sizes.map((s) => [...s]), [[256, 40], [481, 613]]);
});
