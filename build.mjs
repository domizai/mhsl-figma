// Builds the plugin into dist/: code.js for Figma's main thread, and ui.html with the UI's script and styles
// inlined, since Figma loads the UI as a single HTML string. `node build.mjs --watch` rebuilds on every change.
import * as esbuild from 'esbuild';
import { mkdir, readFile, writeFile } from 'node:fs/promises';
import { watch as watchFile } from 'node:fs';

const { version } = JSON.parse(await readFile('package.json', 'utf8'));

const watch = process.argv.includes('--watch');
const minify = !watch;

await mkdir('dist', { recursive: true });

const UI_TEMPLATE = 'src/ui/ui.html';
const UI_STYLES = 'src/ui/style.css';

// Writes dist/ui.html from the template, the styles and the bundled script.
const inlineUi = {
  name: 'inline-ui',
  setup(build) {
    build.onEnd(async (result) => {
      if (result.errors.length > 0) return;
      const js = result.outputFiles.find((f) => f.path.endsWith('.js')).text;
      const [template, css] = await Promise.all([readFile(UI_TEMPLATE, 'utf8'), readFile(UI_STYLES, 'utf8')]);
      const html = template
        .replace('/* STYLES */', () => css)
        .replace('/* SCRIPT */', () => js.replace(/<\/script/gi, '<\\/script'));
      await writeFile('dist/ui.html', html);
      console.log(`dist/ui.html  ${(html.length / 1024).toFixed(0)} kB`);
    });
  },
};

const plugin = {
  entryPoints: ['src/plugin/code.ts'],
  bundle: true,
  format: 'iife',
  // Figma's main thread runs in its own sandbox; stay conservative with syntax there.
  target: 'es2017',
  outfile: 'dist/code.js',
  minify,
  logLevel: 'info',
};

const ui = {
  entryPoints: ['src/ui/main.ts'],
  bundle: true,
  format: 'iife',
  target: 'es2020',
  outfile: 'dist/ui.js',
  write: false,
  minify,
  loader: { '.glsl': 'text' },
  define: { __VERSION__: JSON.stringify(version) },
  plugins: [inlineUi],
  logLevel: 'info',
};

if (watch) {
  const contexts = await Promise.all([esbuild.context(plugin), esbuild.context(ui)]);
  await Promise.all(contexts.map((c) => c.watch()));
  // The template and the styles aren't imported by the script, so esbuild doesn't watch them.
  for (const file of [UI_TEMPLATE, UI_STYLES]) watchFile(file, () => contexts[1].rebuild().catch(() => {}));
} else {
  await Promise.all([esbuild.build(plugin), esbuild.build(ui)]);
}
