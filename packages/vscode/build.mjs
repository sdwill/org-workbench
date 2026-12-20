import * as esbuild from 'esbuild';
import fs from 'node:fs';
await import('./manifest.mjs'); await import('./grammar.mjs');
const here = new URL('.', import.meta.url).pathname;
await esbuild.build({ entryPoints: [here + 'src/extension.ts'], bundle: true, platform: 'node', format: 'cjs', target: 'node20', external: ['vscode'], outfile: here + 'dist/extension.js', minify: false, logLevel: 'info' });
// The rendered view runs in a page of its own.
await esbuild.build({ entryPoints: [here + 'webview/main.ts'], bundle: true, platform: 'browser', format: 'iife', target: 'chrome122', outfile: here + 'dist/webview.js', minify: true, legalComments: 'linked', logLevel: 'info' });
await esbuild.build({ entryPoints: [here + 'webview/agenda.ts'], bundle: true, platform: 'browser', format: 'iife', target: 'chrome122', outfile: here + 'dist/agenda.js', minify: !process.env.DEBUG, logLevel: 'info' });
fs.copyFileSync(here + 'webview/style.css', here + 'dist/webview.css');
fs.copyFileSync(here + 'webview/agenda.css', here + 'dist/agenda.css');
fs.copyFileSync(here + '../../node_modules/vscode-oniguruma/release/onig.wasm', here + 'dist/onig.wasm');
const font = here + '../../node_modules/@fontsource-variable/archivo/';
for (const [from, to] of [['normal', 'archivo'], ['italic', 'archivo-italic']]) fs.copyFileSync(`${font}files/archivo-latin-wdth-${from}.woff2`, `${here}dist/${to}.woff2`);
fs.copyFileSync(font + 'LICENSE', here + 'dist/archivo-LICENSE.txt');
// The licences of what is bundled.
const used = ['@codemirror/autocomplete', '@codemirror/commands', '@codemirror/language', '@codemirror/search', '@codemirror/state', '@codemirror/view', '@lezer/common', '@lezer/highlight', '@lezer/lr', '@marijn/find-cluster-break', '@replit/codemirror-vim', 'vscode-oniguruma', 'vscode-textmate', 'jsonc-parser', 'crelt', 'style-mod', 'w3c-keyname'];
fs.writeFileSync(here + 'dist/THIRD-PARTY.txt', used.flatMap(p => { const d = `${here}../../node_modules/${p}/`, f = fs.existsSync(d) && fs.readdirSync(d).find(x => /^licen[cs]e/i.test(x)); return f ? [`==== ${p} ====\n\n${fs.readFileSync(d + f, 'utf8').trim()}\n`] : []; }).join('\n'));
