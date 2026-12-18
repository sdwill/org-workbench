// Time from key press to the letter being on screen, in a 10,000-line org file and the same text as .txt.
import { start, write, open, keys, read, sleep, WS } from './lib.mjs';
import fs from 'node:fs';
const block = i => [`${'*'.repeat(1 + (i % 3))} TODO Task ${i} :work:`, `SCHEDULED: <2026-12-${10 + (i % 18)} Fri>`, ':LOGBOOK:', ...Array(3).fill('CLOCK: [2026-12-16 Wed 13:10]--[2026-12-16 Wed 14:40] =>  1:30'), ':END:', ...Array(4).fill('Some prose with a [[https://example.com][link]] in it, and /emphasis/ too.')];
const text = '#+STARTUP: showall\n' + Array.from({ length: 910 }, (_, i) => block(i)).flat().join('\n') + '\n';
fs.rmSync(WS, { recursive: true, force: true }); write('big.org', text); write('big.txt', text);
const org = fs.readFileSync('/home/claude/orgcode/packages/vscode/media/orgmode.jsonc', 'utf8').replace(/"agendaFiles": \[[^\]]*\]/, '"agendaFiles": ["~/ws/"]');
const { page, stop } = await start({ org });
const q = (a, p) => a.sort((x, y) => x - y)[Math.floor(a.length * p)];
const measure = async f => {
  await open(page, f, 5010); await sleep(1500); await keys(page, 'o', 200); await sleep(300);
  await page.evaluate(() => { window.__t = []; let t0; addEventListener('keydown', e => { if (e.key.length === 1) t0 = performance.now(); }, true);
    new MutationObserver(() => { if (t0) { const s = t0; t0 = 0; requestAnimationFrame(() => window.__t.push(performance.now() - s)); } }).observe(document.querySelector('.editor-group-container.active .view-lines'), { childList: true, subtree: true, characterData: true }); });
  await page.keyboard.type('the quick brown fox jumps over the lazy dog and keeps on running through it', { delay: 90 }); await sleep(300);
  const t = await page.evaluate(() => window.__t); await keys(page, 'esc', 200); await keys(page, 'u', 200);
  return t;
};
for (let r = 0; r < 2; r++) for (const f of ['big.txt', 'big.org']) { const t = await measure(f); console.log(`${f}: ${t.length} keys, median ${q(t, 0.5).toFixed(0)} ms, 95% under ${q(t, 0.95).toFixed(0)} ms, worst ${q(t, 0.999).toFixed(0)} ms`); }
await keys(page, 'space m c R', 20);
const t0 = Date.now(); await page.waitForFunction(() => document.querySelector('.editor-group-container.active .view-lines').textContent.replace(/\u00a0/g, ' ').includes('Clock summary at'), null, { timeout: 20000 }); console.log('clock table on screen after', Date.now() - t0, 'ms');
await stop();
