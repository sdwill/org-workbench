// Types real keys into a real VS Code with VSCodeVim and checks the files that result.
import { start, write, read, open, keys, visible, status, mode, sleep, WS } from './lib.mjs';
import fs from 'node:fs';
const template = fs.readFileSync('/home/claude/orgcode/packages/vscode/media/orgmode.jsonc', 'utf8').replace(/"agendaFiles": \[[^\]]*\]/, '"agendaFiles": ["~/ws/"]');
fs.rmSync(WS, { recursive: true, force: true }); fs.mkdirSync(WS, { recursive: true });
const files = {
  'fold.org': '* TODO Alpha\nbody a\n** Beta\nbody b\n*** Gamma\nbody g\n** Epsilon\n:LOGBOOK:\nCLOCK: [2026-12-01 Tue 09:00]--[2026-12-01 Tue 10:00] =>  1:00\n:END:\nbody e\n* DONE Delta\nbody d\n',
  'vim.org': '#+STARTUP: showall\nalpha beta gamma\nsecond line\n',
  'clock.org': '#+STARTUP: showall\n* TODO One\n* TODO Two\n* Three\nCLOCK: [2026-12-01 Tue 09:00]--[2026-12-01 Tue 10:00] =>  1:00\n',
  'other.org': '#+STARTUP: showall\n* TODO Elsewhere\n* Report\n\n',
  'todo.org': '#+STARTUP: showall\n* TODO Parent\n** TODO Child\n* TODO Water plants\nSCHEDULED: <2026-12-18 Fri .+2d>\n* Plain\n',
  'plan.org': '#+STARTUP: showall\n* TODO Report\n* TODO Call\nSCHEDULED: <2026-12-20 Sun +1w>\nnote\n',
  'edit.org': '#+STARTUP: showall\n* TODO First\nbody\n* Second\n- [ ] one\n- [ ] two\n<2026-12-18 Fri 10:00>\n',
};
for (const [f, t] of Object.entries(files)) write(f, t);
const only = process.argv[2];
const { page, stop } = await start({ org: template });
let bad = 0, n = 0;
const check = (name, ok, detail) => { n++; if (!ok) bad++; console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok ? '' : '\n     ' + JSON.stringify(detail)}`); };
const save = async () => { await sleep(150); await page.keyboard.press('Control+s'); await page.waitForFunction(() => !document.querySelector('.editor-group-container.active .tab.active')?.classList.contains('dirty'), null, { timeout: 8000 }).catch(() => console.log('# still unsaved')); await sleep(300); };
const group = async (name, f) => { if (only && !name.includes(only)) return; console.log('# ' + name); try { await f(); } catch (e) { check(name + ' ran', false, e.message); await page.screenshot({ path: `/tmp/fail-${name.split(' ')[0]}.png` }); await keys(page, 'esc esc'); } };
const now = () => { const d = new Date(), z = x => String(x).padStart(2, '0'); return `[${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'][d.getDay()]} `; };

await group('fold', async () => {
  await open(page, 'fold.org'); await sleep(1200);
  let v = await visible(page); check('a file opens folded', v.length === 3, v);
  await keys(page, 'tab'); await sleep(400); v = await visible(page);
  check('Tab shows text and folded children', JSON.stringify(v) === JSON.stringify(['* TODO Alpha', 'body a', '** Beta', '** Epsilon', '* DONE Delta', '']), v);
  await keys(page, 'j j j'); await sleep(200); check('j steps over folded headings', /Ln 7,/.test(await status(page)), await status(page));
  await keys(page, 'tab'); await sleep(400); v = await visible(page); check('opening a heading keeps its drawer folded', v.includes('body e') && !v.some(l => l.includes('CLOCK')), v);
  await keys(page, 'tab'); await sleep(400); v = await visible(page); check('Tab closes it again', !v.includes('body e'), v);
  await keys(page, 'g g tab'); await sleep(400); v = await visible(page); check('Tab closes the parent', v.length === 3, v);
  await keys(page, 'S-Tab'); await sleep(500); v = await visible(page); check('S-Tab: contents', v.includes('*** Gamma') && !v.includes('body g'), v);
  await keys(page, 'S-Tab'); await sleep(500); v = await visible(page); check('S-Tab: everything, drawers closed', v.includes('body g') && !v.some(l => l.includes('CLOCK')), v);
  await keys(page, 'S-Tab'); await sleep(500); v = await visible(page); check('S-Tab: overview', v.length === 3, v);
});
await group('vim keys', async () => {
  await open(page, 'vim.org', 2); await keys(page, '0 f space', 40); await sleep(150); check('f Space finds a space', /Ln 2, Col 6/.test(await status(page)), await status(page));
  await keys(page, 'r space', 40); await keys(page, '0 c t space', 40); await page.keyboard.type('X'); await keys(page, 'esc'); await save();
  check('ct Space works', read('vim.org').includes('\nX beta gamma'), read('vim.org'));
  await keys(page, 'A'); await page.keyboard.type(' typed in', { delay: 35 }); await sleep(150); await keys(page, 'tab'); await sleep(150); await page.keyboard.type('x y', { delay: 35 }); await keys(page, 'esc'); await save();
  check('Space and Tab type normally in insert mode', /gamma typed in +x y/.test(read('vim.org')), read('vim.org'));
  await keys(page, 'space f s', 15); await sleep(300); check('SPC f s saves', !(await page.evaluate(() => !!document.querySelector('.tab.active.dirty'))));
});
await group('clock', async () => {
  await open(page, 'clock.org', 2); await keys(page, 'space m c i', 8); await sleep(900);
  let t = read('clock.org'); check('SPC m c i typed fast clocks in and saves', t.includes(`* TODO One\n:LOGBOOK:\nCLOCK: ${now()}`), t);
  check('status bar shows the task', /0:00 One/.test(await status(page)), await status(page)); check('still in normal mode', (await mode(page)) === 'NORMAL', await status(page));
  // Pretend the clock started an hour ago, then switch tasks.
  const d = new Date(Date.now() - 3600000), z = x => String(x).padStart(2, '0');
  write('clock.org', t.replace(/\d\d:\d\d\]/, `${z(d.getHours())}:${z(d.getMinutes())}]`)); await sleep(1500);
  await open(page, 'other.org', 2); await keys(page, 'space m c i', 20); await sleep(1200);
  t = read('clock.org'); check('clocking in elsewhere closes the old clock in a file that is not showing', / => {2}1:0[01]\n/.test(t), t);
  check('and starts the new one', /Elsewhere\n:LOGBOOK:\nCLOCK: \[[^\]]*\]\n:END:/.test(read('other.org')), read('other.org'));
  await open(page, 'vim.org', 2); await keys(page, 'space m c o', 20); await sleep(900);
  check('clocking out from another file removes an empty entry and its drawer', read('other.org') === files['other.org'], read('other.org'));
  check('status bar clears', !/Elsewhere/.test((await status(page)).replace(/Clocked out[^|]*/, '')), await status(page));
  await keys(page, 'space m c g', 20); await sleep(900); check('SPC m c g goes to the last task', /clock\.org/.test(await page.title()), await page.title());
  await open(page, 'clock.org'); await keys(page, 'g g', 20); await keys(page, 'space m c i', 20); await sleep(700); check('before the first heading it explains itself', /before the first heading/.test(await status(page)), await status(page));
});
await group('clock table', async () => {
  await open(page, 'other.org', 4); await keys(page, 'space m c R', 20); await sleep(900); await save();
  let t = read('other.org'); check('SPC m c R inserts a table', /#\+BEGIN: clocktable :scope file :maxlevel 3 :block thisweek\n#\+CAPTION: Clock summary at .*week 2026-W51\.\n\| Headline/.test(t), t);
  write('other.org', t.replace(':scope file', ':scope agenda').replace(':block thisweek', ':block 2026-12')); await sleep(900);
  await keys(page, 'C-c C-c', 20); await sleep(900); await save(); t = read('other.org');
  check('C-c C-c refreshes over all agenda files', /\| clock\.org +\| \*File time\* +\| \*2:0[01]\*/.test(t) && /for December 2026/.test(t), t);
  check('Ctrl+C did not disturb Vim', (await mode(page)) === 'NORMAL', await status(page));
  await keys(page, 'i C-c C-c', 40); await sleep(500); check('C-c C-c in insert mode stays there', (await mode(page)) === 'INSERT', await status(page)); await keys(page, 'esc'); await save();
});
await group('states', async () => {
  await open(page, 'todo.org', 2); await keys(page, 'space m t d', 8); await sleep(500); await save();
  check('a parent with open children is refused', read('todo.org').includes('* TODO Parent') && /Can't finish/.test(await status(page)), await status(page));
  await open(page, 'todo.org', 3); await keys(page, 'space m t d', 8); await sleep(400); await save(); check('SPC m t d', read('todo.org').includes('** DONE Child'), read('todo.org'));
  await keys(page, 'space m t W', 30); await sleep(400); await save(); check('SPC m t W picks [?]', read('todo.org').includes('** [?] Child'), read('todo.org'));
  await keys(page, 'space m t space', 30); await sleep(400); await save(); check('SPC m t SPC clears it', read('todo.org').includes('\n** Child'), read('todo.org'));
  await keys(page, 'C-c C-t', 30); await sleep(500); await page.screenshot({ path: '/tmp/pick.png' }); await keys(page, 'a'); await sleep(500); await save(); check('C-c C-t menu, then a', read('todo.org').includes('** AWAIT Child'), read('todo.org'));
  await keys(page, 'u'); await sleep(300); await save(); check('u undoes it in one step', read('todo.org').includes('\n** Child'), read('todo.org'));
  await keys(page, 'S-ArrowRight', 30); await sleep(400); await save(); check('S-right sets the first state', read('todo.org').includes('** TODO Child'), read('todo.org'));
  await open(page, 'todo.org', 4); await keys(page, 'space m t d', 20); await sleep(500); await save(); const t = read('todo.org');
  const next = new Date(Date.now() + 2 * 86400000).getDate(); check('a repeating task moves on', new RegExp(`\\* TODO Water plants\\nSCHEDULED: <2026-12-${next} \\w+ \\.\\+2d>\\n:PROPERTIES:\\n:LAST_REPEAT: \\[.*\\]\\n:END:\\n:LOGBOOK:\\n- \\[.*\\] State "DONE" from "TODO"\\n:END:`).test(t), t);
});
await group('dates', async () => {
  await open(page, 'plan.org', 2); await keys(page, 'space m d s', 20); await sleep(250); await page.keyboard.type('12-24 14:00', { delay: 15 }); await sleep(300); await page.screenshot({ path: '/tmp/date.png' }); await keys(page, 'enter'); await sleep(500); await save();
  check('SPC m d s schedules', read('plan.org').includes('* TODO Report\nSCHEDULED: <2026-12-24 Thu 14:00>\n'), read('plan.org'));
  await keys(page, 'space m d d', 20); await sleep(250); await page.keyboard.type('+1w'); await keys(page, 'enter'); await sleep(500); await save();
  check('SPC m d d adds a deadline', /DEADLINE: <2026-\d\d-\d\d \w+> SCHEDULED: <2026-12-24 Thu 14:00>/.test(read('plan.org')), read('plan.org'));
  await open(page, 'plan.org', 4); await keys(page, 'space m d s', 20); await sleep(250); await page.keyboard.type('2027-1-4'); await keys(page, 'enter'); await sleep(500); await save();
  check('rescheduling keeps the repeater', read('plan.org').includes('SCHEDULED: <2027-01-04 Mon +1w>'), read('plan.org'));
  await keys(page, 'space m d s', 20); await sleep(250); await page.keyboard.type('none'); await keys(page, 'enter'); await sleep(500); await save(); check('"none" removes the date', read('plan.org').includes('* TODO Call\nnote'), read('plan.org'));
  await page.keyboard.press('Control+End'); await keys(page, 'k $', 30); await keys(page, 'space m d i', 20); await sleep(400); await save(); check('SPC m d i inserts the time after the last character', read('plan.org').includes(`\nnote${now()}`), read('plan.org'));
});
await group('undo', async () => {
  write('undo.org', '#+STARTUP: showall\n* TODO A\n* TODO B\n'); await sleep(500);
  await open(page, 'undo.org', 2); await keys(page, 'space m t a', 20); await sleep(400); await keys(page, 'space m c i', 20); await sleep(700); await keys(page, 'u', 30); await sleep(400); await save();
  check('u undoes only the clock', read('undo.org') === '#+STARTUP: showall\n* AWAIT A\n* TODO B\n', read('undo.org'));
  await sleep(800); check('and the status bar notices', !/0:00 A/.test(await status(page)), await status(page));
  await keys(page, 'u', 30); await sleep(300); await save(); check('then the state', read('undo.org').includes('* TODO A'), read('undo.org'));
});
await group('outline', async () => {
  await open(page, 'edit.org', 2); await keys(page, 'C-Enter', 30); await sleep(500); await page.keyboard.type('New one', { delay: 35 }); await keys(page, 'esc'); await save();
  check('C-RET adds a heading with a blank line and state', read('edit.org').includes('* TODO First\nbody\n\n* TODO New one\n* Second'), read('edit.org'));
  await keys(page, 'space m s l', 20); await sleep(400); await save(); check('SPC m s l demotes', read('edit.org').includes('\n** TODO New one'), read('edit.org'));
  await keys(page, 'space m s h', 20); await sleep(300); await keys(page, 'M-j', 30); await sleep(400); await save(); check('M-j moves the subtree down', read('edit.org').endsWith('10:00>\n* TODO New one\n'), read('edit.org'));
  await open(page, 'edit.org', 5); await keys(page, '/ o n e enter', 40); await sleep(300); await keys(page, 'space m x', 20); await sleep(400); await save(); check('SPC m x ticks a box', read('edit.org').includes('- [X] one'), read('edit.org'));
  await keys(page, 'j C-c C-c', 30); await sleep(400); await save(); check('C-c C-c ticks a box', read('edit.org').includes('- [X] two'), read('edit.org'));
  await keys(page, 'j 0 f : S-ArrowUp', 40); await sleep(400); await save(); check('S-up on the hour', read('edit.org').includes('<2026-12-18 Fri 11:00>'), read('edit.org'));
  await keys(page, 'S-ArrowRight', 40); await sleep(400); await save(); check('S-right moves a day', read('edit.org').includes('<2026-12-19 Sat 11:00>'), read('edit.org'));
  await keys(page, 'space m q', 30); await sleep(400); await page.keyboard.type('work urgent'); await keys(page, 'enter'); await sleep(400); await save(); check('SPC m q sets tags', /\* Second :work:urgent:/.test(read('edit.org')), read('edit.org'));
});
await group('feedback 1', async () => {
  const put = async (f, t, line) => { write(f, '#+STARTUP: showall\n' + t); await sleep(300); await open(page, f, line); await sleep(400); };
  const done = async f => { await sleep(350); await save(); return read(f).replace('#+STARTUP: showall\n', ''); };
  await put('l1.org', '* h [0/2]\n- [ ] one\n- [ ] two\ntext\n', 3);
  await keys(page, 'enter', 30); let t = await done('l1.org'); check('Enter ticks a checkbox', t.startsWith('* h [1/2]\n- [X] one\n- [ ] two'), t);
  await keys(page, 'j j', 40); await sleep(150); await keys(page, 'enter', 40); await sleep(150); check('Enter elsewhere still moves down', /Ln 6,/.test(await status(page)), await status(page));
  await open(page, 'l1.org', 4); await keys(page, 'C-Enter', 30); await sleep(450); await page.keyboard.type('three', { delay: 35 });
  check('Ctrl+Enter leaves you typing', (await mode(page)) === 'INSERT', await status(page));
  await keys(page, 'C-Enter', 30); await sleep(450); check('also from insert mode', (await mode(page)) === 'INSERT', await status(page)); await page.keyboard.type('four', { delay: 35 }); await keys(page, 'enter', 30); await page.keyboard.type('x', { delay: 35 });
  await keys(page, 'esc'); t = await done('l1.org'); check('Ctrl+Enter adds list items', /^\* h \[1\/4\]\n- \[X\] one\n- \[ \] two\n- \[ \] three\n- \[ \] four\n *x\ntext\n/.test(t), t);
  await open(page, 'l1.org', 6); await keys(page, 'C-Enter', 30); await sleep(450); await keys(page, 'enter', 30); await sleep(350); check('Enter on an empty bullet keeps insert mode', (await mode(page)) === 'INSERT'); await page.keyboard.type('plain', { delay: 35 }); await keys(page, 'esc');
  t = await done('l1.org'); check('and takes the bullet away', /- \[ \] four\nplain\n/.test(t) && t.startsWith('* h [1/4]'), t);
  await put('l2.org', '* A\nbody\n** B\nb\n* C\n', 2);
  await keys(page, 'S-Period S-Period', 40); t = await done('l2.org'); check('>> demotes an open heading alone', t === '** A\nbody\n** B\nb\n* C\n', t);
  await keys(page, 'S-Comma S-Comma', 40); t = await done('l2.org'); check('<< promotes it', t === '* A\nbody\n** B\nb\n* C\n', t);
  await keys(page, 'tab', 40); await sleep(400); await keys(page, 'S-Period S-Period', 40); t = await done('l2.org'); check('>> on a folded heading takes the subtree', t === '** A\nbody\n*** B\nb\n* C\n', t);
  check('and it stays folded', !(await visible(page)).includes('body'), await visible(page));
  await open(page, 'l2.org', 6); await keys(page, 'f S-Period', 40); await keys(page, 'esc'); check('f> still works', (await mode(page)) === 'NORMAL');
  await put('l3.org', '* A\nalpha beta\n', 3); await keys(page, 'A', 40); await sleep(200); await page.keyboard.type(' ', { delay: 30 }); await keys(page, 'M-Space m d i', 30); await sleep(500); await page.keyboard.type(' more', { delay: 35 });
  check('Alt+Space m d i stays in insert mode', (await mode(page)) === 'INSERT', await status(page)); await keys(page, 'esc'); t = await done('l3.org'); check('and inserts the time at the cursor', t.startsWith(`* A\nalpha beta ${now()}`) && / more\n$/.test(t), t);
  write('l4.org', Array.from({ length: 150 }, (_, i) => `* Heading ${i}\nhidden\nhidden\n`).join('')); await sleep(300); await open(page, 'l4.org'); await sleep(1800);
  await keys(page, 'C-d C-d', 150); await sleep(400); let v = await visible(page), st = await status(page); const ln = Number(/Ln (\d+)/.exec(st)[1]);
  check('Ctrl+D jumps over folds', ln > 60 && (ln - 1) % 3 === 0 && !v.includes('hidden'), [ln, v.slice(0, 5)]);
  await keys(page, 'C-u C-u C-u', 150); await sleep(400); v = await visible(page); check('Ctrl+U too', /Ln 1,/.test(await status(page)) && !v.includes('hidden'), [await status(page), v.slice(0, 5)]);
  await keys(page, 'v C-d', 150); await sleep(400); v = await visible(page); check('Ctrl+D in visual mode', /VISUAL/.test(await status(page)) && !v.includes('hidden'), [await status(page), v.slice(0, 5)]); await keys(page, 'esc');
  await keys(page, 'g g C-f', 150); await sleep(400); v = await visible(page); check('Ctrl+F', !v.includes('hidden'), [await status(page), v.slice(0, 5)]);
  await put('t/pieces.org', '#+TODO: TODO(t) ACTIVE (a@) | DONE(d!)\n* ACTIVE x\nCLOCK: [2026-12-01 Tue 09:00]--[2026-12-01 Tue 10:00] =>  1:00\n', 2);
  await put('t/month.org', '#+BEGIN: clocktable :scope ("pieces.org")\n#+END:\n\n#+BEGIN: clocktable :scope ("nope.org")\n#+END:\n', 2);
  await keys(page, 'C-c C-c', 30); await sleep(500); t = await done('t/month.org'); check('a stray space in #+TODO no longer breaks clock tables', /\| pieces\.org \| \*File time\* +\| \*1:00\*/.test(t), t);
  await keys(page, 'G k k', 40); await keys(page, 'C-c C-c', 30); await sleep(500); check('a missing file is named with its folder', /no file "nope.org" in .*\/t/.test(await status(page)), await status(page));
});
await group('feedback 2', async () => {
  write('y4.org', '#+STARTUP: overview\n* Alpha beta\nx\n* Gamma\ny\n* Last one\nz\n');
  const put = async (f, t, line) => { write(f, t); await sleep(300); await open(page, f, line); await sleep(1500); };
  const done = async f => { await sleep(400); await save(); return read(f); };
  const T = '* A\na1\n** B\nb1\n* C\nc1\n* D\nd1\n';
  await put('y1.org', T, 1); await keys(page, 'tab', 40); await sleep(500); await keys(page, 'g g', 40); await sleep(200);
  if ((await visible(page)).includes('a1')) { await keys(page, 'tab', 40); await sleep(400); }
  check('folded to start with', !(await visible(page)).includes('a1'), await visible(page));
  await keys(page, 'y y', 15); await sleep(300); await keys(page, 'G', 40); await keys(page, 'p', 40); let t = await done('y1.org');
  check('yy on a folded heading, typed fast, copies all of it', t === T + '\n* A\na1\n** B\nb1'.slice(1) + '\n' || t === T + '* A\na1\n** B\nb1\n' || t === T.trimEnd() + '\n\n* A\na1\n** B\nb1\n' || t === T + '\n* A\na1\n** B\nb1', t);
  await keys(page, 'u', 60); t = await done('y1.org'); check('one u takes the paste back', t === T, t);
  await keys(page, 'g g', 40); await sleep(200); check('still folded', !(await visible(page)).includes('a1'), await visible(page));
  await keys(page, 'd d', 15); t = await done('y1.org'); check('dd takes the hidden lines too', t === '* C\nc1\n* D\nd1\n', t);
  await keys(page, 'p', 40); t = await done('y1.org'); check('and p puts them back', t === '* C\n* A\na1\n** B\nb1\nc1\n* D\nd1\n' || t === '* C\nc1\n* A\na1\n** B\nb1\n* D\nd1\n', t);
  await keys(page, 'u u', 100); t = await done('y1.org'); check('undone', t === T, t);
  await put('y2.org', '#+STARTUP: overview\n* Alpha beta\nx\n* Gamma\ny\n* Last one\nz\n', 1); await keys(page, 'j', 60); await sleep(250);
  check('on a folded heading', !(await visible(page)).includes('x') && /Ln 2,/.test(await status(page)), [await visible(page), await status(page)]);
  await keys(page, 'w y i w', 12); await sleep(250); await keys(page, 'P', 40); t = await done('y2.org'); check('yiw on a folded heading', t.includes('* AlphaAlpha beta\nx'), t); await keys(page, 'u', 60);
  await keys(page, '0 w d w', 12); t = await done('y2.org'); check('dw on a folded heading', t.includes('* beta\nx'), t); await keys(page, 'u', 60); await sleep(200);
  await keys(page, 'V j', 60); await sleep(200); await keys(page, 'y', 40); await sleep(400);
  await keys(page, 'G p', 60); t = await done('y2.org'); check('V over folded headings, y', /z\n+\* Alpha beta\nx\n\* Gamma\ny/.test(t), t); await keys(page, 'u', 60); await sleep(200);
  await put('y4.org', '#+STARTUP: overview\n* Alpha beta\nx\n* Gamma\ny\n* Last one\nz\n', 1); await keys(page, 'j j j', 60); await sleep(300); check('on the last heading', /Ln 6,/.test(await status(page)), await status(page));
  await keys(page, 'y y', 30); await sleep(400); await keys(page, 'g g P', 60); t = await done('y4.org'); check('the last heading of a file', t.startsWith('* Last one\nz\n'), t); await keys(page, 'u', 60);
  await keys(page, 'g g y y P', 40); t = await done('y4.org'); check('yy on an ordinary line', t.startsWith('#+STARTUP: overview\n#+STARTUP: overview\n* A'), t); await keys(page, 'u', 60);
  await put('y3.org', '#+STARTUP: showall\n* A\nbody\n* B\n', 2); await keys(page, 'y y p', 40); t = await done('y3.org'); check('yy on an open heading copies one line', t === '#+STARTUP: showall\n* A\n* A\nbody\n* B\n', t); await keys(page, 'u', 60);
  await keys(page, 'g g j A', 60); await sleep(250); await keys(page, 'tab', 40); await sleep(250); await page.keyboard.type('x', { delay: 35 }); await keys(page, 'tab', 40); await sleep(250); check('Tab keeps insert mode', (await mode(page)) === 'INSERT'); await page.keyboard.type('y', { delay: 35 }); await keys(page, 'S-Tab', 40); await sleep(250); await page.keyboard.type('z', { delay: 35 }); await keys(page, 'esc', 60);
  t = await done('y3.org'); check('Tab and Shift+Tab in insert mode', t === '#+STARTUP: showall\n** Axyz\nbody\n* B\n', t);
  await open(page, 'y3.org', 3); await keys(page, 'I', 60); await sleep(200); await keys(page, 'tab', 40); await keys(page, 'esc', 60); t = await done('y3.org'); check('Tab in ordinary text still indents', /\n +body\n/.test(t), t);
});
console.log(`${n - bad} of ${n} passed`);
await stop();
process.exit(bad ? 1 : 0);
