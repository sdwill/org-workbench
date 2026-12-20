// The rendered page on its own, with a stand-in for VS Code.
import { createRequire } from 'node:module'; import { build } from 'esbuild'; import fs from 'node:fs'; import http from 'node:http';
const { chromium } = createRequire('/opt/npm-tools/')('playwright'), here = new URL('.', import.meta.url).pathname, dist = here + '../packages/vscode/dist/';
export async function openPage(size = { width: 1100, height: 800 }) {
  const js = (await build({ entryPoints: [here + 'page-host.ts'], bundle: true, write: false, format: 'iife', platform: 'browser' })).outputFiles[0].text;
  const body = /<div id="ed">[\s\S]*?(?=<script)/.exec(fs.readFileSync(here + '../packages/vscode/src/rendered.ts', 'utf8'))[0];
  const theme = JSON.parse(process.env.THEME ?? '{"editor-background":"#1f2430","editor-foreground":"#cccac2","editorCursor-foreground":"#ffcc66","editor-selectionBackground":"#409fff40","textLink-foreground":"#73d0ff","errorForeground":"#ff6666","editor-font-family":"monospace"}');
  const html = `<!DOCTYPE html><meta charset="utf-8"><link rel="stylesheet" href="webview.css"><style>:root{${Object.entries(theme).map(([k, v]) => `--vscode-${k}:${v}`).join(';')}}</style><style id="s-size"></style><style id="s-theme"></style><style id="s-user"></style><body>${body}<script src="host.js"></script><script src="webview.js"></script>`;
  const server = http.createServer((q, r) => { const f = q.url.slice(1); if (!f) return r.setHeader('content-type', 'text/html').end(html); if (f === 'host.js') return r.end(js); if (f.endsWith('.css')) r.setHeader('content-type', 'text/css'); try { r.end(fs.readFileSync(dist + f)); } catch { r.writeHead(404).end(); } });
  await new Promise(d => server.listen(0, '127.0.0.1', d));
  const b = await chromium.launch({ executablePath: '/usr/bin/google-chrome', args: ['--no-sandbox'] }), ctx = await b.newContext({ viewport: size, timezoneId: 'America/New_York', permissions: ['clipboard-read', 'clipboard-write'] }), p = await ctx.newPage();
  const errs = []; p.on('pageerror', e => errs.push(`${e.message} ${e.stack?.split('\n')[1] ?? ''}`)); p.on('console', m => { if (m.type() === 'error' && !/ERR_|404/.test(m.text())) errs.push(m.text()); });
  await p.goto(`http://127.0.0.1:${server.address().port}/`); await p.waitForFunction(() => window.orgTest);
  await p.evaluate(() => { Object.defineProperty(window, 'view', { get: () => orgTest.app.view }); window.run = orgTest.keys.run; window.doc = () => new org.Doc(view.state.doc.toString().split('\n'), H.config); window.$ = id => document.getElementById(id); });
  return { p, errs, stop: async () => { await b.close(); server.close(); } };
}
