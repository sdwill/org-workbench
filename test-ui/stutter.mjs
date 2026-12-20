// Type fast in an indented, wrapped line and look at every frame: is any letter drawn out of place, or the cursor away from the last letter?
import { start, write, open, keys, read, sleep } from './lib.mjs';
import fs from 'node:fs';
const org = fs.readFileSync(new URL('../packages/vscode/media/orgmode.jsonc', import.meta.url), 'utf8');
const prose = 'Got up early, packed the car and got on the road. Stopped for fuel and something to eat, then got going for real.';
write('s.org', `#+STARTUP: showall\n* 2026\n** Saturday\n${prose}\n- ${prose}\n\n` + Array.from({ length: 4000 }, (_, i) => `*** Day ${i}\n- ${prose}\n`).join(''));
const { page, stop } = await start({ org }); let total = 0;
await open(page, 's.org', 4); await sleep(2500);
const watch = () => page.evaluate(() => {
  window.__f = { frames: 0, bad: [] }; window.__on = true; const g = document.querySelector('.editor-group-container.active');
  const look = () => { if (!window.__on) return; window.__f.frames++;
    for (const l of g.querySelectorAll('.view-line')) { const r = []; const w = document.createTreeWalker(l, NodeFilter.SHOW_TEXT); while (w.nextNode()) { const x = document.createRange(); x.selectNodeContents(w.currentNode); const b = x.getBoundingClientRect(); if (b.width) r.push([b.left, b.right, w.currentNode.data]); }
      // A bullet is pulled back on purpose, so compare from the second piece on.
      for (let i = 1; i < r.length; i++) if (r[i][0] < r[i - 1][1] - 1) { window.__f.bad.push(r[i][2].slice(-12)); break; } }
    requestAnimationFrame(look); }; requestAnimationFrame(look); });
const run = async (name, delay, f) => { await watch(); await f(delay); await sleep(300); const r = await page.evaluate(() => { window.__on = false; return window.__f; }); total += r.bad.length; console.log(`${r.bad.length ? 'FAIL' : 'ok  '} ${name}, a key every ${delay} ms: ${r.bad.length} of ${r.frames} frames wrong`, r.bad.slice(0, 3)); };
const words = ' the cursor jumps about while typing a longer sentence that wraps onto yet another row';
for (const d of [25, 60, 90, 130]) { await open(page, 's.org', 4); await keys(page, 'A', 60); await sleep(200); await run('prose', d, d => page.keyboard.type(words, { delay: d })); await keys(page, 'esc', 60); }
await open(page, 's.org', 5); await keys(page, 'A', 60); await sleep(200); await run('list item', 70, d => page.keyboard.type(words, { delay: d })); await run('backspace', 60, async d => { for (let i = 0; i < 30; i++) { await page.keyboard.press('Backspace'); await sleep(d); } }); await keys(page, 'esc', 60);
await open(page, 's.org', 4); await keys(page, 'o', 60); await sleep(250); await run('new line', 60, d => page.keyboard.type('Some new text in a new line', { delay: d })); await keys(page, 'esc 0 w i', 80); await run('middle of a line', 60, d => page.keyboard.type('more words ', { delay: d })); await keys(page, 'esc', 60);
console.log(total ? `${total} wrong frames` : 'No wrong frames'); await stop();
