// The GLSL source is bundled as text (see build.mjs).
declare module '*.glsl' {
  const source: string;
  export default source;
}

/** The plugin's version from package.json (build.mjs). */
declare const __VERSION__: string;

// The EyeDropper API (Chromium), not yet in TypeScript's DOM library.
interface EyeDropperResult {
  sRGBHex: string;
}
declare class EyeDropper {
  open(options?: { signal?: AbortSignal }): Promise<EyeDropperResult>;
}
