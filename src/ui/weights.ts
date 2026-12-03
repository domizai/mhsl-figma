// The weights triangle: a point in it is a barycentric coordinate (hue, chroma, lightness). Hue at the top,
// chroma bottom left, lightness bottom right, as in the mini picker on mhsl.space.

import type { Weights } from '../shared/messages';

type Point = [x: number, y: number];

// The box is 72 × 60 CSS pixels (style.css), and the SVG's units are those pixels.
const BOX_W = 72;
const BOX_H = 60;
const SIDE = 46;
const TOP = 12;
const HUE: Point = [BOX_W / 2, TOP];
const CHROMA: Point = [BOX_W / 2 - SIDE / 2, TOP + (SIDE * Math.sqrt(3)) / 2];
const LIGHTNESS: Point = [BOX_W / 2 + SIDE / 2, TOP + (SIDE * Math.sqrt(3)) / 2];

// The settings named in the README of mpcs: corners, edge midpoints and centre. A drag snaps to them, which matters
// because the shader matches the libraries exactly at these hue strengths.
const NAMED: Weights[] = [
  [1, 0, 0],
  [0, 1, 0],
  [0, 0, 1],
  [0.5, 0.5, 0],
  [0, 0.5, 0.5],
  [0.5, 0, 0.5],
  [1 / 3, 1 / 3, 1 / 3],
];
const SNAP = 3;

const sub = (a: Point, b: Point): Point => [a[0] - b[0], a[1] - b[1]];
const dot = (a: Point, b: Point) => a[0] * b[0] + a[1] * b[1];
const dist = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const clamp01 = (x: number) => Math.min(1, Math.max(0, x));

export const pointOfWeights = ([h, c, l]: Weights): Point => [
  h * HUE[0] + c * CHROMA[0] + l * LIGHTNESS[0],
  h * HUE[1] + c * CHROMA[1] + l * LIGHTNESS[1],
];

function barycentric(p: Point): Weights {
  const v0 = sub(CHROMA, HUE);
  const v1 = sub(LIGHTNESS, HUE);
  const v2 = sub(p, HUE);
  const d00 = dot(v0, v0);
  const d01 = dot(v0, v1);
  const d11 = dot(v1, v1);
  const d20 = dot(v2, v0);
  const d21 = dot(v2, v1);
  const den = d00 * d11 - d01 * d01;
  const c = (d11 * d20 - d01 * d21) / den;
  const l = (d00 * d21 - d01 * d20) / den;
  return [1 - c - l, c, l];
}

function closestOnSegment(p: Point, a: Point, b: Point): Point {
  const ab = sub(b, a);
  const t = clamp01(dot(sub(p, a), ab) / dot(ab, ab));
  return [a[0] + ab[0] * t, a[1] + ab[1] * t];
}

function inside(p: Point): Point {
  if (barycentric(p).every((x) => x >= 0)) return p;
  const candidates = [closestOnSegment(p, HUE, CHROMA), closestOnSegment(p, CHROMA, LIGHTNESS), closestOnSegment(p, LIGHTNESS, HUE)];
  return candidates.reduce((best, q) => (dist(q, p) < dist(best, p) ? q : best));
}

export function weightsAt(p: Point, snap: boolean): Weights {
  const q = inside(p);
  if (snap) {
    const named = NAMED.find((w) => dist(pointOfWeights(w), q) < SNAP);
    if (named) return [...named];
  }
  const w = barycentric(q).map((x) => Math.max(0, x));
  const sum = w[0] + w[1] + w[2];
  return [w[0] / sum, w[1] / sum, w[2] / sum];
}

type Hooks = { start(): void; change(weights: Weights): void; end(): void };

export function setupWeights(el: HTMLElement, svg: SVGSVGElement, hooks: Hooks) {
  const pts = (...ps: Point[]) => ps.map((p) => p.join(',')).join(' ');
  const marks = NAMED.slice(3)
    .map((w) => pointOfWeights(w))
    .map(([x, y]) => `<circle class="mark" cx="${x}" cy="${y}" r="1"/>`)
    .join('');
  const label = (text: string, x: number, y: number) =>
    `<text class="corner" x="${x}" y="${y}" text-anchor="middle" dominant-baseline="central">${text}</text>`;
  svg.setAttribute('viewBox', `0 0 ${BOX_W} ${BOX_H}`);
  svg.innerHTML =
    `<polygon class="area" points="${pts(HUE, CHROMA, LIGHTNESS)}"/>` +
    marks +
    label('H', HUE[0], 4) +
    label('C', CHROMA[0] - 7, CHROMA[1] + 3) +
    label('L', LIGHTNESS[0] + 7, LIGHTNESS[1] + 3) +
    `<circle class="dot" r="4"/>`;
  const dotEl = svg.querySelector('.dot') as SVGCircleElement;

  let current: Weights = [0, 1, 0];

  el.addEventListener('pointerdown', (e) => {
    if (e.button !== 0) return;
    el.setPointerCapture(e.pointerId);
    const rect = el.getBoundingClientRect();
    const move = (ev: PointerEvent) => {
      const p: Point = [((ev.clientX - rect.left) / rect.width) * BOX_W, ((ev.clientY - rect.top) / rect.height) * BOX_H];
      hooks.change(weightsAt(p, !ev.altKey));
    };
    const end = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', end);
      el.removeEventListener('pointercancel', end);
      hooks.end();
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', end);
    el.addEventListener('pointercancel', end);
    hooks.start();
    move(e);
  });

  el.addEventListener('keydown', (e) => {
    const step = e.shiftKey ? 6 : 1.5;
    const delta: Record<string, Point> = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
    const d = delta[e.key];
    if (!d) return;
    e.preventDefault();
    const [x, y] = pointOfWeights(current);
    hooks.change(weightsAt([x + d[0], y + d[1]], false));
  });
  el.addEventListener('keyup', (e) => {
    if (e.key.startsWith('Arrow')) hooks.end();
  });

  return {
    update(weights: Weights) {
      current = weights;
      const [x, y] = pointOfWeights(weights);
      dotEl.setAttribute('cx', String(x));
      dotEl.setAttribute('cy', String(y));
      const f = (v: number) => v.toFixed(2);
      el.setAttribute('aria-valuetext', `Hue ${f(weights[0])}, chroma ${f(weights[1])}, lightness ${f(weights[2])}`);
    },
  };
}
