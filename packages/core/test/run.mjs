// npm test: checks the core against answers recorded from Emacs, plus a few rules of its own.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as esbuild from 'esbuild';
import { answer, known } from './compare.mjs';

const here = new URL('.', import.meta.url).pathname;
await esbuild.build({ entryPoints: [here + '../src/index.ts'], bundle: true, format: 'esm', outfile: here + '../../../dist/core.mjs', logLevel: 'error' });
const core = await import(here + '../../../dist/core.mjs');

for (const f of fs.readdirSync(here + 'fixtures').filter(f => /^emacs-/.test(f))) {
  const { now, org, cases } = JSON.parse(fs.readFileSync(here + 'fixtures/' + f));
  const [y, m, d, h, mi] = now.split(/\D/).map(Number);
  const groups = Map.groupBy(cases, c => c.op);
  for (const [op, list] of groups) test(`${op} matches org ${org} (${now}, ${list.length} cases)`, () => {
    for (const c of list) {
      const got = answer(core, c, new Date(y, m - 1, d, h, mi));
      if (c.answer.startsWith('ERROR') && got.startsWith('ERROR')) continue;
      if (!known(c, c.answer, got)) assert.equal(got, c.answer, JSON.stringify({ ...c, text: undefined, answer: undefined }));
    }
  });
}

const cfg = core.defaultConfig;
const doc = (text, config = cfg) => new core.Doc(text.split('\n'), config);

test('edits touch only what changed', () => {
  const text = '* TODO a\n:LOGBOOK:\n:END:\nbody\n* TODO b\n';
  const { edits } = core.setTodo(doc(text), 4, 'DONE', new Date(2026, 0, 1));
  assert.deepEqual(edits, [{ start: { line: 4, ch: 2 }, end: { line: 4, ch: 6 }, text: 'DONE' }]);
  assert.equal(core.applyEdits(text.split('\n'), edits).join('\n'), text.replace('TODO b', 'DONE b'));
});

test('a file can define its own states', () => {
  const d = doc('#+TODO: NEXT(n) | FIXED(f)\n* NEXT x\n* TODO y');
  assert.equal(d.headings[0].todo.name, 'NEXT');
  assert.equal(d.headings[1].todo, undefined);
});

test('a stray space before a state\'s key is forgiven', () => {
  const d = doc('#+TODO: (z) TODO(t) ACTIVE (a@) | (q) DONE(d!)\n* ACTIVE x\n* TODO y');
  assert.deepEqual([...d.settings.byName.values()].map(k => [k.name, k.key, k.onEnter, k.done]), [['TODO', 't', undefined, false], ['ACTIVE', 'a', '@', false], ['DONE', 'd', '!', true]]);
  assert.equal(d.headings[0].todo.name, 'ACTIVE');
});

const run = (text, f) => { const d = doc(text), r = f(d); return core.applyEdits(d.lines, r.edits ?? r).join('\n'); };
test('a new list item', () => {
  const add = (text, line, above = false) => run(text, d => core.insertItem(d, line, above));
  assert.equal(add('* h\n- a\n  more\n  - sub\n- b\n', 1), '* h\n- a\n  more\n  - sub\n- \n- b\n');
  assert.equal(add('* h\n- a\n  more\n  - sub\n- b\n', 3), '* h\n- a\n  more\n  - sub\n  - \n- b\n');
  assert.equal(add('* h\n- a\n  more\n- b\n', 2), '* h\n- a\n  more\n- \n- b\n');
  assert.equal(add('1. a\n2. b\n3. c\n', 0), '1. a\n2. \n3. b\n4. c\n');
  assert.equal(add('1. a\n2. b\n', 1, true), '1. a\n2. \n3. b\n');
  assert.equal(add('* h [1/1]\n- [X] a\n\ntext\n', 1), '* h [1/2]\n- [X] a\n- [ ] \n\ntext\n');
  assert.equal(add('* h\n- [X] a\n  - [X] b\n', 2), '* h\n- [-] a\n  - [X] b\n  - [ ] \n');
  assert.equal(add('- a\n\n- b\n', 2), '- a\n\n- b\n\n- \n');
  for (const [t, l] of [['* h\n- a\ntext\n', 2], ['* h\n- a\n', 0], ['* h\n#+begin_src sh\n- a\n#+end_src\n', 2]]) assert.equal(core.insertItem(doc(t), l, false), undefined);
});
test('an empty bullet can be taken away', () => {
  assert.equal(run('* h [1/2]\n- [X] a\n- [ ] \n', d => core.clearItem(d, 2)), '* h [1/1]\n- [X] a\n\n');
  assert.equal(run('- [-] a\n  - [X] b\n  - [ ] \n', d => core.clearItem(d, 2)), '- [X] a\n  - [X] b\n\n');
  assert.deepEqual(['- ', '- [ ] ', '  1. ', '- x', '-', '* ', '- [ ] x'].map(core.isEmptyItem), [true, true, true, false, false, false, false]);
});

test('headings in a selection are promoted or demoted together, each on its own', () => {
  const text = '* A\nbody\n** B\n*** C\ntext *not* a heading\n** D\n* E';
  const shift = (from, to, by) => { const e = core.shiftHeadings(doc(text), from, to, by); return e && core.applyEdits(text.split('\n'), e).join('\n'); };
  assert.equal(shift(0, 6, 1), '** A\nbody\n*** B\n**** C\ntext *not* a heading\n*** D\n** E');
  assert.equal(shift(2, 5, -1), '* A\nbody\n* B\n** C\ntext *not* a heading\n* D\n* E');
  assert.equal(shift(3, 3, 1), '* A\nbody\n** B\n**** C\ntext *not* a heading\n** D\n* E'); // C alone, not B's subtree
  assert.equal(shift(1, 1, 1), undefined); // no heading there: the key does what it did before
  assert.throws(() => core.shiftHeadings(doc(text), 0, 3, -1), /"A" is already a top-level heading/);
  assert.equal(shift(4, 4, -1), undefined);
  assert.equal(core.shiftHeadings(doc(text), 2, 5, -1).length, 3); // three edits, one undo step in either view
});

test('layout on screen', () => {
  const at = (t, l) => { const x = core.layoutAt(doc(t), l); return [x.shift, x.hang, x.at]; };
  const t = 'top\n* A\nbody\n** B\n- item\n  10. [ ] x\n* C\n  * star\n#+begin_src sh\n- a\n#+end_src\n-no\n';
  assert.deepEqual([0, 1, 2, 3, 4, 5, 7, 9, 11].map(l => at(t, l)), [[0, 0, 0], [0, 2, 0], [2, 0, 0], [1, 3, 0], [4, 2, 0], [4, 4, 2], [2, 2, 2], [2, 0, 0], [2, 0, 0]]);
});

test('the newest open clock comes first', () => {
  const d = doc('* a\nCLOCK: [2026-01-01 Thu 09:00]\n* b\nCLOCK: [2026-01-02 Fri 09:00]\n');
  assert.deepEqual(d.openClocks().map(o => o.heading.title), ['b', 'a']);
});

test('clock tables add up several files', () => {
  const a = doc('* a\nCLOCK: [2026-12-18 Fri 08:00]--[2026-12-18 Fri 09:00] =>  1:00\n');
  const b = doc('* b\nCLOCK: [2026-12-18 Fri 09:00]--[2026-12-18 Fri 09:30] =>  0:30\n');
  const main = doc('#+BEGIN: clocktable :scope agenda :block today :fileskip0 t\n#+END:\n');
  const r = core.updateBlock({ doc: main, now: new Date(2026, 11, 18, 12), name: 'x.org', open: () => { throw 0; },
    agenda: () => [{ name: 'a.org', doc: a }, { name: 'empty.org', doc: doc('* e\n') }, { name: 'b.org', doc: b }] }, 0);
  assert.equal(r.total, 90);
  const out = core.applyEdits(main.lines, r.edits).join('\n');
  assert.match(out, /\| a\.org \| \*File time\* +\| \*1:00\* \|/);
  assert.doesNotMatch(out, /empty/);
});

test('unsupported clock table options are refused by name', () => {
  assert.throws(() => core.updateBlock({ doc: doc('#+BEGIN: clocktable :sort (2 . ?t)\n#+END:\n'), now: new Date(), name: 'x', agenda: () => [], open: () => {} }, 0), /":sort" isn't supported/);
});

test('settings: comments, machine overrides and mistakes', () => {
  const { config, problems } = core.readConfig('{ // hi\n "agendaFiles": ["~/a.org",], "tab": "spin", "clok": {}, "machines": {"work-mac": {"agendaFiles": ["~/w.org"]}} }', 'Work-Mac.local');
  assert.deepEqual(config.agendaFiles, ['~/w.org']);
  assert.equal(config.tab, 'toggle');
  assert.equal(problems.length, 2);
});

const ag = (text, name = 'a.org', c = cfg) => ({ path: `/notes/${name}`, name, doc: new core.Doc(text.split('\n'), c) });
test('agenda: the same entries as Emacs', () => {
  const c = { ...core.defaultConfig, todoKeywords: [['TODO(t)', 'WAIT(w)', '|', 'DONE(d)']] };
  for (const r of JSON.parse(fs.readFileSync(new URL('fixtures/agenda.json', import.meta.url), 'utf8'))) {
    const ours = core.agendaItems([ag(r.text, 'a.org', c)], r.days, r.today, c).map(i => `${i.day} ${i.kind} ${i.line + 1} ${i.kind === 'event' ? 0 : i.off} ${i.start === undefined ? '' : `${Math.floor(i.start / 60)}:${String(i.start % 60).padStart(2, '0')}`}`).sort();
    assert.deepEqual(ours, r.theirs);
  }
});
test('agenda: groups', () => {
  const files = [ag('* TODO Late\nDEADLINE: <2026-12-17 Thu>\n* TODO Now :home:\nSCHEDULED: <2026-12-20 Sun 10:00-11:30>\n* TODO Soon\nDEADLINE: <2026-12-24 Thu>\n* Party <2026-12-20 Sun>'), ag('* TODO [#A] Read\nSCHEDULED: <2026-12-20 Sun>', 'books.org')];
  const items = core.agendaItems(files, ['2026-12-20'], '2026-12-20', cfg), names = g => core.groupItems(items, g, files, '2026-12-20').map(x => `${x.name}: ${x.items.map(i => i.title).join(', ')}`);
  assert.deepEqual(names([]), ['Overdue: Late', 'Today: Now, Party, Read', 'Coming up: Soon']);
  assert.deepEqual(names([{ name: 'Books', file: 'books.org' }, { name: 'Home', tag: ['home', 'x'] }, { hide: true, date: 'past' }]), ['Books: Read', 'Home: Now', 'Other: Party, Soon']);
  assert.deepEqual(names([{ name: 'A', any: [{ priority: 'A' }, { heading: '^now' }] }, { name: 'B', not: { deadline: 'any' } }, { name: 'C', deadline: 'future' }]), ['A: Now, Read', 'B: Party', 'C: Soon', 'Other: Late']);
  const i = items.find(i => i.title === 'Now'); assert.deepEqual([i.start, i.end], [600, 690]);
  const bad = core.readConfig('{"agenda":{"span":"year","groups":[{"name":"x","dedline":"past"}]}}'); assert.equal(bad.problems.length, 2); assert.match(bad.problems[1], /"dedline"/); assert.deepEqual(bad.config.agenda.groups, []);
  // The weekdays of the day's week, from either start of the week; a weekend day shows its own week's.
  assert.deepEqual(core.spanDays('weekdays', '2026-12-23', 'monday'), ['2026-12-21', '2026-12-22', '2026-12-23', '2026-12-24', '2026-12-25']);
  assert.deepEqual(core.spanDays('weekdays', '2026-12-27', 'monday'), core.spanDays('weekdays', '2026-12-23', 'monday'));
  assert.deepEqual(core.spanDays('weekdays', '2026-12-27', 'sunday'), ['2026-12-28', '2026-12-29', '2026-12-30', '2026-12-31', '2027-01-01']);
  assert.equal(core.readConfig('{"agenda":{"span":"3days"}}').config.agenda.span, 'weekdays');
});
test('agenda: clock entries and moving them', () => {
  const text = '* A\n:LOGBOOK:\nCLOCK: [2026-12-20 Sun 09:00]--[2026-12-20 Sun 10:00] =>  1:00\nCLOCK: [2026-12-19 Sat 23:30]--[2026-12-20 Sun 00:30] =>  1:00\n:END:\n* B\nCLOCK: [2026-12-20 Sun 10:00]', f = ag(text), now = new Date(2026, 11, 20, 10, 15);
  const c = core.agendaClocks([f], new Date(2026, 11, 20), new Date(2026, 11, 21), now); assert.deepEqual(c.map(x => [x.line, x.title, !!x.end]), [[3, 'A', true], [2, 'A', true], [6, 'B', false]]);
  // What the day grid's tooltip shows: the state, and the headings above, outermost first.
  const t = core.agendaClocks([ag('* Project\n** TODO [#A] Write it :work:\nCLOCK: [2026-12-20 Sun 09:00]--[2026-12-20 Sun 10:00] =>  1:00')], new Date(2026, 11, 20), new Date(2026, 11, 21), now)[0];
  assert.deepEqual([t.title, t.todo, t.done, t.priority, t.tags, t.path, t.parents, t.heading], ['Write it', 'TODO', false, 'A', ['work'], ['Project'], [0], 1]);
  const e = core.moveClocks(f.doc, [{ line: 2, text: c[1].text, start: new Date(2026, 11, 20, 9, 5), end: new Date(2026, 11, 20, 10, 30) }]); assert.equal(core.applyEdits(f.doc.lines, e)[2], 'CLOCK: [2026-12-20 Sun 09:05]--[2026-12-20 Sun 10:30] =>  1:25');
  assert.throws(() => core.moveClocks(f.doc, [{ line: 2, text: 'CLOCK: x', start: now, end: now }]), /has changed/);
  // A running clock: its start moves, and it stays running. Given an end, or one that has stopped since, it is refused.
  assert.deepEqual(core.applyEdits(f.doc.lines, core.moveClocks(f.doc, [{ line: 6, text: c[2].text, start: new Date(2026, 11, 20, 9, 55) }]))[6], 'CLOCK: [2026-12-20 Sun 09:55]');
  assert.throws(() => core.moveClocks(f.doc, [{ line: 6, text: c[2].text, start: now, end: now }]), /has changed/);
  assert.throws(() => core.moveClocks(f.doc, [{ line: 2, text: c[1].text, start: now }]), /has changed/);
});
test('agenda: active time ranges for the day grid, and clock resolution around them', () => {
  const text = ['* Phone call <2026-12-21 Mon 10:00>--<2026-12-21 Mon 10:30>', '* Errand', 'Out <2026-12-21 Mon 12:15-13:00> for lunch', '* Late night <2026-12-21 Mon 23:00>--<2026-12-22 Tue 01:00>',
    '* Night shift <2026-12-21 Mon 22:30-00:30>', '* Away <2026-12-23 Wed 09:00>--<2026-12-25 Fri 17:00>', '* Holiday <2026-12-21 Mon>--<2026-12-22 Tue>', '* Half timed <2026-12-21 Mon 09:00>--<2026-12-22 Tue>',
    '* Point <2026-12-21 Mon 11:00>', '* Weekly <2026-12-21 Mon 14:00-15:00 +1w>', '* TODO Meeting', 'SCHEDULED: <2026-12-21 Mon 15:00-16:00>', '* Note', '[2026-12-21 Mon 16:00]--[2026-12-21 Mon 17:00]', '* COMMENT Old <2026-12-21 Mon 08:00-09:00>'].join('\n');
  const f = ag(text), day = (d, h = 0, m = 0) => +new Date(2026, 11, d, h, m), r = (a, b) => core.agendaRanges([f], new Date(2026, 11, a), new Date(2026, 11, b)).map(x => [x.line, x.title, x.start, x.end]);
  assert.deepEqual(r(21, 22), [[0, 'Phone call', day(21, 10), day(21, 10, 30)], [1, 'Errand', day(21, 12, 15), day(21, 13)], [4, 'Night shift', day(21, 22, 30), day(22, 0, 30)], [3, 'Late night', day(21, 23), day(22, 1)]]);
  // Past midnight it is on the next day too; over days, on each of them.
  assert.deepEqual(r(22, 23).map(x => x[1]), ['Night shift', 'Late night']);
  assert.deepEqual(r(24, 25).map(x => x[1]), ['Away']); assert.deepEqual(r(26, 27), []);
  assert.equal(core.agendaRanges([f], new Date(2026, 11, 21), new Date(2026, 11, 22))[0].text, text.split('\n')[0]);
  // For the tooltip: the heading's state and tags, and the headings above it.
  const t = core.agendaRanges([ag('* Trips\n** TODO [#B] Conference :travel:\n<2026-12-21 Mon 09:00>--<2026-12-23 Wed 17:00>')], new Date(2026, 11, 22), new Date(2026, 11, 23))[0];
  assert.deepEqual([t.title, t.todo, t.done, t.priority, t.tags, t.path, t.start, t.end], ['Conference', 'TODO', false, 'B', ['travel'], ['Trips'], day(21, 9), day(23, 17)]);
  // Clock resolution: a range covers time, but only clock entries start and end the day.
  const c = (a, b) => ({ start: a, end: b }), g = (cl, cov) => core.clockGaps(cl, cov, 0, 1440).map(x => [x.from, x.to]);
  const clocks = [c(540, 600), c(660, 720), c(780, 840)];
  assert.deepEqual(g(clocks, []), [[600, 660], [720, 780]]);
  assert.deepEqual(g(clocks, [c(600, 630), c(720, 780)]), [[630, 660]]);
  assert.deepEqual(g(clocks, [c(420, 480), c(900, 960)]), [[600, 660], [720, 780]]); // before the first entry and after the last: no gap, nor a longer day
  assert.deepEqual(g(clocks, [c(500, 570), c(820, 900)]), [[600, 660], [720, 780]]);
  assert.deepEqual(g([c(-60, 30), c(540, 600)], []), []); // the night before doesn't start the day
  assert.deepEqual(g([c(540, 600), c(1400, 1500)], [c(1300, 1350)]), [[600, 1300], [1350, 1400]]);
  assert.deepEqual(g([], [c(600, 700)]), []);
});
test('agenda: a backdated state change follows the end of its clock entry', () => {
  const text = ['* TODO Standup', 'SCHEDULED: <2026-12-22 Tue 09:00 +1d>', ':PROPERTIES:', ':LAST_REPEAT: [2026-12-21 Mon 09:20]', ':END:', ':LOGBOOK:',
    '- [2026-12-21 Mon 09:20] State "DONE" from "TODO"', '- [2026-12-21 Mon 09:20] Note taken on something else', 'CLOCK: [2026-12-21 Mon 09:00]--[2026-12-21 Mon 09:20] =>  0:20',
    '- [2026-12-20 Sun 09:20] State "DONE" from "TODO"', ':END:', '** Child', '- [2026-12-21 Mon 09:20] State "DONE" from "TODO"'].join('\n');
  const cfg = { ...core.defaultConfig, logHeadings: { state: '%t State %s from %S', done: '%t Closing note' } }, doc = new core.Doc(text.split('\n'), cfg);
  const out = core.applyEdits(doc.lines, core.moveClocks(doc, [{ line: 8, text: doc.lines[8], start: new Date(2026, 11, 21, 9, 0), end: new Date(2026, 11, 21, 9, 30) }]));
  assert.equal(out[3], ':LAST_REPEAT: [2026-12-21 Mon 09:30]'); assert.equal(out[6], '- [2026-12-21 Mon 09:30] State "DONE" from "TODO"');
  assert.equal(out[7], doc.lines[7]); assert.equal(out[9], doc.lines[9]); assert.equal(out[12], doc.lines[12]); // a note, another day, a child heading
  // Org's own layout, with CLOSED; only the start moved, nothing follows.
  const org = new core.Doc(['* DONE Write', 'CLOSED: [2026-12-21 Mon 11:00] SCHEDULED: <2026-12-21 Mon>', ':LOGBOOK:', '- State "DONE"       from "TODO"       [2026-12-21 Mon 11:00]', 'CLOCK: [2026-12-21 Mon 10:00]--[2026-12-21 Mon 11:00] =>  1:00', ':END:'], core.defaultConfig);
  const moved = core.applyEdits(org.lines, core.moveClocks(org, [{ line: 4, text: org.lines[4], start: new Date(2026, 11, 21, 10, 0), end: new Date(2026, 11, 21, 10, 45) }]));
  assert.equal(moved[1], 'CLOSED: [2026-12-21 Mon 10:45] SCHEDULED: <2026-12-21 Mon>'); assert.equal(moved[3], '- State "DONE"       from "TODO"       [2026-12-21 Mon 10:45]');
  const same = core.applyEdits(org.lines, core.moveClocks(org, [{ line: 4, text: org.lines[4], start: new Date(2026, 11, 21, 9, 30), end: new Date(2026, 11, 21, 11, 0) }]));
  assert.deepEqual([same[1], same[3]], [org.lines[1], org.lines[3]]);
});

test('a 10,000-line file stays under 10 ms per command', () => {
  const block = i => [`* TODO Task ${i} :work:`, `SCHEDULED: <2026-12-${10 + (i % 18)} Fri>`, ':LOGBOOK:', ...Array(3).fill('CLOCK: [2026-12-16 Wed 13:10]--[2026-12-16 Wed 14:40] =>  1:30'), ':END:', ...Array(4).fill('Some prose with a [[https://example.com][link]] in it.')];
  const lines = Array.from({ length: 910 }, (_, i) => block(i)).flat();
  const now = new Date(2026, 11, 18, 10);
  const median = f => { const t = []; for (let i = 0; i < 25; i++) { const a = performance.now(); f(); t.push(performance.now() - a); } return t.sort((x, y) => x - y)[12]; };
  const last = lines.length - 11;
  const times = {
    parse: median(() => new core.Doc(lines, cfg)),
    'clock in': median(() => core.clockIn(new core.Doc(lines, cfg), last, now)),
    'change state': median(() => core.setTodo(new core.Doc(lines, cfg), last, 'DONE', now)),
    'clock table': median(() => core.clockTable(core.readParams(':maxlevel 3 :block thisweek'), { doc: new core.Doc(lines, cfg), now, name: 'x', block: { start: 0 }, agenda: () => [], open: () => {} })),
    folds: median(() => core.folds(new core.Doc(lines, cfg))),
  };
  console.log(`${lines.length} lines:`, Object.entries(times).map(([k, v]) => `${k} ${v.toFixed(1)} ms`).join(', '));
  for (const [k, v] of Object.entries(times)) assert.ok(v < (process.env.CI ? 40 : 10), `${k} took ${v.toFixed(1)} ms`);
});

// ---- Running source blocks ----
const S = { interpreters: {} };
test('header arguments come from the file, the headings, #+header and the block, in that order', () => {
  const d = doc('#+PROPERTY: header-args :dir /tmp\n#+PROPERTY: header-args:python :python ~/envs/a\n* h\n:PROPERTIES:\n:header-args:python: :conda b :results value\n:END:\n#+header: :cmdline -v\n#+begin_src python :results table\nprint(1)\n#+end_src\n');
  const p = core.planRun(d, 8, S);
  assert.equal(p.args.dir, '/tmp'); assert.equal(p.args.cmdline, '-v');
  assert.deepEqual([...p.results].sort(), ['replace', 'table', 'value']);
  assert.deepEqual(p.interpreter, { from: 'block', kind: 'conda', value: 'b' });
  const q = core.planRun(doc('#+PROPERTY: header-args:python :conda b\n#+begin_src python :python "/a b/python"\nx\n#+end_src'), 2, S);
  assert.deepEqual(q.interpreter, { from: 'block', kind: 'command', value: '/a b/python' });
  assert.deepEqual(core.planRun(doc('#+begin_src py\nx\n#+end_src'), 1, { interpreters: { python: '~/envs/c' } }).interpreter, { from: 'settings', kind: 'command', value: '~/envs/c' });
  assert.deepEqual(core.planRun(doc('#+begin_src sh\nx\n#+end_src'), 1, S).interpreter, { from: 'default', kind: 'command', value: 'sh' });
  assert.throws(() => core.planRun(doc('#+begin_src cobol\nx\n#+end_src'), 1, S), /No program is known/);
});
test('the code loses its indentation and org\'s commas', () => {
  const b = core.srcBlockAt(doc('- item\n  #+begin_src sh\n    echo a\n  ,* not a heading\n  #+end_src\n'), 2);
  assert.equal(b.code, '  echo a\n* not a heading'); assert.equal(b.indent, '  ');
});
test('results go below the block and replace the old ones', () => {
  const t = '* h\n#+name: n\n#+begin_src sh\necho 1\n#+end_src\ntext after\n';
  const write = (text, out, how = 'output replace') => { const d = doc(text), b = core.srcBlockAt(d, 3); return core.applyEdits(d.lines, core.setResults(d, b, core.resultLines(out, new Set(how.split(' ')), b.indent))).join('\n'); };
  const once = write(t, '1\n2\n');
  assert.equal(once, '* h\n#+name: n\n#+begin_src sh\necho 1\n#+end_src\n\n#+RESULTS: n\n: 1\n: 2\n\ntext after\n');
  assert.equal(write(once, '3'), '* h\n#+name: n\n#+begin_src sh\necho 1\n#+end_src\n\n#+RESULTS: n\n: 3\n\ntext after\n');
  const long = write(once, Array.from({ length: 12 }, (_, i) => i ? String(i) : '* star').join('\n'));
  assert.match(long, /#\+RESULTS: n\n#\+begin_example\n,\* star\n1\n[\s\S]*11\n#\+end_example\n\ntext after/);
  assert.equal(write(long, 'x'), once.replace(': 1\n: 2', ': x'));
  assert.equal(write(once, 'a\tb\n1\t22', 'table'), once.replace(': 1\n: 2', '| a |  b |\n| 1 | 22 |'));
  assert.equal(write(once, '- a', 'raw drawer'), once.replace(': 1\n: 2', ':RESULTS:\n- a\n:END:'));
  assert.equal(write(once, ''), once.replace('\n: 1\n: 2', ''));
  const d = doc(once), b = core.srcBlockAt(d, 8);
  assert.equal(b.start, 2, 'C-c C-c on the results finds the block');
  assert.equal(core.applyEdits(d.lines, core.setResults(d, b, null)).join('\n'), t.replace('#+end_src\n', '#+end_src\n\n'));
});
test('a block is found again after the text above it changes', () => {
  const d = doc('#+begin_src sh\necho 1\n#+end_src\n'), b = core.srcBlockAt(d, 1);
  assert.equal(core.findAgain(doc('* new\n\n#+begin_src sh\necho 1\n#+end_src\n'), b).start, 2);
  assert.equal(core.findAgain(doc('#+begin_src sh\necho 2\n#+end_src\n'), b), undefined);
});
test('header arguments can be set on a block or for a whole file', () => {
  assert.equal(core.withArg('#+begin_src python :results output :conda x', 'python', '/a b/py', ['conda']), '#+begin_src python :results output :python "/a b/py"');
  const d = doc('#+title: T\n\n* h\n');
  assert.equal(core.applyEdits(d.lines, core.setFileArg(d, 'python', 'python', '~/e')).join('\n'), '#+title: T\n#+PROPERTY: header-args:python :python ~/e\n\n* h\n');
  assert.deepEqual(core.splitCommand(`conda run -n "my env" python '{file}'`), ['conda', 'run', '-n', 'my env', 'python', '{file}']);
});
test('settings name a program for any language', () => {
  const { config, problems } = core.readConfig('{ "run": { "interpreters": { "python": "~/x", "haskell": "runghc" }, "timeout": 30 } }');
  assert.deepEqual(problems, []); assert.equal(config.run.interpreters.haskell, 'runghc'); assert.equal(config.run.timeout, 30);
});

// ---- Backdating a late state change -----------------------------------------
{
  const KEYS = '#+TODO: TODO(t) | DONE(d!) CANCELED(c!)\n#+TODO: MEETING(m) | ENDED(e!) SKIPPED(s!)\n';
  const now = new Date(2026, 11, 21, 15, 0);
  const when = (text, to, at = now) => { const d = doc(KEYS + text); return core.backdate(d, d.headings[0].line, to, at); };
  const hm = b => b && `${b.at.getMonth() + 1}/${b.at.getDate()} ${b.at.getHours()}:${String(b.at.getMinutes()).padStart(2, '0')} ${b.why}`;
  const CLOCKED = ':LOGBOOK:\nCLOCK: [2026-12-21 Mon 09:00]--[2026-12-21 Mon 10:15] =>  1:15\n:END:';

  test('backdating: a task finished late goes back to its last clock entry', () => {
    assert.equal(hm(when(`* TODO write\n${CLOCKED}`, 'DONE')), '12/21 10:15 clock');
    assert.equal(hm(when(`* MEETING standup\n<2026-12-21 Mon 09:00-09:30>\n${CLOCKED}`, 'ENDED')), '12/21 10:15 clock', 'clocked time comes before the schedule');
    assert.equal(when(`* TODO write\n:LOGBOOK:\nCLOCK: [2026-12-21 Mon 14:00]\n:END:`, 'DONE'), undefined, 'not while its clock runs');
    assert.equal(when(`* TODO write\n${CLOCKED}`, 'TODO'), undefined, 'only when it is finished');
    assert.equal(when(`* DONE write\n${CLOCKED}`, 'CANCELED'), undefined, 'not from one finished state to another');
  });
  test('backdating: a meeting goes back to its scheduled end, or its start when skipped', () => {
    const m = '* MEETING review\n<2026-12-21 Mon 10:00-11:00 +1w>';
    assert.equal(hm(when(m, 'ENDED')), '12/21 11:00 end');
    assert.equal(hm(when(m, 'SKIPPED')), '12/21 10:00 start');
    assert.equal(hm(when('* MEETING review\nSCHEDULED: <2026-12-19 Sat 13:00>', 'ENDED')), '12/19 13:00 start', 'no end time: its start');
    assert.equal(when(m, 'ENDED', new Date(2026, 11, 21, 10, 40)), undefined, 'ended early: now');
    assert.equal(when('* TODO write\nSCHEDULED: <2026-12-21 Mon 09:00>', 'DONE'), undefined, 'DONE goes by clocked time only');
    assert.equal(when('* MEETING review\nSCHEDULED: <2026-12-20 Sun>', 'SKIPPED'), undefined, 'a day without a time: now');
  });
  test('backdating: clock entries from an earlier repeat or before the meeting don\'t count', () => {
    const old = '* MEETING review\n:PROPERTIES:\n:LAST_REPEAT: [2026-12-14 Mon 11:00]\n:END:\n<2026-12-21 Mon 10:00-11:00 +1w>\n:LOGBOOK:\nCLOCK: [2026-12-14 Mon 10:00]--[2026-12-14 Mon 11:00] =>  1:00\n:END:';
    assert.equal(hm(when(old, 'ENDED')), '12/21 11:00 end');
  });
  test('backdating: the state change, LAST_REPEAT and a .+ repeater use the time it ended', () => {
    const d = doc(KEYS + '* MEETING review\nSCHEDULED: <2026-12-21 Mon 10:00-11:00 .+1d>');
    const b = core.backdate(d, 2, 'ENDED', now), r = core.setTodo(d, 2, 'ENDED', now, undefined, b.at);
    const out = core.applyEdits(d.lines, r.edits).join('\n');
    assert.match(out, /SCHEDULED: <2026-12-22 Tue 10:00-11:00 \.\+1d>/);
    assert.match(out, /:LAST_REPEAT: \[2026-12-21 Mon 11:00\]/);
    assert.match(out, /State "ENDED" +from "MEETING" +\[2026-12-21 Mon 11:00\]/);
  });
  test('backdating: the prompt\'s answer', () => {
    const proposed = new Date(2026, 11, 21, 11, 0), at = s => core.readWhen(s, now, proposed)?.toString();
    assert.equal(at(''), proposed.toString());
    assert.equal(at(core.whenText(proposed)), proposed.toString(), 'what the prompt starts with reads back');
    assert.equal(at('<2026-12-21 Mon 11:00>'), proposed.toString(), 'brackets are fine');
    assert.equal(at('now'), now.toString());
    assert.equal(at('10:45'), new Date(2026, 11, 21, 10, 45).toString());
    assert.equal(at('-1d'), new Date(2026, 11, 20, 11, 0).toString());
    assert.equal(at('gibberish'), undefined);
  });
  test('backdating: settings name any state, or turn it off', () => {
    const { config, problems } = core.readConfig('{ "backdate": { "DONE": "end", "MISSED": "start" } }');
    assert.deepEqual(problems, []); assert.equal(config.backdate.DONE, 'end'); assert.equal(config.backdate.ENDED, 'end');
    assert.equal(core.readConfig('{ "backdate": false }').config.backdate, false);
    assert.equal(core.readConfig('{ "backdate": { "DONE": "later" } }').problems.length, 1);
  });
}

// ---- Capture and refile ----------------------------------------------------
const at = new Date(2026, 11, 20, 15, 7, 9);
test('capture templates fill in dates as Emacs would', () => {
  assert.deepEqual(core.expandTemplate('* TODO %?\n%<<%Y-%m-%d %a +1d>>\n%U', at), { text: '* TODO \n<2026-12-20 Sun +1d>\n[2026-12-20 Sun 15:07]', cursor: { line: 0, ch: 7 } });
  assert.deepEqual(core.expandTemplate('* %<%m%d> %?\n%U', at), { text: '* 1220 \n[2026-12-20 Sun 15:07]', cursor: { line: 0, ch: 7 } });
  assert.equal(core.expandTemplate('* %t %T %u 100%%', at).text, '* <2026-12-20 Sun> <2026-12-20 Sun 15:07> [2026-12-20 Sun] 100%');
  assert.deepEqual(core.expandTemplate('* note\nbody', at).cursor, { line: 0, ch: 6 });
  assert.equal(core.formatTime('%A %B %e, %I:%M:%S %p, day %j', at), 'Sunday December 20, 03:07:09 PM, day 354');
});
test('capture opens in the panel, or a buffer', () => {
  assert.equal(core.defaultConfig.capture.window, 'panel');
  assert.equal(core.readConfig('{ "capture": { "window": "buffer" } }').config.capture.window, 'buffer');
  const old = core.readConfig('{ "capture": { "window": "popup" } }'); // the popup is gone; the panel took its place
  assert.deepEqual([old.config.capture.window, old.problems], ['panel', []]);
  assert.equal(core.readConfig('{ "capture": { "window": "float" } }').problems.length, 1);
});
test('capture templates are checked when the settings are read', () => {
  const read = t => core.readConfig(JSON.stringify({ capture: { templates: t } })).problems;
  assert.deepEqual(read([{ key: 'b', name: 'Book', template: '* %?', file: '~/books.org', headline: 'Inbox' }]), []);
  assert.match(read([{ key: 'bb', name: 'x', template: '* %?' }])[0], /one character/);
  assert.match(read([{ key: 'b', name: 'x', template: 'no heading' }])[0], /start with a heading/);
  assert.match(read([{ key: 'b', name: 'x', template: '* %^{Title}' }])[0], /isn't supported/);
  assert.match(read([{ key: 'b', name: 'x', template: '* a', clockin: true }])[0], /doesn't know: "clockin"/);
  assert.match(read([{ key: 'b', name: 'x', template: '* a' }, { key: 'b', name: 'y', template: '* b' }])[0], /same key/);
  assert.deepEqual(core.defaultConfig.capture.templates.map(t => t.key), ['t', 'W']);
});
test('a captured entry goes at the end of the file, with blank lines around it', () => {
  const place = (text, entry, opts) => run(text, d => core.placeEntry(d, entry.split('\n'), { emptyLines: 1, ...opts }));
  assert.equal(place('* TODO old\n[2026-12-19 Sat 09:00]\n', '* TODO new\n[x]'), '* TODO old\n[2026-12-19 Sat 09:00]\n\n* TODO new\n[x]\n\n');
  assert.equal(place('* TODO old\n\n\n\n', '* TODO new'), '* TODO old\n\n* TODO new\n\n');
  assert.equal(place('', '* TODO new'), '* TODO new\n\n');
  assert.equal(place('* a\n', '* b', { emptyLines: 0 }), '* a\n* b\n');
  assert.equal(place('* a\n', '\n** b\n*** c\nbody\n\n'), '* a\n\n* b\n** c\nbody\n\n');
  assert.equal(place('* Inbox\n** a\n\n* Other\n', '* new', { headline: 'Inbox' }), '* Inbox\n** a\n\n** new\n\n* Other\n');
  assert.equal(place('* Other\n', '* new', { headline: 'Inbox' }), '* Other\n\n* Inbox\n\n** new\n\n');
  assert.throws(() => place('* a\n', 'no heading'), /start with a heading/);
});
test('a captured entry can bring its clock', () => {
  const place = (text, clock) => run(text, d => core.placeEntry(d, ['* 1220 call', '[2026-12-20 Sun 15:07]'], { emptyLines: 1, clock }));
  assert.equal(place('* a\n', { start: at }), '* a\n\n* 1220 call\n:LOGBOOK:\nCLOCK: [2026-12-20 Sun 15:07]\n:END:\n[2026-12-20 Sun 15:07]\n\n');
  assert.equal(place('', { start: at, end: new Date(2026, 11, 20, 16, 30) }), '* 1220 call\n:LOGBOOK:\nCLOCK: [2026-12-20 Sun 15:07]--[2026-12-20 Sun 16:30] =>  1:23\n:END:\n[2026-12-20 Sun 15:07]\n\n');
  const d = doc(place('* a\n', { start: at }));
  assert.equal(d.openClocks()[0].heading.title, '1220 call');
});
test('refile targets: outline paths down to a level', () => {
  const d = doc('* Work :ARCHIVE:\n** old\n* Projects\n** [[https://x][Site]] [1/2]\n*** Deep\n**** Deeper\n* COMMENT draft\n');
  assert.deepEqual(core.refileTargets(d, 3).map(t => [t.line, t.path.join('/')]), [[-1, ''], [2, 'Projects'], [3, 'Projects/Site'], [4, 'Projects/Site/Deep']]);
  assert.equal(core.refileTargets(d, 1).length, 2);
});
test('refile within a file', () => {
  const refile = (text, line, target) => run(text, d => core.refileWithin(d, line, target));
  const text = '* Inbox\n** TODO a\nbody\n\n** TODO b\n\n* Projects\n** p\n\n* Other\n';
  assert.equal(refile(text, 1, 6), '* Inbox\n\n** TODO b\n\n* Projects\n** p\n\n** TODO a\nbody\n\n* Other\n');
  assert.equal(refile(text, 4, 7), '* Inbox\n** TODO a\nbody\n\n* Projects\n** p\n\n*** TODO b\n\n* Other\n');
  assert.equal(refile(text, 1, -1), '* Inbox\n\n** TODO b\n\n* Projects\n** p\n\n* Other\n\n* TODO a\nbody\n');
  assert.equal(refile('* Other\n\n* Inbox\n** TODO a\n', 3, 0), '* Other\n\n** TODO a\n\n* Inbox\n');
  assert.equal(core.refileWithin(doc(text), 1, 6).line, 7);
  assert.throws(() => refile(text, 0, 1), /under itself/);
});
test('refile to another file', () => {
  const from = doc('* Inbox\n** TODO a\n*** sub\n\n** TODO b\n');
  const c = core.cutSubtree(from, 1);
  assert.deepEqual(c.lines, ['** TODO a', '*** sub']);
  assert.equal(core.applyEdits(from.lines, c.edits).join('\n'), '* Inbox\n\n** TODO b\n');
  assert.equal(run('* Projects\nnotes\n* Other', d => core.pasteSubtree(d, 0, c.lines)), '* Projects\nnotes\n\n** TODO a\n*** sub\n\n* Other');
  assert.equal(run('', d => core.pasteSubtree(d, -1, c.lines)), '* TODO a\n** sub\n');
});
test('refile keeps a blank line above and below what it moves, and leaves no doubled gap behind', () => {
  const refile = (text, line, target) => run(text, d => core.refileWithin(d, line, target));
  // Straight after a sibling, its body, a drawer or the parent heading: one blank line above, and one before what follows.
  assert.equal(refile('* Inbox\n** a\n* Projects\n** p\n* Other\n', 1, 2), '* Inbox\n* Projects\n** p\n\n** a\n\n* Other\n');
  assert.equal(refile('* Inbox\n** a\n* P\n:PROPERTIES:\n:ID: x\n:END:\n', 1, 2), '* Inbox\n* P\n:PROPERTIES:\n:ID: x\n:END:\n\n** a\n');
  assert.equal(refile('* P\n* Inbox\n** a\nbody\n', 2, 0), '* P\n\n** a\nbody\n\n* Inbox\n');
  // A gap that is already there isn't added to.
  assert.equal(refile('* Inbox\n\n** a\n\n* P\n** p\n\n\n* Other\n', 2, 4), '* Inbox\n\n* P\n** p\n\n** a\n\n\n* Other\n');
  // Nothing goes above the first line of a file.
  assert.equal(run('', d => core.pasteSubtree(d, -1, ['** a', 'body'])), '* a\nbody\n');
  assert.equal(run('#+TITLE: t', d => core.pasteSubtree(d, -1, ['** a'])), '#+TITLE: t\n\n* a');
  // The hole: the gaps either side of it become one, and the heading after it keeps the blank line it had.
  assert.equal(refile('* A\ntext\n\n** x\nbody\n\n** y\n* B\n', 3, 7), '* A\ntext\n\n** y\n* B\n\n** x\nbody\n');
  assert.equal(refile('* A\ntext\n** x\nbody\n\n** y\n* B\n', 2, 6), '* A\ntext\n\n** y\n* B\n\n** x\nbody\n');
  assert.equal(refile('* A\ntext\n** x\n** y\n* B\n', 2, 4), '* A\ntext\n** y\n* B\n\n** x\n');
  assert.equal(refile('* A\ntext\n\n** x\n', 3, -1), '* A\ntext\n\n* x\n');
  assert.equal(refile('* x\n\n* A\n', 0, 2), '* A\n\n** x\n');
  assert.equal(core.refileWithin(doc('* A\ntext\n** x\nbody\n\n** y\n* B\n'), 2, 6).line, 6);
});
test('a blank line before every heading', () => {
  const space = text => run(text, d => core.spaceHeadings(d));
  assert.equal(space('* a\ntext\n** b\n:LOGBOOK:\nCLOCK: x\n:END:\n** c\n\n** d\n* e'), '* a\ntext\n\n** b\n:LOGBOOK:\nCLOCK: x\n:END:\n\n** c\n\n** d\n\n* e');
  // A heading straight under its parent gets one too; the first line of the file doesn't.
  assert.equal(space('* a\n** b\n*** c\n'), '* a\n\n** b\n\n*** c\n');
  assert.equal(space('#+TITLE: t\n* a\n'), '#+TITLE: t\n\n* a\n');
  // Existing gaps, also of spaces or of several lines, stay as they are.
  assert.equal(space('* a\n  \n* b\n\n\n* c\n'), '* a\n  \n* b\n\n\n* c\n');
  // Stars in a closed block are its text; in one that is never closed, org's heading wins.
  assert.equal(space('* a\n#+begin_src sh\necho\n* not a heading\n#+END_SRC\n* b\n'), '* a\n#+begin_src sh\necho\n* not a heading\n#+END_SRC\n\n* b\n');
  assert.equal(space('* a\n#+begin_example\n* b\n'), '* a\n#+begin_example\n\n* b\n');
  // One edit per gap, made from the original text, and a count for the message.
  const r = core.spaceHeadings(doc('* a\n* b\n* c\n'));
  assert.equal(r.count, 2);
  assert.equal(core.spaceHeadings(doc('* a\n\n* b\n')).edits.length, 0);
});
test('changed lines, as the git gutter shows them', () => {
  const ch = (a, b) => core.lineChanges(a.split(''), b.split('')).map(c => `${c.kind[0]}${c.start}-${c.end}`).join(' ');
  assert.equal(ch('abc', 'abc'), '');
  assert.equal(ch('abc', 'abXc'), 'a2-2');
  assert.equal(ch('abc', 'aXc'), 'm1-1');
  assert.equal(ch('abc', 'ac'), 'd0-0');
  assert.equal(ch('abc', 'bc'), 'd-1--1');
  assert.equal(ch('abc', 'ab'), 'd1-1');
  assert.equal(ch('', 'ab'), 'a0-1');
  assert.equal(ch('abcdef', 'XbcYYdf'), 'm0-0 a3-4 d5-5');
  assert.equal(ch('abcd', 'aXYd'), 'm1-2');
  // Against a plain longest-common-subsequence count, on random texts: as many lines kept as can be.
  let seed = 7; const rnd = k => (seed = (seed * 1103515245 + 12345) % 2147483648) % k;
  for (let t = 0; t < 300; t++) {
    const a = Array.from({ length: rnd(14) }, () => 'abcd'[rnd(4)]), b = Array.from({ length: rnd(14) }, () => 'abcd'[rnd(4)]);
    const L = Array.from({ length: a.length + 1 }, () => new Array(b.length + 1).fill(0));
    for (let i = a.length - 1; i >= 0; i--) for (let j = b.length - 1; j >= 0; j--) L[i][j] = a[i] === b[j] ? L[i + 1][j + 1] + 1 : Math.max(L[i + 1][j], L[i][j + 1]);
    const cs = core.lineChanges(a, b), newLines = cs.filter(c => c.kind !== 'deleted').reduce((s, c) => s + c.end - c.start + 1, 0);
    assert.equal(newLines, b.length - L[0][0], `${a.join('')} → ${b.join('')}`);
  }
  // Thousands of lines, all different: shown as one change, quickly.
  const big = Array.from({ length: 5000 }, (_, i) => `line ${i}`), t0 = performance.now();
  assert.equal(core.lineChanges(big, big.map(l => l + '!')).length, 1);
  const edited = big.slice(); edited[2500] = 'x'; edited.splice(100, 3);
  assert.equal(core.lineChanges(big, edited).map(c => c.kind).join(), 'deleted,modified');
  assert.ok(performance.now() - t0 < (process.env.CI ? 2000 : 400));
});

// ---- Python: tangling, and the file as Python line for line ----
const NOTES = `#+TITLE: Study
#+PROPERTY: header-args:sh :tangle no
Intro with a [[https://a.org][link]] and [[*Load][a place]].

* TODO Load                                                          :data:
SCHEDULED: <2026-12-22 Tue>
:PROPERTIES:
:ID: 1
:END:
:LOGBOOK:
CLOCK: [2026-12-22 Tue 10:00]--[2026-12-22 Tue 10:30] =>  0:30
:END:
  Read the file.
    - indented

  #+name: load
  #+begin_src python :conda data
    import os
    if os:
        x = 1
  #+end_src

  #+RESULTS: load
  : 1
** Scratch
#+begin_src jupyter-python :tangle no
x?
#+end_src
#+begin_src sh
echo no
#+end_src
* COMMENT Not this
Hidden.
#+begin_src python
hidden()
#+end_src
* Plot
#+begin_src python
%matplotlib inline
s = """
%not magic
"""
,* 2
#+end_src
#+begin_src sh :tangle bin/go.sh
echo go
#+end_src
* Last
The end.
`;
test('tangling: cells, comments and what is left out', () => {
  const files = core.tangle(doc(NOTES), 'study.org');
  assert.deepEqual(files.map(f => [f.target, f.blocks]), [[undefined, 2], ['bin/go.sh', 1]]);
  assert.equal(files[0].text, `# Study
# Tangled from study.org by Org Workbench. Changes made here are lost the next time.

# Intro with a link (https://a.org) and a place.

# %% Load
# Read the file.
#   - indented
import os
if os:
    x = 1

# ** Scratch

# %% Plot
# %matplotlib inline
s = """
%not magic
"""
* 2
`);
  assert.equal(files[1].text, '# Tangled from study.org by Org Workbench. Changes made here are lost the next time.\n\necho go\n\n# * Last\n# The end.\n');
  assert.ok(core.TANGLED.test(files[0].text)); assert.ok(!core.TANGLED.test('import os\n'));
  assert.deepEqual(core.tangle(doc('* A\ntext\n'), 'a.org'), []);
  assert.equal(core.tangle(doc('* A\ntext\n#+begin_src python :comments no\n1\n#+end_src\n'), 'a.org')[0].text.split('\n').slice(2).join('\n'), '# %%\n1\n');
});
test('the shadow has the same lines, and knows what was cut from them', () => {
  const d = doc(NOTES), s = core.shadow(d), lines = s.text.split('\n'), at = d.lines.indexOf('    import os');
  assert.equal(lines.length, d.lines.length + 1);
  assert.equal(lines[at], 'import os'); assert.equal(s.cut[at], 4); assert.equal(s.cut[at + 1], 4); assert.equal(s.cut[at - 1], -1); assert.equal(lines[at - 1], '');
  assert.equal(lines[d.lines.indexOf('%matplotlib inline')], '#matplotlib inline'); assert.equal(lines[d.lines.indexOf('%not magic')], '%not magic');
  const comma = d.lines.indexOf(',* 2'); assert.equal(lines[comma], '* 2'); assert.equal(s.cut[comma], 1);
  assert.equal(lines[d.lines.indexOf('echo go')], '');
  assert.equal(core.pythonAt(d, at).name, 'load'); assert.equal(core.pythonAt(d, at - 1), undefined); assert.equal(core.pythonAt(d, d.lines.indexOf('echo go')), undefined);
  assert.equal(core.runnable(d, core.pythonBlocks(d)).length, 3);
});
