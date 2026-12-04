// The Palette tab: the palette's colours as swatches (click to edit, drag or Alt and an arrow key to move, the
// cross to remove, the plus tile to add), its settings, and the matrix of blended colours with their tints and
// shades, as on mhsl.space. A click on a matrix swatch copies its hex code.

import { fromChannels, toHex } from '../../vendor/mhsl/mhsl.js';
import type { Palette, PaletteExport, PaletteSwatch } from '../shared/messages';
import { trackPointer } from './drag';
import { cssColour, gamut, inGamut } from './gamut';
import { blendPalette, matrixOf, MAX_STEPS, MAX_TONES } from './palette';

type Hooks = {
  change(palette: Palette): void;
  edit(index: number): void;
  add(): void;
  copy(text: string): void;
  export(kind: PaletteExport, swatches: PaletteSwatch[], columns: number, rows: number): void;
};

const DRAG_THRESHOLD = 4;
const GAP = 2;
const PADDING = 24;
const MAX_CELL = 40;
const clamp = (x: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, x));

export function setupPaletteView(root: HTMLElement, hooks: Hooks) {
  const stopsEl = root.querySelector('#stops') as HTMLElement;
  const matrixEl = root.querySelector('#matrix') as HTMLElement;
  const info = root.querySelector('#matrix-info') as HTMLElement;
  const stepsInput = root.querySelector('#in-steps') as HTMLInputElement;
  const tonesInput = root.querySelector('#in-tones') as HTMLInputElement;
  const longHueInput = root.querySelector('#in-long-hue') as HTMLInputElement;

  let palette: Palette;
  let swatches: PaletteSwatch[] = [];
  let size = { columns: 0, rows: 0 };
  /** The window's width; the matrix fills it, less the padding. */
  let windowWidth = 480;

  const change = (changes: Partial<Palette>) => hooks.change({ ...palette, ...changes });

  // --- the colours ---

  function move(from: number, to: number) {
    if (to < 0 || to >= palette.stops.length || to === from) return;
    const stops = [...palette.stops];
    const [moved] = stops.splice(from, 1);
    stops.splice(to, 0, moved);
    change({ stops });
  }

  function remove(i: number) {
    if (palette.stops.length <= 2) return;
    change({ stops: palette.stops.filter((_, k) => k !== i) });
  }

  function stopTile(i: number) {
    const rgb = palette.stops[i].rgb;
    const hex = toHex(rgb).toUpperCase();
    const tile = document.createElement('div');
    tile.className = 'stop';
    tile.setAttribute('role', 'listitem');
    tile.tabIndex = 0;
    tile.title = `${hex}. Click to edit, drag to move.`;
    tile.setAttribute('aria-label', `Colour ${i + 1}, ${hex}. Enter edits it, Alt and an arrow key move it, Delete removes it.`);
    tile.innerHTML = `<span class="stop-swatch" style="background:${cssColour(rgb)}"></span><span class="stop-hex">${hex.slice(1)}</span>`;
    if (palette.stops.length > 2) {
      const bin = document.createElement('button');
      bin.type = 'button';
      bin.className = 'stop-remove';
      bin.title = 'Remove';
      bin.setAttribute('aria-label', `Remove colour ${i + 1}`);
      bin.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M5 5l6 6M11 5l-6 6"/></svg>';
      bin.addEventListener('pointerdown', (e) => e.stopPropagation());
      bin.addEventListener('click', () => remove(i));
      tile.append(bin);
    }
    tile.addEventListener('keydown', (e) => {
      if (e.target !== tile) return;
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        hooks.edit(i);
      } else if (e.altKey && (e.key === 'ArrowLeft' || e.key === 'ArrowRight')) {
        e.preventDefault();
        const to = i + (e.key === 'ArrowLeft' ? -1 : 1);
        move(i, to);
        (stopsEl.children[to] as HTMLElement | undefined)?.focus();
      } else if (e.key === 'Delete' || e.key === 'Backspace') {
        e.preventDefault();
        remove(i);
      }
    });
    enableDrag(tile, i);
    return tile;
  }

  // Pointer events rather than native drag and drop, so a click without moving still edits the colour.
  function enableDrag(tile: HTMLElement, from: number) {
    tile.addEventListener('pointerdown', (e) => {
      if (e.button !== 0) return;
      const x0 = e.clientX;
      const y0 = e.clientY;
      let dragging = false;
      let to = from;
      const tiles = [...stopsEl.querySelectorAll<HTMLElement>('.stop')];
      const centres = tiles.map((t) => {
        const r = t.getBoundingClientRect();
        return [r.left + r.width / 2, r.top + r.height / 2];
      });
      const moveTo = (ev: PointerEvent) => {
        const dx = ev.clientX - x0;
        const dy = ev.clientY - y0;
        if (!dragging && Math.hypot(dx, dy) < DRAG_THRESHOLD) return;
        dragging = true;
        tile.classList.add('dragging');
        tile.style.transform = `translate(${dx}px, ${dy}px)`;
        // The slot whose centre is nearest the pointer.
        to = centres.reduce((best, c, k) => (Math.hypot(c[0] - ev.clientX, c[1] - ev.clientY) < Math.hypot(centres[best][0] - ev.clientX, centres[best][1] - ev.clientY) ? k : best), 0);
        tiles.forEach((t, k) => t.classList.toggle('drop-before', k === to && to < from));
        tiles.forEach((t, k) => t.classList.toggle('drop-after', k === to && to > from));
      };
      // Dropped where the pointer was let go, even outside the window; a cancelled drag puts the colour back. A
      // click without moving edits the colour.
      trackPointer(tile, e, moveTo, (how) => {
        tile.classList.remove('dragging');
        tile.style.transform = '';
        tiles.forEach((t) => t.classList.remove('drop-before', 'drop-after'));
        if (dragging && how !== 'cancel') move(from, to);
        else if (!dragging && how === 'up') hooks.edit(from);
      });
    });
  }

  function renderStops() {
    const plus = document.createElement('button');
    plus.type = 'button';
    plus.className = 'stop-add';
    plus.title = 'Add the picker’s colour';
    plus.setAttribute('aria-label', 'Add the picker’s colour to the palette');
    plus.innerHTML = '<svg viewBox="0 0 16 16" aria-hidden="true"><path d="M8 3v10M3 8h10"/></svg>';
    plus.addEventListener('click', () => hooks.add());
    stopsEl.replaceChildren(...palette.stops.map((_, i) => stopTile(i)), plus);
  }

  // --- the settings ---

  function numberSetting(input: HTMLInputElement, key: 'steps' | 'tones', fit: (x: number) => number) {
    const set = (x: number) => {
      const v = fit(x);
      if (v !== palette[key]) change({ [key]: v });
      input.value = String(palette[key]);
    };
    input.addEventListener('focus', () => input.select());
    input.addEventListener('keydown', (e) => {
      if (e.key === 'Enter') input.blur();
      else if (e.key === 'Escape') {
        input.value = String(palette[key]);
        input.blur();
      } else if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
        e.preventDefault();
        set(palette[key] + (e.key === 'ArrowUp' ? 1 : -1) * (e.shiftKey ? 10 : 1));
        input.select();
      }
    });
    input.addEventListener('change', () => {
      const x = parseFloat(input.value);
      if (Number.isFinite(x)) set(x);
      else input.value = String(palette[key]);
    });
  }
  numberSetting(stepsInput, 'steps', (x) => clamp(Math.round(x), Math.max(2, palette.stops.length), MAX_STEPS));
  numberSetting(tonesInput, 'tones', (x) => clamp(Math.round(x), 0, MAX_TONES));
  longHueInput.addEventListener('change', () => change({ longHue: longHueInput.checked }));

  // --- the matrix ---

  function showInfo(s: PaletteSwatch | null) {
    info.classList.toggle('active', !!s);
    (info.querySelector('.info-swatch') as HTMLElement).style.background = s ? cssColour(s.rgb) : '';
    (info.querySelector('.info-name') as HTMLElement).textContent = s ? s.name : '';
    (info.querySelector('.info-hex') as HTMLElement).textContent = s ? s.hex.toUpperCase() : '';
  }

  function renderMatrix() {
    // In the document's gamut: hex codes and exports are its values, as in Figma's colour panel.
    const rows = blendPalette({ ...palette, stops: palette.stops.map((s) => s.rgb) }, gamut());
    showInfo(null);
    if (!rows) {
      swatches = [];
      size = { columns: 0, rows: 0 };
      matrixEl.replaceChildren();
      return;
    }
    const m = matrixOf(rows);
    size = { columns: m.columns, rows: m.rows };
    swatches = m.cells.map((c) => ({
      name: c.name,
      rgb: c.rgb,
      hex: toHex(c.rgb),
      dark: fromChannels(c.rgb, [0, 1, 0], inGamut()).l < 55,
      column: c.column,
      row: c.row,
    }));
    // As large as the width allows, between 8 and 28 pixels; past that the matrix scrolls.
    const width = windowWidth - PADDING;
    const cell = clamp(Math.floor((width - (m.columns - 1) * GAP) / m.columns), 8, MAX_CELL);
    matrixEl.style.setProperty('--cell', `${cell}px`);
    matrixEl.style.setProperty('--columns', String(m.columns));
    matrixEl.style.setProperty('--rows', String(m.rows));
    matrixEl.replaceChildren(
      ...swatches.map((s) => {
        const b = document.createElement('button');
        b.type = 'button';
        b.className = 'matrix-cell';
        b.style.background = cssColour(s.rgb);
        b.style.gridColumn = String(s.column);
        b.style.gridRow = String(s.row);
        b.setAttribute('aria-label', `${s.name}, ${s.hex.toUpperCase()}. Click to copy.`);
        b.addEventListener('click', () => hooks.copy(s.hex.toUpperCase()));
        b.addEventListener('pointerenter', () => showInfo(s));
        b.addEventListener('focus', () => showInfo(s));
        b.addEventListener('pointerleave', () => showInfo(null));
        b.addEventListener('blur', () => showInfo(null));
        return b;
      }),
    );
  }

  for (const b of root.querySelectorAll<HTMLElement>('[data-export]')) {
    b.addEventListener('click', () => {
      if (swatches.length > 0) hooks.export(b.dataset.export as PaletteExport, swatches, size.columns, size.rows);
    });
  }

  return {
    /** Sizes the matrix for a new window width; it is only redrawn if its swatches change size. */
    setWidth(width: number) {
      windowWidth = width;
      if (size.columns === 0) return;
      const cell = clamp(Math.floor((width - PADDING - (size.columns - 1) * GAP) / size.columns), 8, MAX_CELL);
      matrixEl.style.setProperty('--cell', `${cell}px`);
    },
    render(next: Palette) {
      palette = next;
      renderStops();
      if (document.activeElement !== stepsInput) stepsInput.value = String(palette.steps);
      if (document.activeElement !== tonesInput) tonesInput.value = String(palette.tones);
      longHueInput.checked = palette.longHue;
      renderMatrix();
    },
  };
}
