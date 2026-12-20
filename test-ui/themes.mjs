// Colours, density, the stylesheet, and highlighted code, in several themes inside VS Code.
import { start, open, keys, write, sleep, WS, HOME, read } from './lib.mjs'; import fs from 'node:fs';
let n = 0, bad = 0; const ok = (name, c, x) => { n++; if (!c) { bad++; console.log('FAIL', name, JSON.stringify(x)?.slice(0, 700)); } else if (process.env.V) console.log('ok', name, x ? JSON.stringify(x).slice(0, 200) : ''); };
fs.rmSync(WS, { recursive: true, force: true }); fs.rmSync(HOME + '/.config/orgmode/org.css', { force: true });
const T = `#+title: 2026

* Daily
** Thu 01/01: A day at home
- *First thing*: got up early, and then wrote a long entry that has to wrap onto another row so that the rows can be compared with each other in height, from the first to the last.
- [ ] [[https://example.org][a link]] and =code= and /italic/ <2026-12-21 Mon 10:00>
*** TODO Third level :tag:
DEADLINE: <2026-12-17 Thu> SCHEDULED: <2026-12-21 Mon 14:00>
**** NEXT Fourth level
***** AWAIT Fifth level
****** DONE Sixth level
#+begin_quote
A quotation.
#+end_quote
#+begin_src python
import numpy as np
def f(x, n=2):  # a comment
    return np.sum(x ** n) + 1.5 if x else "text"
#+end_src
#+begin_src emacs-lisp
(setq org-level 'one) ; comment
#+end_src
| Mode | Contrast |
|------+----------|
| A    |   1.2e-9 |
| B    |     3e-9 |
last
`;
write('a.org', T);
const ORG = '{ "todoKeywords": [["TODO(t)", "NEXT(n)", "AWAIT(a)", "|", "DONE(d)"]], "startupFolded": "showall" }';
const { page, stop } = await start({ org: ORG, settings: { 'workbench.colorTheme': 'Everforest Dark', 'editor.fontSize': 14, 'editor.lineHeight': 21, 'editor.tokenColorCustomizations': { '[Everforest Light]': { textMateRules: [{ scope: 'heading.2.markdown', settings: { foreground: '#123456' } }] } } } });
const frame = async () => { for (let i = 0; i < 80; i++) { for (const f of page.frames()) try { if (await f.evaluate(() => !!window.orgTest?.app.view && document.visibilityState === 'visible')) return f; } catch {} await sleep(100); } throw new Error('no view'); };
await open(page, 'a.org'); await sleep(1500); await page.screenshot({ path: '/tmp/t-text-everforest.png' });
// what the text view's own highlighter makes of the headings
const inText = () => page.evaluate(() => { const o = {}; for (const l of document.querySelectorAll('.editor-group-container.active .view-line')) { const t = l.textContent.replace(/\u00a0/g, ' '); for (const [k, w] of [['h1', 'aily'], ['h2', 'day at'], ['h3', 'Third'], ['h4', 'Fourth'], ['h5', 'Fifth'], ['date', '2026-12-21'], ['def', 'def f'], ['np', 'import']]) if (t.includes(w) && !o[k]) { const s = [...l.querySelectorAll('span span')].filter(x => x.textContent.replace(/\u00a0/g, ' ').includes(w.split(' ')[0])).pop(); if (s) o[k] = getComputedStyle(s).color; } } return o; });
const inPage = f => f.evaluate(() => { const c = s => { const e = document.querySelector(s); return e && getComputedStyle(e).color; }, src = w => { const e = [...document.querySelectorAll('.o-src span')].find(x => x.textContent === w); return e && getComputedStyle(e).color; }; return { h1: c('.o-h1'), h2: c('.o-h2'), h3: c('.o-h3'), h4: c('.o-h4'), h5: c('.o-h5'), date: c('.o-date'), def: src('def'), np: src('import') }; });
const set = async theme => { await page.locator('.explorer-folders-view .monaco-list-row').last().click(); await sleep(600); await page.keyboard.press('Control+k'); await page.keyboard.press('Control+t'); await sleep(1200); await page.keyboard.type(theme, { delay: 15 }); await sleep(900); await page.keyboard.press('Enter'); await sleep(1800); };
const a = await inText(); await page.keyboard.press('Escape'); await keys(page, 'space m v'); let f = await frame(); await sleep(1500); await page.screenshot({ path: '/tmp/t-everforest.png' });
const b = await inPage(f); for (const k of Object.keys(b).filter(k => k !== 'h1')) ok(`Everforest, ${k} as in the text view`, a[k] && a[k] === b[k], [a[k], b[k]]); ok('five levels, five colours', new Set([b.h1, b.h2, b.h3, b.h4, b.h5]).size === 5, b);
const m = await f.evaluate(() => { const r = s => document.querySelector(s).getBoundingClientRect().height, t = [...document.querySelectorAll('.cm-line')]; return { title: r('.o-title'), h1: r('.o-h1'), h2: r('.o-h2'), h3: r('.o-h3'), src: r('.o-src'), last: t.find(x => x.textContent === 'last').getBoundingClientRect().height, wrapped: t.find(x => /First thing/.test(x.textContent)).getBoundingClientRect().height, box: t.find(x => /a link/.test(x.textContent)).getBoundingClientRect().height, plan: t.find(x => /Due/.test(x.textContent)).getBoundingClientRect().height, s1: getComputedStyle(document.querySelector('.o-h1')).fontSize, s2: getComputedStyle(document.querySelector('.o-h2')).fontSize, size: getComputedStyle(document.querySelector('.cm-scroller')).fontSize }; });
ok('every row is 21 px high, like the editor', [m.title, m.h3, m.src, m.last, m.box, m.plan].every(x => Math.abs(x - 21) < .6) && Math.abs(m.wrapped % 21) < .6, m); ok('heading sizes from config.org', m.s1 === '15.75px' && Math.abs(parseFloat(m.s2) - 14.945) < .02 && m.size === '14px', m);
let last = ''; for (const [theme, file] of [['Ayu Mirage', 'ayu-mirage'], ['Ayu Light', 'ayu-light'], ['Dark Modern', 'modern'], ['Solarized Light', 'solarized'], ['Dark High Contrast', 'contrast']]) {
  await set(theme); await page.screenshot({ path: `/tmp/t-${file}.png` }); const c = await inPage(f), bg = await f.evaluate(() => getComputedStyle(document.body).backgroundColor), plain = await f.evaluate(() => getComputedStyle(document.body).color);
  ok(`${theme}: coloured headings and dates`, c.h1 !== plain && c.h2 !== plain && c.date !== plain && c.def && c.def !== plain, { ...c, plain, bg }); ok(`${theme}: the background changed`, bg !== last, [bg, last]); last = bg;
}
await set('Everforest Light'); ok('own colour changes count', (await inPage(f)).h2 === 'rgb(18, 52, 86)', await inPage(f));
// typing in code
await f.evaluate(() => { const v = orgTest.app.view, i = v.state.doc.toString().indexOf('def f'); v.focus(); v.dispatch({ selection: { anchor: i } }); }); await keys(page, 'A'); await page.keyboard.type(' 12345'); await sleep(500); ok('typed code is coloured', await f.evaluate(() => { const e = [...document.querySelectorAll('.o-src span')].find(x => /12345/.test(x.textContent)); return e?.style.color; }), await f.evaluate(() => [...document.querySelectorAll('.o-src')].map(x => x.innerHTML))); await keys(page, 'esc');
// the stylesheet
await page.keyboard.press('F1'); await sleep(400); await page.keyboard.type('Edit Stylesheet for Rendered', { delay: 8 }); await sleep(800); await page.keyboard.press('Enter'); await sleep(1500); const css = HOME + '/.config/orgmode/org.css'; ok('the command makes the stylesheet', fs.existsSync(css) && await page.evaluate(() => document.querySelector('.tab.active').getAttribute('data-resource-name')) === 'org.css');
await page.screenshot({ path: '/tmp/t-css.png' }); await open(page, 'a.org'); await sleep(500); f = await frame(); fs.writeFileSync(css, ':root{--h1-size:2;--c-h1:#ff0000;--size:20px} .o-h2{letter-spacing:3px}'); await sleep(2500);
ok('it applies when saved, over the theme and the settings', await f.evaluate(() => { const g = s => getComputedStyle(document.querySelector(s)); return g('.o-h1').fontSize === '40px' && g('.o-h1').color === 'rgb(255, 0, 0)' && g('.o-h2').letterSpacing === '3px'; }));
fs.writeFileSync(WS + '/other.css', '.o-h1{color:#00ff00}'); fs.writeFileSync(HOME + '/.config/orgmode/orgmode.jsonc', ORG.replace('{', '{ "stylesheet": "~/ws/other.css",')); await sleep(2500); ok('"stylesheet" picks another file', await f.evaluate(() => getComputedStyle(document.querySelector('.o-h1')).color) === 'rgb(0, 255, 0)');
fs.rmSync(css, { force: true }); console.log(`${n - bad} of ${n} passed`); await stop(); process.exit(bad ? 1 : 0);
