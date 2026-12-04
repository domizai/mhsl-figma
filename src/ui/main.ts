// The plugin's UI: state, controls and messages to Figma's main thread. All mHSL maths happens here, with the
// JS module for exact colours and the GLSL shader for drawing.

import { fromChannels, fromSrgb, normaliseWeights, parseSrgb, to8bit, toChannels, toHex } from '../../vendor/mhsl/mhsl.js';
import type {
  Coords,
  FieldMode,
  GamutName,
  Hsl,
  Palette,
  Rgb,
  SelectionInfo,
  Settings,
  Target,
  ToPlugin,
  ToUi,
  View as Tab,
  Weights,
} from '../shared/messages';
import { trackPointer } from './drag';
import { convertRgb, cssColour, gamutName, inGamut, setGamutName, srgbOf } from './gamut';
import { dependsOn, hslAt, isSlider, pointOf, type Kind } from './geometry';
import { MAX_STEPS, MAX_TONES } from './palette';
import { setupPaletteView } from './palette-view';
import { GlRenderer, JsRenderer, type Renderer } from './render';
import { setupWeights } from './weights';

const post = (msg: ToPlugin) => parent.postMessage({ pluginMessage: msg }, '*');
const byId = <T extends HTMLElement>(id: string) => document.getElementById(id) as T;

const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));
const wrap360 = (h: number) => ((h % 360) + 360) % 360;
/** A number without trailing zeros, at most `digits` decimals. */
const num = (x: number, digits: number) => String(Number(x.toFixed(digits)));

// --- state ------------------------------------------------------------------------------------------------------

const DEFAULT_WEIGHTS: Weights = [0, 1, 0];

const state = {
  hsl: { h: 30, s: 0.75, l: 65 } as Hsl,
  weights: [...DEFAULT_WEIGHTS] as Weights,
  opacity: 1,
  mode: 'hl' as FieldMode,
  target: 'fill' as Target,
  paletteWidth: 480,
  collapsed: false,
};
/** The current colour as the document's values, in its gamut. */
let channels: Rgb = toChannels(state.hsl, state.weights);
/** Figma has told the UI the document's gamut; nothing is drawn before. */
let initialised = false;
let selection: SelectionInfo | null = null;
/** A warning for the status line, cleared by the next edit. */
let note: string | null = null;
let dragging = false;
/** Edited since the last commit. */
let dirty = false;

/** The open tab. */
let tab: Tab = 'picker';
/** The palette, as on mhsl.space by default; the document's once Figma sends it. */
let palette: Palette = {
  stops: (['#1d3557', '#f7694f', '#f4e9b0'] as const).map((hex) => ({ rgb: parseSrgb(hex) as Rgb, coords: null })),
  gamut: 'srgb',
  steps: 21,
  tones: 9,
  longHue: false,
};
/** While a palette colour is edited in the picker: which one, and the picker's own colour to go back to. Layers
 *  aren't touched meanwhile. */
let editing: { index: number; saved: { hsl: Hsl; weights: Weights; opacity: number } } | null = null;

const coords = (): Coords => ({ ...state.hsl, w: state.weights, g: gamutName() });
/** Stored coordinates count only in the gamut they were made in. */
const coordsFit = (c: Coords | null | undefined): c is Coords => !!c && validWeights(c.w) && (c.g ?? 'srgb') === gamutName();
const canApply = () => !editing && !!selection && selection.eligible > selection.blocked;

// --- views: the fields and sliders ------------------------------------------------------------------------------

/** shown: what the canvas shows; scale: the resolution it was drawn at. */
type View = { kind: Kind; el: HTMLElement; canvas: HTMLCanvasElement; handle: HTMLElement; shown: string; scale: number };

const views: View[] = (['hl', 'sl', 'hs', 'h', 's', 'l'] as Kind[]).map((kind) => {
  const el = document.querySelector(`[data-kind="${kind}"]`) as HTMLElement;
  return { kind, el, canvas: el.querySelector('canvas')!, handle: el.querySelector('.handle') as HTMLElement, shown: '', scale: 0 };
});

// One pair of renderers per gamut, made when first needed: the shader for Display P3 is another file.
const renderers = new Map<GamutName, { gl: GlRenderer; js: JsRenderer }>();
function renderersFor(name: GamutName) {
  let r = renderers.get(name);
  if (!r) {
    r = { gl: new GlRenderer(name), js: new JsRenderer(name) };
    r.gl.onChange = () => scheduleRender();
    renderers.set(name, r);
  }
  return r;
}

let renderFrame = 0;
function scheduleRender() {
  if (!renderFrame) renderFrame = requestAnimationFrame(render);
}

// Draws only what changed: each canvas remembers what it shows, and is redrawn only when a coordinate it shows
// across, the weights, its size or the renderer change. While dragging, fields that do change render at half
// resolution, and catch up when the drag ends.
function render() {
  renderFrame = 0;
  if (!initialised) return;
  const { gl, js } = renderersFor(gamutName());
  const renderer: Renderer = gl.ready ? gl : js;
  document.documentElement.dataset.renderer = renderer.name;
  const dpr = window.devicePixelRatio || 1;
  for (const v of views) {
    if (v.el.hidden) continue;
    const w = Math.round(v.el.clientWidth * dpr);
    const h = Math.round(v.el.clientHeight * dpr);
    if (w === 0 || h === 0) continue;
    if (v.canvas.width !== w || v.canvas.height !== h) {
      v.canvas.width = w;
      v.canvas.height = h;
      v.shown = '';
    }
    const field = !isSlider(v.kind);
    const draft = field && dragging ? 0.5 : 1;
    const scale = renderer === js && field ? draft / dpr : draft;
    const shown = [renderer.name, ...dependsOn(v.kind).map((k) => state.hsl[k]), ...state.weights].join(' ');
    if (shown === v.shown && v.scale >= scale) continue;
    renderer.draw(v.kind, v.canvas, state.hsl, state.weights, scale);
    v.shown = shown;
    v.scale = scale;
  }
}

function placeHandles() {
  for (const v of views) {
    if (v.el.hidden) continue;
    const [u, w] = pointOf(v.kind, state.hsl);
    const x = u * v.el.clientWidth;
    const y = isSlider(v.kind) ? 0 : (1 - w) * v.el.clientHeight;
    v.handle.style.transform = `translate(${x}px, ${y}px)`;
  }
  const { h, s, l } = state.hsl;
  byId('slider-h').setAttribute('aria-valuenow', String(Math.round(h)));
  byId('slider-s').setAttribute('aria-valuenow', String(Math.round(s * 100)));
  byId('slider-l').setAttribute('aria-valuenow', String(Math.round(l)));
  const text = `Hue ${Math.round(h)}, saturation ${Math.round(s * 100)} %, lightness ${Math.round(l)}`;
  for (const id of ['field-hl', 'field-sl', 'field-hs']) byId(id).setAttribute('aria-valuetext', text);
}

// --- inputs -----------------------------------------------------------------------------------------------------

type NumberField = { input: HTMLInputElement; format(): string };
const fields: NumberField[] = [];

/** A number input: Enter or leaving it applies, Escape reverts, arrow keys step (Shift: bigger steps). */
function numberInput(id: string, opts: { format(): string; value(): number; set(x: number, commit: boolean): void; step: number; big: number }) {
  const input = byId<HTMLInputElement>(id);
  fields.push({ input, format: opts.format });
  input.addEventListener('focus', () => input.select());
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') input.blur();
    else if (e.key === 'Escape') {
      input.value = opts.format();
      input.blur();
    } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
      e.preventDefault();
      const typed = parseFloat(input.value.replace(',', '.'));
      const base = Number.isFinite(typed) ? typed : opts.value();
      const step = (e.shiftKey ? opts.big : opts.step) * (e.key === 'ArrowUp' ? 1 : -1);
      opts.set(base + step, false);
      input.value = opts.format();
      input.select();
    }
  });
  input.addEventListener('keyup', (e) => {
    if (e.key === 'ArrowUp' || e.key === 'ArrowDown') commitEdit();
  });
  input.addEventListener('change', () => {
    const x = parseFloat(input.value.replace(',', '.'));
    if (Number.isFinite(x)) opts.set(x, true);
    else invalid(input);
    input.value = opts.format();
  });
  input.addEventListener('blur', () => {
    input.value = opts.format();
  });
}

function invalid(input: HTMLInputElement) {
  const box = input.closest('.input');
  box?.classList.remove('invalid');
  void (box as HTMLElement | null)?.offsetWidth;
  box?.classList.add('invalid');
}

// RGB and Hex show the document's values, as Figma's own colour panel does.
const rgb8 = () => to8bit(channels);
const hex = () => toHex(channels).slice(1).toUpperCase();

numberInput('in-h', {
  format: () => `${Math.round(state.hsl.h)}°`,
  value: () => state.hsl.h,
  set: (x, commit) => edit({ hsl: { h: wrap360(x) } }, commit),
  step: 1,
  big: 10,
});
numberInput('in-s', {
  format: () => `${Math.round(state.hsl.s * 100)}%`,
  value: () => state.hsl.s * 100,
  set: (x, commit) => edit({ hsl: { s: clamp(x / 100, 0, 1) } }, commit),
  step: 1,
  big: 10,
});
numberInput('in-l', {
  format: () => `${Math.round(state.hsl.l)}`,
  value: () => state.hsl.l,
  set: (x, commit) => edit({ hsl: { l: clamp(x, 0, 100) } }, commit),
  step: 1,
  big: 10,
});
(['in-wh', 'in-wc', 'in-wl'] as const).forEach((id, i) =>
  numberInput(id, {
    format: () => num(state.weights[i], 2),
    value: () => state.weights[i],
    set: (x, commit) => setWeight(i, x, commit),
    step: 0.01,
    big: 0.1,
  }),
);
(['in-r', 'in-g', 'in-b'] as const).forEach((id, i) =>
  numberInput(id, {
    format: () => String(rgb8()[i]),
    value: () => rgb8()[i],
    set: (x, commit) => {
      const next = rgb8().map((c) => c / 255) as Rgb;
      next[i] = clamp(Math.round(x), 0, 255) / 255;
      setFromRgb(next, commit);
    },
    step: 1,
    big: 10,
  }),
);
numberInput('in-opacity', {
  format: () => `${Math.round(state.opacity * 100)}%`,
  value: () => state.opacity * 100,
  set: (x, commit) => edit({ opacity: clamp(x / 100, 0, 1) }, commit),
  step: 1,
  big: 10,
});

const hexInput = byId<HTMLInputElement>('in-hex');
fields.push({ input: hexInput, format: hex });
hexInput.addEventListener('focus', () => hexInput.select());
hexInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') hexInput.blur();
  else if (e.key === 'Escape') {
    hexInput.value = hex();
    hexInput.blur();
  }
});
hexInput.addEventListener('change', () => {
  const rgb = parseSrgb(hexInput.value) as Rgb | null;
  if (rgb) setFromRgb(rgb, true);
  else invalid(hexInput);
  hexInput.value = hex();
});
hexInput.addEventListener('blur', () => {
  hexInput.value = hex();
});

const nameInput = byId<HTMLInputElement>('in-name');
nameInput.addEventListener('keydown', (e) => {
  if (e.key === 'Enter' || e.key === 'Escape') nameInput.blur();
});

// --- editing ----------------------------------------------------------------------------------------------------

/** Changes the colour. Without commit, more changes follow (a drag, held arrow keys) and commitEdit() ends them. */
function edit(changes: { hsl?: Partial<Hsl>; weights?: Weights; opacity?: number }, commit: boolean) {
  if (changes.hsl) state.hsl = { ...state.hsl, ...changes.hsl };
  if (changes.weights) state.weights = changes.weights;
  if (changes.opacity !== undefined) state.opacity = changes.opacity;
  note = null;
  dirty = true;
  refresh();
  if (editing) palette.stops[editing.index] = { rgb: [...channels], coords: coords() };
  if (commit) commitEdit();
  else scheduleApply();
}

let applyFrame = 0;
function scheduleApply() {
  if (applyFrame || !canApply()) return;
  applyFrame = requestAnimationFrame(() => {
    applyFrame = 0;
    sendApply(false);
  });
}

function sendApply(commit: boolean) {
  post({ type: 'apply', target: state.target, rgb: channels, opacity: state.opacity, coords: coords(), commit });
}

/** Ends an edit: one undo step in Figma, the coordinates stored on the layers, the settings saved. */
function commitEdit() {
  if (!dirty) return;
  dirty = false;
  if (applyFrame) {
    cancelAnimationFrame(applyFrame);
    applyFrame = 0;
  }
  if (editing) {
    savePalette();
    return;
  }
  if (canApply()) sendApply(true);
  saveSettings();
}

/** Sets one weight and scales the other two so that they still sum to 1. */
function setWeight(i: number, x: number, commit: boolean) {
  const w = [...state.weights] as Weights;
  const [j, k] = [0, 1, 2].filter((n) => n !== i);
  const rest = w[j] + w[k];
  w[i] = clamp(x, 0, 1);
  w[j] = rest > 1e-9 ? (w[j] / rest) * (1 - w[i]) : (1 - w[i]) / 2;
  w[k] = rest > 1e-9 ? (w[k] / rest) * (1 - w[i]) : (1 - w[i]) / 2;
  edit({ weights: normaliseWeights(w) }, commit);
}

const weightsText = () => state.weights.map((w) => num(w, 2)).join(', ');

/** The coordinates of a colour under the current weights, with a note if they can't reach it. The colour is the
 *  document's values, or with from 'srgb' an sRGB colour from the screen (the eyedropper). */
function hslOf(rgb: Rgb, from: 'document' | 'srgb' = 'document'): { hsl: Hsl; note: string | null } {
  const options = { ...inGamut(), clamp: false };
  const raw = from === 'srgb' ? fromSrgb(rgb, state.weights, options) : fromChannels(rgb, state.weights, options);
  const reachable = raw.s <= 1 + 1e-6;
  const s = reachable ? clamp(raw.s, 0, 1) : 1;
  let hsl: Hsl = { h: raw.h, s, l: raw.l };
  // Greys have no hue, and black and white no saturation either: keep the current ones.
  if (raw.l <= 1e-3 || raw.l >= 100 - 1e-3) hsl = { h: state.hsl.h, s: state.hsl.s, l: raw.l };
  else if (s <= 1e-6) hsl = { h: state.hsl.h, s: 0, l: raw.l };
  const text = reachable
    ? null
    : `Weights ${weightsText()} don’t reach this colour, so the picker shows it at S 100 %. Weights 0, 1, 0 reach every colour.`;
  return { hsl, note: text };
}

function setFromRgb(rgb: Rgb, commit: boolean, from: 'document' | 'srgb' = 'document') {
  const result = hslOf(rgb, from);
  edit({ hsl: result.hsl }, commit);
  note = result.note;
  renderStatus();
}

// --- the whole UI -----------------------------------------------------------------------------------------------

const weightsControl = setupWeights(byId('weights'), byId('weights-svg') as unknown as SVGSVGElement, {
  start: () => {
    dragging = true;
  },
  change: (weights) => edit({ weights }, false),
  end: () => {
    dragging = false;
    commitEdit();
    scheduleRender();
  },
});

function refresh() {
  channels = toChannels(state.hsl, state.weights, inGamut());
  document.documentElement.style.setProperty('--colour', cssColour(channels));
  placeHandles();
  weightsControl.update(state.weights);
  for (const f of fields) if (document.activeElement !== f.input) f.input.value = f.format();
  nameInput.placeholder = defaultName();
  byId('reset-weights').toggleAttribute('disabled', state.weights.join() === DEFAULT_WEIGHTS.join());
  renderStatus();
  scheduleRender();
}

const defaultName = () => `H${Math.round(state.hsl.h)} S${Math.round(state.hsl.s * 100)} L${Math.round(state.hsl.l)}`;

function renderStatus() {
  const el = byId('status');
  el.classList.toggle('warning', !!note);
  // Collapsed, the status line isn't shown: the hex field carries the warning.
  const miniBox = byId('mini-hex').closest('.input') as HTMLElement;
  miniBox.classList.toggle('warning', !!note);
  miniBox.title = note ?? '';
  if (note) {
    el.textContent = note;
    return;
  }
  const s = selection;
  const paint = state.target;
  if (editing) {
    el.textContent = 'Changes go to the palette. Layers stay as they are.';
  } else if (!s || s.count === 0) {
    el.textContent = 'Select layers to colour them.';
  } else if (s.eligible === 0) {
    el.textContent = s.count === 1 ? `This layer can’t take a ${paint}.` : `These layers can’t take a ${paint}.`;
  } else if (s.name && s.blocked === 1) {
    el.textContent = `‘${s.name}’ has a gradient or image on top, so the picker leaves its ${paint} alone.`;
  } else {
    const what = s.name ? `‘${s.name}’` : `${s.eligible} layers${s.mixed ? ' in different colours' : ''}`;
    const left = s.blocked > 0 ? ` ${s.blocked} with a gradient or image on top stay as they are.` : '';
    el.textContent = `Colours the ${paint} of ${what}.${left}`;
  }
  el.textContent += outsideSrgb();
}

function setMode(mode: FieldMode) {
  state.mode = mode;
  byId('field-hl').hidden = mode !== 'hl';
  byId('field-sl').hidden = mode !== 'sl-hs';
  byId('field-hs').hidden = mode !== 'sl-hs';
  for (const b of document.querySelectorAll<HTMLElement>('[data-mode]')) b.setAttribute('aria-checked', String(b.dataset.mode === mode));
  refresh();
}

function setTarget(target: Target) {
  state.target = target;
  for (const b of document.querySelectorAll<HTMLElement>('[data-target]')) b.setAttribute('aria-checked', String(b.dataset.target === target));
}

/** Shows the colour of the selection, without changing the layers. */
function load(info: SelectionInfo) {
  selection = info;
  if (editing) {
    renderStatus();
    return;
  }
  note = null;
  const c = info.colour;
  if (c && !dragging) {
    if (coordsFit(c.coords)) {
      state.hsl = { h: c.coords.h, s: c.coords.s, l: c.coords.l };
      state.weights = normaliseWeights(c.coords.w);
    } else {
      const result = hslOf(c.rgb);
      state.hsl = result.hsl;
      note = result.note;
    }
    state.opacity = c.opacity;
    dirty = false;
  }
  refresh();
}

function validWeights(w: unknown): w is Weights {
  return Array.isArray(w) && w.length === 3 && w.every((x) => typeof x === 'number' && x >= 0 && x <= 1);
}

function restore(settings: Partial<Settings> | null) {
  if (!settings) return;
  const { hsl, weights, opacity, mode, target, paletteWidth, collapsed } = settings;
  state.collapsed = collapsed === true;
  if (typeof paletteWidth === 'number' && Number.isFinite(paletteWidth)) {
    state.paletteWidth = clamp(Math.round(paletteWidth), MIN_PALETTE_WIDTH, MAX_PALETTE_WIDTH);
    paletteView.setWidth(state.paletteWidth);
  }
  if (hsl && [hsl.h, hsl.s, hsl.l].every(Number.isFinite)) {
    state.hsl = { h: wrap360(hsl.h), s: clamp(hsl.s, 0, 1), l: clamp(hsl.l, 0, 100) };
  }
  if (validWeights(weights)) state.weights = normaliseWeights(weights);
  if (typeof opacity === 'number' && opacity >= 0 && opacity <= 1) state.opacity = opacity;
  if (target === 'fill' || target === 'stroke') setTarget(target);
  if (mode === 'hl' || mode === 'sl-hs') setMode(mode);
}

let saveTimer = 0;
function saveSettings() {
  clearTimeout(saveTimer);
  saveTimer = window.setTimeout(() => {
    // While a palette colour is edited, the picker's own colour is the one to remember, not the palette's.
    const { hsl, weights, opacity } = editing ? editing.saved : state;
    const { mode, target, paletteWidth, collapsed } = state;
    post({ type: 'settings', settings: { hsl, weights, opacity, mode, target, paletteWidth, collapsed } });
  }, 300);
}

// --- pointer and keys on fields and sliders ---------------------------------------------------------------------

function nudge(kind: Kind, dx: number, dy: number) {
  const { h, s, l } = state.hsl;
  const d = dx + dy;
  const changes: Partial<Hsl> = {
    hl: { h: wrap360(h + dx), l: clamp(l + dy, 0, 100) },
    sl: { s: clamp(s + dx / 100, 0, 1), l: clamp(l + dy, 0, 100) },
    hs: { h: wrap360(h + dx), s: clamp(s + dy / 100, 0, 1) },
    h: { h: wrap360(h + d) },
    s: { s: clamp(s + d / 100, 0, 1) },
    l: { l: clamp(l + d, 0, 100) },
  }[kind];
  edit({ hsl: changes }, false);
}

for (const v of views) {
  v.el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    const rect = v.el.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      const u = (ev.clientX - rect.left) / rect.width;
      const w = 1 - (ev.clientY - rect.top) / rect.height;
      edit({ hsl: hslAt(v.kind, u, w, state.hsl) }, false);
    };
    trackPointer(v.el, e, move, () => {
      dragging = false;
      commitEdit();
      scheduleRender();
    });
    dragging = true;
    move(e);
  });
  v.el.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 10 : 1;
    const d: Record<string, [number, number]> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, step], ArrowDown: [0, -step] };
    const delta = d[e.key];
    if (!delta) return;
    e.preventDefault();
    nudge(v.kind, delta[0], delta[1]);
  });
  v.el.addEventListener('keyup', (e) => {
    if (e.key.startsWith('Arrow')) commitEdit();
  });
}

// --- buttons ----------------------------------------------------------------------------------------------------

for (const b of document.querySelectorAll<HTMLElement>('[data-target]')) {
  b.addEventListener('click', () => {
    const target = b.dataset.target as Target;
    if (target === state.target) return;
    setTarget(target);
    renderStatus();
    post({ type: 'target', target });
    saveSettings();
  });
}

for (const b of document.querySelectorAll<HTMLElement>('[data-mode]')) {
  b.addEventListener('click', () => {
    setMode(b.dataset.mode as FieldMode);
    saveSettings();
  });
}

byId('reset-weights').addEventListener('click', () => edit({ weights: [...DEFAULT_WEIGHTS] }, true));

async function copy(text: string) {
  let ok = false;
  try {
    await navigator.clipboard.writeText(text);
    ok = true;
  } catch (_e) {
    // Figma's plugin frame usually blocks the Clipboard API; the old way still works there.
    const area = document.createElement('textarea');
    area.value = text;
    area.style.cssText = 'position:fixed;opacity:0';
    document.body.append(area);
    area.select();
    ok = document.execCommand('copy');
    area.remove();
  }
  post({ type: 'notify', message: ok ? `Copied ${text}` : `Couldn’t copy ${text}`, error: !ok });
}

const alpha = () => (state.opacity < 1 ? state.opacity : null);

byId('copy-mhsl').addEventListener('click', () => {
  const { h, s, l } = state.hsl;
  const w = state.weights.map((x) => num(x, 3)).join(', ');
  const gamut = gamutName() === 'display-p3' ? ', { gamut: p3 }' : '';
  void copy(`mhsl({ h: ${num(h, 1)}, s: ${num(s, 3)}, l: ${num(l, 1)} }, [${w}]${gamut})`);
});
// CSS: rgb() in sRGB, color(display-p3 …) in Display P3.
byId('copy-rgb').addEventListener('click', () => {
  const a = alpha();
  const slash = a === null ? '' : ` / ${Math.round(a * 100)}%`;
  void copy(
    gamutName() === 'display-p3' ? `color(display-p3 ${channels.map((c) => num(c, 4)).join(' ')}${slash})` : `rgb(${rgb8().join(' ')}${slash})`,
  );
});
function copyHex() {
  const a = alpha();
  const aa = a === null ? '' : Math.round(a * 255).toString(16).padStart(2, '0').toUpperCase();
  void copy(`#${hex()}${aa}`);
}
byId('copy-hex').addEventListener('click', copyHex);

const eyedropper = byId<HTMLButtonElement>('eyedropper');
if ('EyeDropper' in window) {
  eyedropper.hidden = false;
  eyedropper.addEventListener('click', async () => {
    try {
      const { sRGBHex } = await new EyeDropper().open();
      const rgb = parseSrgb(sRGBHex) as Rgb | null;
      if (rgb) setFromRgb(rgb, true, 'srgb');
    } catch (e) {
      if (e instanceof DOMException && e.name === 'AbortError') return;
      eyedropper.hidden = true;
      post({ type: 'notify', message: 'The eyedropper isn’t available here.', error: true });
    }
  });
}

function create(type: 'create-style' | 'create-variable') {
  const typed = nameInput.value.trim();
  const name = typed || (type === 'create-style' ? `mHSL/${defaultName()}` : defaultName());
  post({ type, name, rgb: channels, opacity: state.opacity, coords: coords() });
  nameInput.value = '';
}
byId('create-style').addEventListener('click', () => create('create-style'));
byId('create-variable').addEventListener('click', () => create('create-variable'));

// --- the palette ------------------------------------------------------------------------------------------------

const paletteView = setupPaletteView(byId('palette'), {
  change: (next) => setPalette(next, true),
  edit: (index) => openStop(index),
  add: () => {
    // The picker's own colour, not that of a palette colour being edited.
    const own = editing ? editing.saved : { hsl: state.hsl, weights: state.weights };
    const stop = { rgb: [...toChannels(own.hsl, own.weights, inGamut())] as Rgb, coords: { ...own.hsl, w: own.weights, g: gamutName() } };
    const stops = [...palette.stops, stop];
    setPalette({ ...palette, stops, steps: Math.max(palette.steps, stops.length) }, true);
    openStop(stops.length - 1);
  },
  copy: (text) => void copy(text),
  export: (kind, swatches, columns, rows) => post({ type: 'palette-export', kind, swatches, columns, rows }),
});

function validPalette(p: Palette): boolean {
  const rgbOk = (c: unknown) => Array.isArray(c) && c.length === 3 && c.every((x) => typeof x === 'number' && x >= 0 && x <= 1);
  return Array.isArray(p?.stops) && p.stops.length >= 2 && p.stops.every((s) => rgbOk(s?.rgb ?? s?.srgb)) && Number.isFinite(p.steps) && Number.isFinite(p.tones);
}

function setPalette(next: Palette, save: boolean) {
  if (!validPalette(next)) return;
  // A palette made in the other gamut (or stored before P3 was supported, in sRGB) comes over at the same colours,
  // moved inside the gamut if they lie outside, and its coordinates no longer count.
  const from = next.gamut ?? 'srgb';
  const to = gamutName();
  palette = {
    stops: next.stops.map((s) => ({
      rgb: convertRgb((s.rgb ?? s.srgb) as Rgb, from, to),
      coords: from === to && s.coords && validWeights(s.coords.w) ? { ...s.coords, g: to } : null,
    })),
    steps: clamp(Math.round(next.steps), Math.max(2, next.stops.length), MAX_STEPS),
    tones: clamp(Math.round(next.tones), 0, MAX_TONES),
    longHue: !!next.longHue,
    gamut: to,
  };
  paletteView.render(palette);
  if (save) savePalette();
}

let paletteTimer = 0;
function savePalette() {
  clearTimeout(paletteTimer);
  paletteTimer = window.setTimeout(() => post({ type: 'palette', palette }), 300);
}

function setTab(next: Tab) {
  tab = next;
  byId('picker').hidden = next !== 'picker';
  byId('palette').hidden = next !== 'palette';
  for (const b of document.querySelectorAll<HTMLElement>('[data-view]')) b.setAttribute('aria-selected', String(b.dataset.view === next));
  if (next === 'picker') refresh();
  else paletteView.render(palette);
  resize();
}

for (const b of document.querySelectorAll<HTMLElement>('[data-view]')) {
  b.addEventListener('click', () => setTab(b.dataset.view as Tab));
}

/** Edits a palette colour in the picker. */
function openStop(index: number) {
  commitEdit();
  const stop = palette.stops[index];
  if (!stop) return;
  if (!editing) editing = { index, saved: { hsl: { ...state.hsl }, weights: [...state.weights], opacity: state.opacity } };
  editing.index = index;
  if (coordsFit(stop.coords)) {
    state.hsl = { h: stop.coords.h, s: stop.coords.s, l: stop.coords.l };
    state.weights = normaliseWeights(stop.coords.w);
  } else {
    // Under the picker's weights if they reach the colour, otherwise under 0, 1, 0, which reach every colour.
    let result = hslOf(stop.rgb);
    if (result.note) {
      state.weights = [...DEFAULT_WEIGHTS];
      result = hslOf(stop.rgb);
    }
    state.hsl = result.hsl;
  }
  note = null;
  dirty = false;
  byId('app').classList.add('editing');
  byId('tabs').hidden = true;
  byId('editing-bar').hidden = false;
  byId('editing-title').textContent = `Colour ${index + 1}`;
  setTab('picker');
}

/** Back to the palette, the picker with its own colour again. */
function closeStop() {
  if (!editing) return;
  commitEdit();
  const { saved } = editing;
  editing = null;
  state.hsl = saved.hsl;
  state.weights = saved.weights;
  state.opacity = saved.opacity;
  byId('app').classList.remove('editing');
  byId('tabs').hidden = false;
  byId('editing-bar').hidden = true;
  if (selection) load(selection);
  setTab('palette');
}

byId('editing-back').addEventListener('click', closeStop);
byId('editing-done').addEventListener('click', closeStop);
document.addEventListener('keydown', (e) => {
  if (e.key !== 'Escape' || e.target instanceof HTMLInputElement) return;
  if (aboutOpen) closeAbout();
  else if (editing) closeStop();
});

// --- the gamut ----------------------------------------------------------------------------------------------------

const GAMUT_LABELS: Record<GamutName, [label: string, title: string]> = {
  srgb: ['sRGB mode', 'The document’s colour profile is sRGB: S = 100 % is the edge of sRGB.'],
  'display-p3': [
    'P3 mode',
    'The document’s colour profile is Display P3: S = 100 % is the edge of Display P3, and RGB and Hex are Display P3 values, as in Figma’s colour panel.',
  ],
};

/** Works in the document's gamut: fresh canvases, since a canvas's colour space is fixed once it is drawn into; the
 *  palette brought over; the mode label. */
function setGamut(name: GamutName) {
  setGamutName(name);
  for (const v of views) {
    const canvas = document.createElement('canvas');
    v.canvas.replaceWith(canvas);
    v.canvas = canvas;
    v.shown = '';
    v.scale = 0;
  }
  const [label, title] = GAMUT_LABELS[name];
  for (const el of document.querySelectorAll<HTMLElement>('.gamut-label')) {
    el.textContent = label;
    el.title = title;
  }
  if (initialised) setPalette(palette, true);
  refresh();
}

/** In Display P3, a note when the colour lies outside sRGB, with how it shows on sRGB screens. */
function outsideSrgb(): string {
  const s = srgbOf(channels);
  return s.inside ? '' : ` Outside sRGB: sRGB screens show it as ${s.hex.toUpperCase()}.`;
}

// --- collapsed ----------------------------------------------------------------------------------------------------

// Collapsed, the window is one row: the colour, its hex code, the mode and a button to expand it. The row follows the
// selection, and a hex code typed there is applied like one typed in the picker. Only offered from the tabs, so
// never while a palette colour is edited or About is open.
const miniHex = byId<HTMLInputElement>('mini-hex');
fields.push({ input: miniHex, format: hex });
miniHex.addEventListener('focus', () => miniHex.select());
miniHex.addEventListener('keydown', (e) => {
  if (e.key === 'Enter') miniHex.blur();
  else if (e.key === 'Escape') {
    miniHex.value = hex();
    miniHex.blur();
  }
});
miniHex.addEventListener('change', () => {
  const rgb = parseSrgb(miniHex.value) as Rgb | null;
  if (rgb) setFromRgb(rgb, true);
  else invalid(miniHex);
  miniHex.value = hex();
});
miniHex.addEventListener('blur', () => {
  miniHex.value = hex();
});
byId('mini-swatch').addEventListener('click', copyHex);

function collapse() {
  state.collapsed = true;
  byId('tabs').hidden = true;
  byId('picker').hidden = true;
  byId('palette').hidden = true;
  byId('mini').hidden = false;
  refresh();
  resize();
  saveSettings();
}

function expand() {
  state.collapsed = false;
  byId('mini').hidden = true;
  byId('tabs').hidden = false;
  setTab(tab);
  saveSettings();
}

byId('collapse').addEventListener('click', () => {
  collapse();
  byId('expand').focus();
});
byId('expand').addEventListener('click', () => {
  expand();
  byId('collapse').focus();
});

// --- about --------------------------------------------------------------------------------------------------------

/** The About panel covers the tabs; back returns to the tab it was opened from. */
let aboutOpen = false;

function openAbout() {
  aboutOpen = true;
  byId('tabs').hidden = true;
  byId('picker').hidden = true;
  byId('palette').hidden = true;
  byId('about').hidden = false;
  byId('about-back').focus();
  resize();
}

function closeAbout() {
  aboutOpen = false;
  byId('about').hidden = true;
  byId('tabs').hidden = false;
  setTab(tab);
  byId('about-open').focus();
}

byId('about-open').addEventListener('click', openAbout);
byId('about-back').addEventListener('click', closeAbout);
byId('about-version').textContent = `Version ${__VERSION__}`;

// Links open in the browser through Figma; the plugin itself has no network access.
for (const a of document.querySelectorAll<HTMLAnchorElement>('a[data-external]')) {
  a.addEventListener('click', (e) => {
    e.preventDefault();
    post({ type: 'open', url: a.href });
  });
}

// --- Figma ------------------------------------------------------------------------------------------------------

window.addEventListener('message', (e: MessageEvent) => {
  const msg = (e.data as { pluginMessage?: ToUi } | null)?.pluginMessage;
  if (!msg) return;
  if (msg.type === 'init') {
    setGamut(msg.gamut);
    initialised = true;
    restore(msg.settings);
    setPalette(msg.palette ?? palette, false);
    load(msg.selection);
    setTab(msg.view);
    if (state.collapsed) collapse();
  } else if (msg.type === 'selection') {
    if (msg.gamut !== gamutName()) setGamut(msg.gamut);
    load(msg.selection);
  }
});

// Figma sizes the window: as wide as the open tab needs, as high as its content.
const app = byId('app');
const MIN_PALETTE_WIDTH = 360;
const MAX_PALETTE_WIDTH = 1200;
const windowWidth = () => (state.collapsed ? 256 : aboutOpen ? 320 : tab === 'palette' && !editing ? state.paletteWidth : 256);
const resize = () => post({ type: 'resize', width: windowWidth(), height: app.getBoundingClientRect().height });
new ResizeObserver(resize).observe(app);
// Figma's plugin windows have no resize handle: the grip in the Palette tab's corner sets the width. screenX,
// because the window moves under the pointer as it resizes.
function setPaletteWidth(width: number) {
  state.paletteWidth = clamp(Math.round(width), MIN_PALETTE_WIDTH, MAX_PALETTE_WIDTH);
  paletteView.setWidth(state.paletteWidth);
  byId('palette-grip').setAttribute('aria-valuenow', String(state.paletteWidth));
  resize();
}
const grip = byId('palette-grip');
grip.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  const x0 = e.screenX;
  const w0 = state.paletteWidth;
  trackPointer(grip, e, (ev) => setPaletteWidth(w0 + ev.screenX - x0), () => saveSettings());
});
grip.addEventListener('keydown', (e) => {
  const step = e.shiftKey ? 80 : 16;
  const by: Record<string, number> = { ArrowLeft: -step, ArrowRight: step };
  if (!(e.key in by)) return;
  e.preventDefault();
  setPaletteWidth(state.paletteWidth + by[e.key]);
  saveSettings();
});

// Switching tabs changes the window's width only once Figma has resized it: lay the picker out again then.
window.addEventListener('resize', () => {
  placeHandles();
  scheduleRender();
});

// Redraw at the new resolution when the window moves to a screen with another pixel density.
function watchPixelRatio() {
  matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`).addEventListener(
    'change',
    () => {
      placeHandles();
      scheduleRender();
      watchPixelRatio();
    },
    { once: true },
  );
}
watchPixelRatio();

paletteView.render(palette);
refresh();
post({ type: 'ready' });
