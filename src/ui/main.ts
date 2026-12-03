// The plugin's UI: state, controls and messages to Figma's main thread. All mHSL maths happens here, with the
// JS module for exact colours and the GLSL shader for drawing.

import { decode, fromLinear, normaliseWeights, parseSrgb, to8bit, toHex, toSrgb } from '../../vendor/mhsl/mhsl.js';
import type { Coords, FieldMode, Hsl, Rgb, SelectionInfo, Settings, Target, ToPlugin, ToUi, Weights } from '../shared/messages';
import { dependsOn, hslAt, isSlider, pointOf, type Kind } from './geometry';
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
};
let srgb: Rgb = toSrgb(state.hsl, state.weights);
let selection: SelectionInfo | null = null;
/** A warning for the status line, cleared by the next edit. */
let note: string | null = null;
let dragging = false;
/** Edited since the last commit. */
let dirty = false;

const coords = (): Coords => ({ ...state.hsl, w: state.weights });
const canApply = () => !!selection && selection.eligible > selection.blocked;

// --- views: the fields and sliders ------------------------------------------------------------------------------

/** shown: what the canvas shows; scale: the resolution it was drawn at. */
type View = { kind: Kind; el: HTMLElement; canvas: HTMLCanvasElement; handle: HTMLElement; shown: string; scale: number };

const views: View[] = (['hl', 'sl', 'hs', 'h', 's', 'l'] as Kind[]).map((kind) => {
  const el = document.querySelector(`[data-kind="${kind}"]`) as HTMLElement;
  return { kind, el, canvas: el.querySelector('canvas')!, handle: el.querySelector('.handle') as HTMLElement, shown: '', scale: 0 };
});

const gl = new GlRenderer();
const js = new JsRenderer();
gl.onChange = () => scheduleRender();

let renderFrame = 0;
function scheduleRender() {
  if (!renderFrame) renderFrame = requestAnimationFrame(render);
}

// Draws only what changed: each canvas remembers what it shows, and is redrawn only when a coordinate it shows
// across, the weights, its size or the renderer change. While dragging, fields that do change render at half
// resolution, and catch up when the drag ends.
function render() {
  renderFrame = 0;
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

const rgb8 = () => to8bit(srgb);
const hex = () => toHex(srgb).slice(1).toUpperCase();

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
      setFromSrgb(next, commit);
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
  if (rgb) setFromSrgb(rgb, true);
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
  post({ type: 'apply', target: state.target, srgb, opacity: state.opacity, coords: coords(), commit });
}

/** Ends an edit: one undo step in Figma, the coordinates stored on the layers, the settings saved. */
function commitEdit() {
  if (!dirty) return;
  dirty = false;
  if (applyFrame) {
    cancelAnimationFrame(applyFrame);
    applyFrame = 0;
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

/** The coordinates of an sRGB colour under the current weights, with a note if they can't reach it. */
function hslOfSrgb(rgb: Rgb): { hsl: Hsl; note: string | null } {
  const raw = fromLinear(rgb.map(decode) as Rgb, state.weights, { clamp: false });
  const outside = rgb.some((c) => c < -1e-4 || c > 1 + 1e-4);
  const reachable = raw.s <= 1 + 1e-6;
  const s = reachable ? clamp(raw.s, 0, 1) : 1;
  let hsl: Hsl = { h: raw.h, s, l: raw.l };
  // Greys have no hue, and black and white no saturation either: keep the current ones.
  if (raw.l <= 1e-3 || raw.l >= 100 - 1e-3) hsl = { h: state.hsl.h, s: state.hsl.s, l: raw.l };
  else if (s <= 1e-6) hsl = { h: state.hsl.h, s: 0, l: raw.l };
  const text = outside
    ? 'This colour lies outside sRGB. The picker shows the most colourful one it reaches at the same hue and lightness.'
    : reachable
      ? null
      : `Weights ${weightsText()} don’t reach this colour, so the picker shows it at S 100 %. Weights 0, 1, 0 reach every colour.`;
  return { hsl, note: text };
}

function setFromSrgb(rgb: Rgb, commit: boolean) {
  const result = hslOfSrgb(rgb);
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
  srgb = toSrgb(state.hsl, state.weights);
  document.documentElement.style.setProperty('--colour', toHex(srgb));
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
  if (note) {
    el.textContent = note;
    return;
  }
  const s = selection;
  const paint = state.target;
  if (!s || s.count === 0) {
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
  note = null;
  const c = info.colour;
  if (c && !dragging) {
    if (c.coords && validWeights(c.coords.w)) {
      state.hsl = { h: c.coords.h, s: c.coords.s, l: c.coords.l };
      state.weights = normaliseWeights(c.coords.w);
    } else {
      const result = hslOfSrgb(c.srgb);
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
  const { hsl, weights, opacity, mode, target } = settings;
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
    const { hsl, weights, opacity, mode, target } = state;
    post({ type: 'settings', settings: { hsl, weights, opacity, mode, target } });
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
    v.el.setPointerCapture(e.pointerId);
    const rect = v.el.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      const u = (ev.clientX - rect.left) / rect.width;
      const w = 1 - (ev.clientY - rect.top) / rect.height;
      edit({ hsl: hslAt(v.kind, u, w, state.hsl) }, false);
    };
    const end = () => {
      v.el.removeEventListener('pointermove', move);
      v.el.removeEventListener('pointerup', end);
      v.el.removeEventListener('pointercancel', end);
      dragging = false;
      commitEdit();
      scheduleRender();
    };
    v.el.addEventListener('pointermove', move);
    v.el.addEventListener('pointerup', end);
    v.el.addEventListener('pointercancel', end);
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
  void copy(`mhsl({ h: ${num(h, 1)}, s: ${num(s, 3)}, l: ${num(l, 1)} }, [${w}])`);
});
byId('copy-rgb').addEventListener('click', () => {
  const a = alpha();
  void copy(`rgb(${rgb8().join(' ')}${a === null ? '' : ` / ${Math.round(a * 100)}%`})`);
});
byId('copy-hex').addEventListener('click', () => {
  const a = alpha();
  const aa = a === null ? '' : Math.round(a * 255).toString(16).padStart(2, '0').toUpperCase();
  void copy(`#${hex()}${aa}`);
});

const eyedropper = byId<HTMLButtonElement>('eyedropper');
if ('EyeDropper' in window) {
  eyedropper.hidden = false;
  eyedropper.addEventListener('click', async () => {
    try {
      const { sRGBHex } = await new EyeDropper().open();
      const rgb = parseSrgb(sRGBHex) as Rgb | null;
      if (rgb) setFromSrgb(rgb, true);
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
  post({ type, name, srgb, opacity: state.opacity, coords: coords() });
  nameInput.value = '';
}
byId('create-style').addEventListener('click', () => create('create-style'));
byId('create-variable').addEventListener('click', () => create('create-variable'));

// --- Figma ------------------------------------------------------------------------------------------------------

window.addEventListener('message', (e: MessageEvent) => {
  const msg = (e.data as { pluginMessage?: ToUi } | null)?.pluginMessage;
  if (!msg) return;
  if (msg.type === 'init') {
    restore(msg.settings);
    load(msg.selection);
  } else if (msg.type === 'selection') {
    load(msg.selection);
  }
});

// Figma sizes the window; follow the content's height.
const picker = byId('picker');
new ResizeObserver(() => post({ type: 'resize', height: picker.getBoundingClientRect().height })).observe(picker);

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

refresh();
post({ type: 'ready' });
