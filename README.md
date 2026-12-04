# mHSL Colour Picker for Figma

A colour picker for [mHSL](https://github.com/domizai/mpcs), the HSL-like colour space with perceptual hue and lightness and adjustable saturation. The layout follows the mini picker on [mhsl.space](https://mhsl.space): a hue–lightness field, or a saturation–lightness field next to a hue–saturation disc; H, S and L sliders; and the weights triangle. It's styled like Figma's own panels and follows Figma's light and dark theme.

What it does:

- Colours the fill or stroke of the selected layers as you drag, with one undo step per drag or edit.
- Shows the colour of the selection when it changes, including changes made in Figma's own panel.
- Stores the mHSL coordinates and weights on each layer it colours, so selecting the layer again restores the sliders exactly.
- Creates colour styles (named `mHSL/…` by default) and colour variables (in a collection called `mHSL`).
- Copies the colour as hex, CSS `rgb()` or mHSL code for the JS module.
- Has an eyedropper where the browser supports the EyeDropper API.

The **Palette** tab makes palettes the way mhsl.space does: two or more colours blended in even steps, each with its tints and shades, shown as the same matrix.

- Click a colour to edit it in the picker (Done or Escape goes back; layers aren't touched meanwhile). The + tile adds the picker's colour. Drag a colour, or press Alt and an arrow key, to move it; the cross or Delete removes it.
- Click a swatch in the matrix to copy its hex code.
- *Create variables* puts the matrix into a collection called `mHSL palette`, one group per blended colour (`01/base`, `01/dark-1`, `01/light-1`, as in the site's exports). *Create styles* does the same under `mHSL palette/…`. Exporting again updates these by name.
- *Add to canvas* places the matrix as a frame of named swatches, bound to the palette's variables if they exist.
- The palette is stored in the document, so it stays with the file.

Drag the grip in the bottom-right corner to make the Palette tab wider or narrower (360–1200 px); the matrix grows with it and the width is remembered. The ⓘ button in the tab bar opens a short text about mHSL, the weights and the palette, with links to mhsl.space, the GitHub repository and the author. The plugin menu has *Colour picker* and *Palette*, each opening on its tab.

## Setup

Needs Node.js and the Figma desktop app.

```bash
npm install
```

```bash
npm run build
```

In Figma: *Plugins → Development → Import plugin from manifest…* and choose `manifest.json`. While working on it, `npm run watch` rebuilds on every change; rerun the plugin in Figma to pick it up.

`npm run check` typechecks, lints, runs the tests and builds. `npm test` runs the palette tests of mhsl.space against the plugin's port, and tests the main thread (`src/plugin`) against a mock of Figma's API.

## Trying the UI in a browser

`dev/harness.html` runs the built UI outside Figma, with a mock of the main thread (selections, applying colours, the dark theme).

```bash
npm run harness
```

Then open <http://localhost:5178/dev/harness.html>.

## How it's built

- `src/plugin/` runs on Figma's main thread: selection, paints, undo, styles, variables, settings. It knows nothing about mHSL; colours pass between it and the UI as the document's own values.
- `src/ui/` is the plugin window. Colours come from the mHSL JS module; the fields and sliders are drawn by the mHSL shader on WebGL2. A canvas is redrawn only when something it shows changes, and fields render at half resolution during a drag and catch up when it ends. Until the shader has compiled (or where WebGL2 is missing), the JS module draws instead.
- `src/ui/palette.ts` is the palette maths, ported from `site/src/palette.js` and `site/components/palette-matrix.js` in mpcs. `src/ui/palette-view.ts` is the Palette tab, `src/plugin/palette.ts` stores and exports the palette.
- `src/shared/messages.ts` defines the messages between the two.
- `build.mjs` bundles both with esbuild and inlines the UI into `dist/ui.html`, since Figma loads the UI as a single HTML string and the plugin has no network access.

**The picked paint.** The picker works on the topmost visible paint of the fill or stroke if it is solid. A layer without paints gets a new solid paint. A layer whose top paint is a gradient, image or video is left alone. Text with several fills keeps its runs and gets the colour in each.

**Colour profile.** The picker works in the document's gamut: in an sRGB (or legacy) document S = 1 is the edge of sRGB, in a Display P3 document the edge of Display P3, with `mhsl-p3.js` and `mhsl-p3.glsl`. The tab bar says which ("sRGB mode", "P3 mode"). RGB and Hex show the document's values, as Figma's colour panel does, and the plugin writes them unchanged; in P3, copying RGB gives CSS `color(display-p3 …)`. A P3 colour outside sRGB gets a note with how sRGB screens show it. The fields are drawn in Display P3 there, so P3 colours show on P3 screens. Palettes are computed in the document's gamut too; a palette made in the other gamut comes over at the same colours. Coordinates stored on layers and palette colours record their gamut, and count only in it.

## The mHSL library

`vendor/mhsl/` holds `mhsl.js`, `mhsl-table.js`, `mhsl.d.ts` and `mhsl.glsl` from [domizai/mpcs](https://github.com/domizai/mpcs), MIT licence, at the commit in `vendor/mhsl/COMMIT`. To update, copy the same files from a newer commit and update `COMMIT`.

## Before publishing to the Figma Community

- Icon: `assets/icon-128.png`, the hue–saturation disc at L 50 with weights (1, 1, 0), like the favicon of mhsl.space. `node dev/make-icon.mjs 128 > assets/icon-128.png` renders it again. Figma shows it once the plugin is published; while it's a development plugin, Figma shows its own `</>` icon.
- Thumbnail (1920 × 1080 px), name, tagline, description, category and a support contact.
- Two-factor authentication on the publishing account; Figma reviews the plugin before it is listed.
- Network access is `none`, which the listing shows. The plugin stores settings in Figma's client storage and coordinates in the document's plugin data, and sends nothing anywhere.
