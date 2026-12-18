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
