// Drawing the fields and sliders, in the document's gamut: the shader from mhsl.glsl or mhsl-p3.glsl does it on the
// GPU. Compiling it takes a moment, so the JS module draws in the meantime, and wherever WebGL2 is missing. Either
// way a canvas is only drawn when asked to: the scheduler in main.ts redraws a canvas only when something it shows
// has changed. In Display P3 the canvases are Display P3 too, so P3 colours show on P3 screens.

import glslSrgb from '../../vendor/mhsl/mhsl.glsl';
import glslP3 from '../../vendor/mhsl/mhsl-p3.glsl';
import { toChannels } from '../../vendor/mhsl/mhsl.js';
import type { GamutName, Hsl, Weights } from '../shared/messages';
import { GAMUTS } from './gamut';
import { hslAt, isSlider, type Kind } from './geometry';

const SHADERS: Record<GamutName, string> = { srgb: glslSrgb, 'display-p3': glslP3 };
const SPACES: Record<GamutName, PredefinedColorSpace> = { srgb: 'srgb', 'display-p3': 'display-p3' };

export interface Renderer {
  readonly name: string;
  /** Draws into the canvas at its full size. scale < 1 renders fewer pixels and scales them up. */
  draw(kind: Kind, canvas: HTMLCanvasElement, hsl: Hsl, weights: Weights, scale: number): void;
}

const MODES: Record<Kind, number> = { hl: 0, sl: 1, hs: 2, h: 3, s: 4, l: 5 };

// Sliders change along one axis only, so one row of pixels is enough.
function renderSize(kind: Kind, canvas: HTMLCanvasElement, scale: number): [number, number] {
  const w = Math.max(1, Math.round(canvas.width * scale));
  const h = isSlider(kind) ? 1 : Math.max(1, Math.round(canvas.height * scale));
  return [w, h];
}

// A slider's single row is stretched without smoothing: smoothing would blend in the pixels around the row and
// shade the top and bottom of the track.
// A canvas's colour space is fixed when its context is first made: main.ts gives each gamut fresh canvases.
function blit(source: CanvasImageSource, sy: number, w: number, h: number, canvas: HTMLCanvasElement, smooth: boolean, space: PredefinedColorSpace) {
  const ctx = canvas.getContext('2d', { colorSpace: space });
  if (!ctx) return;
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.imageSmoothingEnabled = smooth;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(source, 0, sy, w, h, 0, 0, canvas.width, canvas.height);
}

// --- JS ---------------------------------------------------------------------------------------------------------

export class JsRenderer implements Renderer {
  readonly name: string;
  private scratch = document.createElement('canvas');
  private space: PredefinedColorSpace;
  private options: { gamut: (typeof GAMUTS)[GamutName] };

  constructor(gamut: GamutName) {
    this.name = `js ${gamut}`;
    this.space = SPACES[gamut];
    this.options = { gamut: GAMUTS[gamut] };
  }

  draw(kind: Kind, canvas: HTMLCanvasElement, hsl: Hsl, weights: Weights, scale: number) {
    const [w, h] = renderSize(kind, canvas, scale);
    this.scratch.width = w;
    this.scratch.height = h;
    const ctx = this.scratch.getContext('2d', { colorSpace: this.space });
    if (!ctx) return;
    const image = ctx.createImageData(w, h, { colorSpace: this.space });
    const data = image.data;
    for (let y = 0; y < h; y++) {
      const v = h > 1 ? 1 - y / (h - 1) : 0;
      for (let x = 0; x < w; x++) {
        const u = w > 1 ? x / (w - 1) : 0;
        let alpha = 1;
        if (kind === 'hs') {
          const r = Math.hypot(u * 2 - 1, v * 2 - 1);
          alpha = Math.min(1, Math.max(0, (1 - r) * w * 0.5 + 0.5));
          if (alpha <= 0) continue;
        }
        const [r, g, b] = toChannels(hslAt(kind, u, v, hsl), weights, this.options);
        const i = (y * w + x) * 4;
        data[i] = r * 255;
        data[i + 1] = g * 255;
        data[i + 2] = b * 255;
        data[i + 3] = alpha * 255;
      }
    }
    ctx.putImageData(image, 0, 0);
    blit(this.scratch, 0, w, h, canvas, !isSlider(kind) || w !== canvas.width, this.space);
  }
}

// --- WebGL2 -----------------------------------------------------------------------------------------------------

const VERTEX = `#version 300 es
// One triangle that covers the viewport.
void main() {
  vec2 p = vec2(float((gl_VertexID << 1) & 2), float(gl_VertexID & 2));
  gl_Position = vec4(p * 2.0 - 1.0, 0.0, 1.0);
}`;

// The shader for a gamut: mhsl.glsl and mhsl-p3.glsl have the same functions, mhslToChannels giving the gamut's
// values.
const fragment = (glsl: string) => `#version 300 es
precision highp float;
precision highp int;

${glsl}

uniform int uMode;      // 0 hue–lightness, 1 saturation–lightness, 2 hue–saturation disc, 3–5 h, s, l slider
uniform vec3 uHsl;      // the current colour, for the coordinates a field doesn't show
uniform vec3 uWeights;
uniform vec2 uSize;     // pixels drawn
out vec4 outColor;

// The same mapping as hslAt() in geometry.ts.
void main() {
  vec2 uv = (gl_FragCoord.xy - 0.5) / max(uSize - 1.0, vec2(1.0));
  vec3 hsl = uHsl;
  float alpha = 1.0;
  if (uMode == 0) {
    hsl.x = uv.x * 360.0;
    hsl.z = uv.y * 100.0;
  } else if (uMode == 1) {
    hsl.y = uv.x;
    hsl.z = uv.y * 100.0;
  } else if (uMode == 2) {
    vec2 p = uv * 2.0 - 1.0;
    float r = length(p);
    hsl.x = mod(degrees(atan(p.y, p.x)) + 360.0, 360.0);
    hsl.y = min(r, 1.0);
    alpha = clamp((1.0 - r) * uSize.x * 0.5 + 0.5, 0.0, 1.0);
  } else if (uMode == 3) {
    hsl.x = uv.x * 360.0;
  } else if (uMode == 4) {
    hsl.y = uv.x;
  } else {
    hsl.z = uv.x * 100.0;
  }
  vec3 rgb = alpha > 0.0 ? mhslToChannels(hsl, uWeights) : vec3(0.0);
  outColor = vec4(rgb * alpha, alpha);
}`;

type Uniforms = { mode: WebGLUniformLocation | null; hsl: WebGLUniformLocation | null; weights: WebGLUniformLocation | null; size: WebGLUniformLocation | null };

export class GlRenderer implements Renderer {
  readonly name: string;
  /** The shader has compiled and can draw. */
  ready = false;
  /** Called when the shader becomes ready, or stops being ready (context lost). */
  onChange: () => void = () => {};

  private canvas = document.createElement('canvas');
  private gl: WebGL2RenderingContext | null;
  private program: WebGLProgram | null = null;
  private uniforms: Uniforms | null = null;
  private source: string;
  private space: PredefinedColorSpace;

  constructor(gamut: GamutName) {
    this.name = `gl ${gamut}`;
    this.source = fragment(SHADERS[gamut]);
    this.space = SPACES[gamut];
    this.canvas.width = this.canvas.height = 1;
    this.gl = this.canvas.getContext('webgl2', { alpha: true, premultipliedAlpha: true, antialias: false, depth: false, stencil: false });
    if (!this.gl) return;
    // The drawing buffer holds the gamut's values, tagged with its colour space.
    if ('drawingBufferColorSpace' in this.gl) this.gl.drawingBufferColorSpace = this.space;
    this.canvas.addEventListener('webglcontextlost', (e) => {
      e.preventDefault();
      this.ready = false;
      this.onChange();
    });
    this.canvas.addEventListener('webglcontextrestored', () => this.compile());
    this.compile();
  }

  private compile() {
    const gl = this.gl;
    if (!gl) return;
    const shader = (type: number, source: string) => {
      const s = gl.createShader(type);
      if (!s) throw new Error('WebGL: no shader');
      gl.shaderSource(s, source);
      gl.compileShader(s);
      return s;
    };
    const program = gl.createProgram();
    const vs = shader(gl.VERTEX_SHADER, VERTEX);
    const fs = shader(gl.FRAGMENT_SHADER, this.source);
    gl.attachShader(program, vs);
    gl.attachShader(program, fs);
    gl.linkProgram(program);

    const finish = () => {
      if (!gl.getProgramParameter(program, gl.LINK_STATUS)) {
        console.error('mHSL shader:', gl.getShaderInfoLog(fs) || gl.getProgramInfoLog(program));
        return;
      }
      this.program = program;
      this.uniforms = {
        mode: gl.getUniformLocation(program, 'uMode'),
        hsl: gl.getUniformLocation(program, 'uHsl'),
        weights: gl.getUniformLocation(program, 'uWeights'),
        size: gl.getUniformLocation(program, 'uSize'),
      };
      this.ready = true;
      this.onChange();
    };

    // Compile in the background where the browser can, so the UI stays responsive meanwhile.
    const parallel = gl.getExtension('KHR_parallel_shader_compile');
    if (parallel) {
      const poll = () => (gl.getProgramParameter(program, parallel.COMPLETION_STATUS_KHR) ? finish() : setTimeout(poll, 30));
      poll();
    } else {
      setTimeout(finish, 50);
    }
  }

  draw(kind: Kind, canvas: HTMLCanvasElement, hsl: Hsl, weights: Weights, scale: number) {
    const gl = this.gl;
    const u = this.uniforms;
    if (!gl || !u || !this.ready) return;
    const [w, h] = renderSize(kind, canvas, scale);
    if (this.canvas.width < w || this.canvas.height < h) {
      this.canvas.width = Math.max(this.canvas.width, w);
      this.canvas.height = Math.max(this.canvas.height, h);
    }
    gl.viewport(0, 0, w, h);
    gl.useProgram(this.program);
    gl.uniform1i(u.mode, MODES[kind]);
    gl.uniform3f(u.hsl, hsl.h, hsl.s, hsl.l);
    gl.uniform3f(u.weights, weights[0], weights[1], weights[2]);
    gl.uniform2f(u.size, w, h);
    gl.clearColor(0, 0, 0, 0);
    gl.clear(gl.COLOR_BUFFER_BIT);
    gl.drawArrays(gl.TRIANGLES, 0, 3);
    // The viewport sits at the bottom left of the WebGL canvas, which is the bottom of the image.
    blit(this.canvas, this.canvas.height - h, w, h, canvas, !isSlider(kind) || w !== canvas.width, this.space);
  }
}
