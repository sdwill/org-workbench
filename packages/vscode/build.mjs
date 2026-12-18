import * as esbuild from 'esbuild';
await import('./manifest.mjs'); await import('./grammar.mjs');
const here = new URL('.', import.meta.url).pathname;
await esbuild.build({ entryPoints: [here + 'src/extension.ts'], bundle: true, platform: 'node', format: 'cjs', target: 'node20', external: ['vscode'], outfile: here + 'dist/extension.js', minify: false, logLevel: 'info' });
