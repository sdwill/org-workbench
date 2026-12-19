// The Cmd keys. Run with MAC=1, which makes VS Code believe it is in a browser on a Mac.
import { start, write, open, keys, visible, status, sleep } from './lib.mjs';
import fs from 'node:fs';
const org = fs.readFileSync(new URL('../packages/vscode/media/orgmode.jsonc', import.meta.url), 'utf8');
const check = (n, ok, x) => console.log(ok ? 'ok  ' : 'FAIL', n, ok ? '' : JSON.stringify(x));
write('m1.org', '#+STARTUP: overview\n* TODO Alpha one\nx\n** Beta [[https://x.y][link]] two :work:\nb\n* Gamma\ny\n'); write('sub/m2.org', '* Other\nfar\n** Zebra stripes\nz\n');
const { page, stop } = await start({ org });
await page.waitForTimeout(1000); await open(page, 'm1.org', 1); await sleep(2000);
console.log('toast', await page.evaluate(() => [...document.querySelectorAll('.notification-list-item-message')].map(x => x.textContent)));
const rows = () => page.evaluate(() => [...document.querySelectorAll('.quick-input-list .monaco-list-row')].map(r => r.textContent.replace(/\u00a0/g, ' ')));
await page.keyboard.press('Meta+r'); await sleep(1500); console.log(await rows()); await page.screenshot({ path: '/tmp/m1.png' });
await page.keyboard.type('beta', { delay: 40 }); await sleep(800); await page.keyboard.press('Enter'); await sleep(900);
check('Cmd+R jumps and opens the folds on the way', /Ln 4,/.test(await status(page)) && (await visible(page)).some(l => l.includes('Beta')), [await status(page), await visible(page)]);
await page.keyboard.press('Meta+Shift+r'); await sleep(1200); await page.keyboard.type('zebra', { delay: 60 }); await sleep(2500); console.log((await rows()).slice(0, 5)); await page.screenshot({ path: '/tmp/m2.png' }); await page.keyboard.press('Enter'); await sleep(2500);
check('Cmd+Shift+R jumps to another file', /Ln 3,/.test(await status(page)) && (await visible(page)).some(l => l.includes('Zebra')), [await status(page), await visible(page)]);
await open(page, 'm1.org', 1); await sleep(800); await keys(page, 'g g', 60); await keys(page, 'S-Tab', 60); await sleep(700); for (let i = 0; i < 3 && (await visible(page)).includes('x'); i++) { await keys(page, 'S-Tab', 60); await sleep(700); }
await keys(page, 'j', 60); await sleep(400); console.log(await visible(page), (await status(page)).match(/Ln \d+/)[0]);
await page.keyboard.press('Meta+c'); await sleep(600); let c = await page.evaluate(() => navigator.clipboard.readText()); check('Cmd+C on a folded heading', c === '* TODO Alpha one\nx\n** Beta [[https://x.y][link]] two :work:\nb\n', c);
await keys(page, 'V', 60); await sleep(400); await page.keyboard.press('Meta+c'); await sleep(600); c = await page.evaluate(() => navigator.clipboard.readText()); check('Cmd+C after V', c === '* TODO Alpha one\nx\n** Beta [[https://x.y][link]] two :work:\nb\n', c); await keys(page, 'esc', 60);
await page.keyboard.press('F1'); await sleep(800); await page.keyboard.type('Org: Copy Version', { delay: 30 }); await sleep(900); await page.keyboard.press('Enter'); await sleep(1200); console.log(await page.evaluate(() => navigator.clipboard.readText()));
await stop();
