# mHSL Colour Picker for Figma

![mHSL Colour Picker](assets/mHSL-hero.png)

A colour picker and palette maker for Figma, in the mHSL colour space. 

Palettes made with mHSL look even. Steps in lightness and hue look like equal steps, a blend between two vivid colours stays vivid, and tints and shades keep their colour as they get lighter or darker.

## What is mHSL?

mHSL (modulated HSL) is a perceptual colour space. In addition to the common HSL inputs, it has three adjustable weights for the perceptual qualities hue, chroma and lightness. mHSL lets you choose the balance between uniformity and reach. Depending on the weights, it gives up gamut reach in favour of perceptual uniformity. Read more in the [mHSL documentation](https://github.com/domizai/mpcs), or try it on [mhsl.space](https://mhsl.space).

## Plugin features

Pick colours in mHSL and apply them to the fill or stroke of the selected layers. Beyond that, the plugin:

- creates colour styles and variables;
- makes palettes: two or more colours blended in even steps, each with its tints and shades, shown as a matrix;
- exports a palette as colour variables, colour styles or a frame of swatches on the canvas;
- supports Display P3.

## Privacy

The plugin has no network access and sends nothing anywhere. It stores:

- its settings (the last colour, the weights, the view) in Figma's storage for plugins, on your computer;
- the mHSL coordinates of the colours it applies on the layers, and the palette in the document, as plugin data.

## Development

You need Node.js and the Figma desktop app.

```bash
npm install
```

```bash
npm run build
```

In Figma desktop, choose *Plugins → Development → Import plugin from manifest…* and pick `manifest.json`. While working, `npm run watch` rebuilds on every change; run the plugin again in Figma to see it.

Before committing, `npm run check` typechecks, lints, runs the tests and builds:

```bash
npm run check
```

`npm run harness` serves the project so the plugin's window can run in a browser at <http://localhost:5178/dev/harness.html>, with a stand-in for Figma (selections, dark theme, a Display P3 document). Build first.

### How it's built

- `src/plugin/` runs on Figma's main thread: the selection, paints, undo, styles, variables and the stored palette. Colours pass to and from the window as the document's own values.
- `src/ui/` is the plugin window. Colours come from the mHSL JavaScript module. The fields and sliders are drawn by the mHSL shader with WebGL2, and only redrawn when something they show changes.
- `src/ui/palette.ts` is the palette maths, the same as mhsl.space's, computed in the document's gamut.
- `build.mjs` bundles both with esbuild and inlines the window into `dist/ui.html`, since Figma loads it as a single HTML file.
- `test/` tests the palette maths and the main thread, against a stand-in for Figma's plugin API.

### The mHSL library

`vendor/mhsl/` holds the JavaScript module and the GLSL shaders of mHSL, for sRGB and Display P3, from [domizai/mpcs](https://github.com/domizai/mpcs) at the commit in `vendor/mhsl/COMMIT`. To update them, copy the same files from a newer commit, update `COMMIT` and run `npm run check`.

## Credits

mHSL and this plugin are by [domizai](https://domizai.ch). The mHSL library is published under the MIT licence; see `vendor/mhsl/LICENSE.txt`.
