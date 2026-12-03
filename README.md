# mHSL Colour Picker for Figma

A colour picker for [mHSL](https://github.com/domizai/mpcs), the HSL-like colour space with perceptual hue and lightness and adjustable saturation. The layout follows the mini picker on [mhsl.space](https://mhsl.space): a hue–lightness field, or a saturation–lightness field next to a hue–saturation disc; H, S and L sliders; and the weights triangle. It's styled like Figma's own panels and follows Figma's light and dark theme.

What it does:

- Colours the fill or stroke of the selected layers as you drag, with one undo step per drag or edit.
- Shows the colour of the selection when it changes, including changes made in Figma's own panel.
- Stores the mHSL coordinates and weights on each layer it colours, so selecting the layer again restores the sliders exactly.
- Creates colour styles (named `mHSL/…` by default) and colour variables (in a collection called `mHSL`).
- Copies the colour as hex, CSS `rgb()` or mHSL code for the JS module.
- Has an eyedropper where the browser supports the EyeDropper API.

## Setup

Needs Node.js and the Figma desktop app.

```bash
npm install
```

```bash
npm run build
```

In Figma: *Plugins → Development → Import plugin from manifest…* and choose `manifest.json`. While working on it, `npm run watch` rebuilds on every change; rerun the plugin in Figma to pick it up.

`npm run check` typechecks, lints and builds.

## Trying the UI in a browser

`dev/harness.html` runs the built UI outside Figma, with a mock of the main thread (selections, applying colours, the dark theme).

```bash
npm run harness
```

Then open <http://localhost:5178/dev/harness.html>.

## How it's built

- `src/plugin/` runs on Figma's main thread: selection, paints, undo, styles, variables, settings. It knows nothing about mHSL and receives plain sRGB from the UI.
- `src/ui/` is the plugin window. Colours come from the mHSL JS module; the fields and sliders are drawn by the mHSL shader on WebGL2. A canvas is redrawn only when something it shows changes, and fields render at half resolution during a drag and catch up when it ends. Until the shader has compiled (or where WebGL2 is missing), the JS module draws instead.
- `src/shared/messages.ts` defines the messages between the two.
- `build.mjs` bundles both with esbuild and inlines the UI into `dist/ui.html`, since Figma loads the UI as a single HTML string and the plugin has no network access.

**The picked paint.** The picker works on the topmost visible paint of the fill or stroke if it is solid. A layer without paints gets a new solid paint. A layer whose top paint is a gradient, image or video is left alone. Text with several fills keeps its runs and gets the colour in each.

**Colour profile.** The picker works in sRGB (S = 1 is the edge of sRGB). In a Display P3 document, colours are converted to P3 values when written and back when read, so they look the same as in an sRGB document.

## The mHSL library

`vendor/mhsl/` holds `mhsl.js`, `mhsl-table.js`, `mhsl.d.ts` and `mhsl.glsl` from [domizai/mpcs](https://github.com/domizai/mpcs), MIT licence, at the commit in `vendor/mhsl/COMMIT`. To update, copy the same files from a newer commit and update `COMMIT`.

## Before publishing to the Figma Community

- Icon (128 × 128 px) and thumbnail (1920 × 1080 px), name, tagline, description, category and a support contact.
- Two-factor authentication on the publishing account; Figma reviews the plugin before it is listed.
- Network access is `none`, which the listing shows. The plugin stores settings in Figma's client storage and coordinates in the document's plugin data, and sends nothing anywhere.
