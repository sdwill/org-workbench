// npm test: checks the core against answers recorded from Emacs, plus a few rules of its own.
import fs from 'node:fs';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as esbuild from 'esbuild';
import { answer, known } from './compare.mjs';

const here = new URL('.', import.meta.url).pathname;
await esbuild.build({ entryPoints: [here + '../src/index.ts'], bundle: true, format: 'esm', outfile: here + '../../../dist/core.mjs', logLevel: 'error' });
const core = await import(here + '../../../dist/core.mjs');

for (const f of fs.readdirSync(here + 'fixtures')) {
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
