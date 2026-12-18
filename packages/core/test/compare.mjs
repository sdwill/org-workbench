// Runs the core on the same cases and reports differences from Emacs.
import fs from 'node:fs';
import * as await_exec from 'node:child_process';
export const config = core => ({
  ...core.defaultConfig,
  todoKeywords: [['TODO(t)', 'AWAIT(a)', 'BLOCKED(b)', 'IDEA(i)', '|', 'DONE(d)', 'CANCELED(c)'], ['MEETING(m)', 'EVENT(v)', '|', 'ENDED(e)', 'CANCELED(c)', 'SKIPPED(s)'], ['[ ](T)', '[-](S)', '[?](W)', '|', '[x](D)']],
  logHeadings: { state: '%t State %s from %S', done: '%t Closing note' },
});
export function answer(core, c, now) {
  const cfg = { ...config(core), logDone: c.logdone ? 'time' : false };
  if (c.op === 'read-date') {
    const t = core.readDate(c.input, now, c.current ? core.parseTimestamp(`<${c.current}>`) : undefined);
    return t ? core.formatTimestamp(t).replace(/^<(\S+) \w+|>$/g, '$1') : 'undefined';
  }
  let lines = c.text.split('\n');
  const doc = () => new core.Doc(lines, cfg);
  const done = edits => core.applyEdits(lines, edits).join('\n');
  try {
    switch (c.op) {
      case 'clock-in': return done(core.clockIn(doc(), c.line, now).edits);
      case 'clock-out': return done(core.clockOut(doc(), doc().clockAt(c.line), now).edits);
      case 'clock-cancel': return done(core.clockCancel(doc(), doc().clockAt(c.line)));
      case 'todo': return done(core.setTodo(doc(), c.line, c.to || undefined, now).edits);
      case 'schedule': case 'deadline': return done(core.setPlanning(doc(), c.line, c.op === 'schedule' ? 'SCHEDULED' : 'DEADLINE', c.when ? core.readDate(c.when, now) : undefined));
      case 'promote': return done(core.shiftSubtree(doc(), c.line, -1));
      case 'demote': return done(core.shiftSubtree(doc(), c.line, 1));
      case 'move-up': return done(core.moveSubtree(doc(), c.line, -1).edits);
      case 'move-down': return done(core.moveSubtree(doc(), c.line, 1).edits);
      case 'checkbox': return done(core.toggleCheckbox(doc(), c.line));
      case 'nudge': {
        const l = core.nudgeLine(lines[0], c.ch, c.up);
        return l === undefined ? 'ERROR' : [core.resumLine(l), ...lines.slice(1)].join('\n');
      }
      case 'table': {
        let at = -1;
        if (c.place === 'middle') {
          const n = c.text.split('\n').length - (c.text.endsWith('\n') ? 1 : 0);
          const i = lines.findIndex((l, i) => i >= n >> 1 && /^\*+ /.test(l));
          if (i >= 0) at = i;
        }
        if (at < 0) { if (lines[lines.length - 1] !== '') lines.push(''); at = lines.length - 1; }
        const raw = [...lines]; raw.splice(at, 0, `#+BEGIN: clocktable ${c.params}`, '#+END:');
        lines = raw;
        return done(core.updateBlock({ doc: doc(), now, name: 'x.org', agenda: () => [], open: () => { throw new Error('no'); } }, at).edits);
      }
    }
  } catch (e) { return /^Can't finish/.test(e.message) ? c.text : 'ERROR ' + e.message; } // Emacs leaves the text alone when blocked
}
/** Differences from Emacs that are deliberate. */
export function known(c, want, got) {
  // Emacs leaves a stray blank line after a new log drawer when the next heading follows directly.
  // A headline cut off inside a link makes Emacs measure later rows wrongly, so its columns don't line up.
  if (c.op === 'table' && /\[\[[^\]|]*\]\[[^\]|]*\.\.\. /.test(want)) {
    const squash = s => s.replace(/ +\|/g, ' |').replace(/-+/g, '-');
    if (squash(want) === squash(got)) return true;
  }
  // Likewise when a subtree is moved past the end of a file that has no final newline.
  const tidy = s => s.replace(/(:END:\n)\n(?=\*)/g, '$1').replace(/\n+$/, '');
  if (/^(todo|clock-in|move-up|move-down)$/.test(c.op) && tidy(want) === tidy(got)) return true;
  // Emacs writes a wrong negative sum for a clock that starts in the future; the core refuses.
  if (c.op === 'clock-out' && got.startsWith('ERROR This clock starts in the future') && want.includes('=> -')) return true;
  // Emacs drops the space between CLOSED and DEADLINE when the entry between them is removed.
  return c.op === 'schedule' && want.replace(/\](?=DEADLINE)/, '] ') === got;
}
if (process.argv[1]?.endsWith('compare.mjs')) {
  const core = await import(process.argv[2]);
  const cases = JSON.parse(fs.readFileSync(process.argv[3]));
  const { now, answers } = JSON.parse(fs.readFileSync(process.argv[4]));
  const only = process.argv[5], show = Number(process.argv[6] ?? 2);
  const [y, m, d, h, mi] = now.split(/\D/).map(Number);
  const at = new Date(y, m - 1, d, h, mi);
  const stats = {}; let shown = 0;
  cases.forEach((c, i) => {
    const want = answers[i], got = answer(core, c, at);
    const s = (stats[c.op] ??= { ok: 0, bad: 0, known: 0, errors: 0 });
    if (want.startsWith('ERROR') && got.startsWith('ERROR')) { s.ok++; s.errors++; return; }
    if (want === got) { s.ok++; return; }
    if (known(c, want, got)) { s.known++; return; }
    s.bad++;
    if (only && c.op === only && shown++ < show) {
      fs.writeFileSync('/tmp/w', want + '\n'); fs.writeFileSync('/tmp/g', got + '\n');
      console.log(`--- case ${i}`, JSON.stringify({ ...c, text: undefined }), want.startsWith('ERROR') ? want : '', got.startsWith('ERROR') ? got : '');
      if (c.text && process.env.TEXT) console.log(c.text.split('\n').map((l, j) => `${j === c.line ? '>' : ' '}${l}`).join('\n').slice(0, 1500));
      const { execSync } = await_exec; console.log(execSync('diff /tmp/w /tmp/g || true').toString().slice(0, 1500));
    }
  });
  console.table(stats);
}
