// Writes random but repeatable test cases for Emacs to answer. See emacs.el.
import fs from 'node:fs';
let seed = Number(process.argv[3] ?? 1);
const rnd = () => { seed = (seed + 0x6d2b79f5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296; }; // mulberry32
const int = (a, b) => a + Math.floor(rnd() * (b - a + 1));
const pick = xs => xs[int(0, xs.length - 1)];
const chance = p => rnd() < p;
const z = n => String(n).padStart(2, '0');
const D = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const st = (d, time, a = '<', zz = '>', extra = '') => `${a}${d.getFullYear()}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${D[d.getDay()]}${time ? ` ${z(d.getHours())}:${z(d.getMinutes())}` : ''}${extra}${zz}`;
const day = () => new Date(2026, int(9, 11), int(1, 31), int(0, 23), int(0, 59));
const KW = ['TODO', 'AWAIT', 'BLOCKED', 'IDEA', 'DONE', 'CANCELED', 'MEETING', 'EVENT', 'ENDED', 'SKIPPED', '[ ]', '[-]', '[?]', '[x]'];
const WORDS = ['Wavefront', 'paper', 'review', 'call', 'fix: the pump', 'DM', 'gain', 'draft', '[[https://a.org][a link]]', 'α-test', '100%', 'notes_2', 'EFC', 'TODO'];
const words = n => Array.from({ length: n }, () => pick(WORDS)).join(' ');
const clock = (start, mins) => { const e = new Date(start.getTime() + mins * 60000); const m = Math.round((e - start) / 60000);
  return `CLOCK: ${st(start, 1, '[', ']')}--${st(e, 1, '[', ']')} => ${String(Math.floor(m / 60)).padStart(2)}:${z(m % 60)}`; };
const nov = t => !(t.getMonth() === 10 && t.getDate() === 1); // keep fixtures clear of the DST change

function file(opt = {}) {
  const out = [];
  if (chance(0.3)) out.push('#+TITLE: Test notes');
  if (chance(0.2)) out.push('#+FILETAGS: :base:');
  if (chance(0.4)) out.push('Some text first.', '');
  let level = 0;
  const n = int(3, 12);
  for (let i = 0; i < n; i++) {
    level = Math.max(1, Math.min(level + 1, int(1, 4)));
    const kw = chance(0.6) ? pick(opt.kw ?? KW) + ' ' : '';
    out.push(`${'*'.repeat(level)} ${kw}${chance(0.15) ? '[#A] ' : ''}${words(int(1, 5))}${chance(0.15) ? pick([' [/]', ' [%]', ' [0/3]']) : ''}${chance(0.25) ? ' :' + pick(['work', 'home', 'work:urgent']) + ':' : ''}`);
    const ind = chance(opt.indent ?? 0.2) ? '  ' : '';
    if (chance(0.45)) {
      const p = [];
      const extra = chance(opt.repeat ?? 0.15) ? ' ' + pick(['+1d', '.+1d', '++1w', '+1m', '.+2d', '++1d', '+1y', '+1w -2d']) : '';
      if (chance(0.6)) p.push(`SCHEDULED: ${st(day(), chance(0.4), '<', '>', extra)}`);
      if (chance(0.4) || !p.length) p.push(`DEADLINE: ${st(day(), chance(0.3))}`);
      if (chance(0.2)) p.unshift(`CLOSED: ${st(day(), 1, '[', ']')}`);
      out.push(ind + p.join(' '));
    }
    if (chance(0.3)) out.push(`${ind}:PROPERTIES:`, `${ind}:ID:       ab${i}`, ...(chance(0.2) ? [`${ind}:ORDERED:  t`] : []), ...(chance(0.3) ? [`${ind}:Effort:   1:30`] : []), `${ind}:END:`);
    if (chance(opt.clocks ?? 0.6)) {
      const c = [];
      for (let k = int(1, 4); k > 0; k--) { let d = day(); while (!nov(d)) d = day(); if (chance(0.4)) d = new Date(2026, 11, int(12, 18), int(0, 9), int(0, 59)); c.push(ind + clock(d, pick([0, 1, 5, 30, 45, 61, 90, 480, 1500]))); }
      if (chance(0.2)) c.push(`${ind}- State "DONE"       from "TODO"       ${st(day(), 1, '[', ']')}`);
      if (chance(0.85)) out.push(`${ind}:LOGBOOK:`, ...c, `${ind}:END:`); else out.push(...c.filter(x => x.includes('CLOCK')));
    }
    if (chance(0.15)) out.push('#+begin_example', clock(new Date(2026, 11, 17, 3), 60), '#+end_example');
    if (chance(0.6)) out.push(`Body ${words(4)}`);
    if (chance(0.15)) out.push(`Meet ${st(day(), 1, '<', '>')}`);
    if (chance(0.4)) out.push('');
    if (chance(0.1)) out.push('');
  }
  return out.join('\n') + (chance(0.9) ? '\n' : '');
}
const cases = [];
const heads = t => t.split('\n').flatMap((l, i) => (/^\*+ /.test(l) ? [i] : []));
const add = c => cases.push(c);
const N = Number(process.argv[4] ?? 150);
for (let i = 0; i < N; i++) {
  const t = file(); const h = pick(heads(t));
  add({ op: 'clock-in', text: t, line: h });
}
for (let i = 0; i < N; i++) {
  let t = file({ clocks: 0.3 }).split('\n'); const h = pick(heads(t.join('\n')));
  const s = chance(0.2) ? '[2026-12-18 Fri 10:37]' : st(new Date(2026, 11, int(16, 18), int(0, 9), int(0, 59)), 1, '[', ']');
  const ind = chance(0.2) ? '  ' : '';
  let at = h + 1; while (/^\s*(CLOSED|SCHEDULED|DEADLINE):/.test(t[at] ?? '')) at++;
  if (/^\s*:PROPERTIES:/.test(t[at] ?? '')) { while (!/:END:/.test(t[at])) at++; at++; }
  if (/:LOGBOOK:/.test(t[at] ?? '')) t.splice(at + 1, 0, /^\s*/.exec(t[at])[0] + `CLOCK: ${s}`); else t.splice(at, 0, `${ind}:LOGBOOK:`, `${ind}CLOCK: ${s}`, `${ind}:END:`);
  t = t.join('\n');
  const open = t.split('\n').findIndex(l => /CLOCK: \[[^\]]*\]$/.test(l));
  add({ op: pick(['clock-out', 'clock-out', 'clock-cancel']), text: t, line: open });
}
for (let i = 0; i < N * 2; i++) {
  const t = file({ repeat: 0.5, clocks: 0.3, kw: KW }); const h = pick(heads(t));
  add({ op: 'todo', text: t, line: h, to: pick([...KW, 'DONE', 'DONE', 'DONE', '[x]', '']), logdone: chance(0.3) });
}
for (let i = 0; i < N; i++) {
  const t = file({ repeat: 0.4, clocks: 0.2 }); const h = pick(heads(t));
  add({ op: pick(['schedule', 'deadline']), text: t, line: h, when: chance(0.15) ? '' : pick(['2026-12-24', '2026-12-24 14:00', '2027-01-03 09:30']) });
}
const DATES = ['fri', 'mon', '+3d', '+1w', '-2d', '+2m', '++5d', '12-24', '1-5', '2027-2-14', '9/15', '24', '3', 'sep 15', '14:00', 'fri 14:00', '2pm', '+1 10:30', 'w4 tue', 'w5', '2026-w52-3', '.', '+2tue', '-fri', '12/25 8:15', 'dec 30', '22 feb 2027', '12:45', 'wed', '+1', '-', '5-6', '31', '18', '17', 'mar', '9:30-10:15', 'tue 11am-1pm', '14:00+1:30', '+3mon', '1.2.', '6.1.2027', 'feb 29', '26-12-31', '++1w', '--3'];
for (const input of DATES) for (const current of ['', '2026-12-30 Wed', '2026-11-10 Tue 16:20']) add({ op: 'read-date', input, current });
const BLOCKS = ['today', 'yesterday', 'today-2', 'thisweek', 'lastweek', 'thisweek-2', 'thismonth', 'lastmonth', 'thismonth-2', 'thisyear', 'lastyear', 'untilnow', '2026', '2026-11', '2026-W50', '2026-Q4', '2026-12-17', 'thisq', 'lastq', 'thisyear-1', 'today+0'];
for (const b of BLOCKS) { const t = file({ clocks: 0.9 }); add({ op: 'table', text: t, line: 0, params: `:maxlevel 3 :block ${b}`, place: 'end' }); }
for (let i = 0; i < N * 2; i++) {
  const t = file({ clocks: 0.8 });
  const o = [];
  if (chance(0.8)) o.push(`:maxlevel ${pick([1, 2, 3, 4, 0, 9])}`);
  if (chance(0.6)) o.push(`:scope ${pick(['file', 'nil', 'subtree', 'tree', 'tree1', 'tree2'])}`);
  if (chance(0.5)) o.push(`:block ${pick(BLOCKS)}`); else if (chance(0.3)) o.push(':tstart "<2026-12-10 Thu>" :tend "<2026-12-18 Fri 08:00>"'); else if (chance(0.2)) o.push(':tstart "<-1w>" :tend "<now>"');
  for (const [k, v] of [[':emphasize', ['t', 'nil']], [':link', ['nil']], [':level', ['t', 'nil']], [':indent', ['nil', 't']], [':compact', ['t']], [':formula', ['%']], [':tcolumns', ['1', '2']],
    [':narrow', ['20!', 'nil', '15!', '30']], [':tags', ['t']], [':match', ['"work"', '"-work"', '"work|home"', '"work+urgent"', '"work-urgent"']], [':timestamp', ['t']], [':properties', ['("Effort")', '("ID" "Effort")']]]) if (chance(0.13)) o.push(`${k} ${pick(v)}`);
  add({ op: 'table', text: t, line: 0, params: o.join(' '), place: pick(['end', 'middle']) });
}
for (let i = 0; i < N / 3; i++) add({ op: 'table', text: file({ clocks: 0.9 }), line: 0, place: 'end',
  params: `:maxlevel 2 :block ${pick(['thisweek', 'lastweek', 'thismonth', '2026-W50'])} :step ${pick(['day', 'week', 'day'])}${chance(0.6) ? ' :stepskip0 t' : ''}` });
for (let i = 0; i < N; i++) { const t = file({ clocks: 0.3 }); add({ op: pick(['promote', 'demote', 'move-up', 'move-down']), text: t, line: pick(heads(t)) }); }
for (let i = 0; i < N; i++) {
  const timed = chance(0.7);
  const s = chance(0.5) ? st(day(), timed, '<', '>', pick(['', ' +1w', timed ? '-23:50' : ''])) : clock(new Date(2026, 11, 10, int(1, 20), int(0, 59)), 75);
  add({ op: 'nudge', text: s + '\n', line: 0, ch: pick([1, 3, 5, 6, 8, 9, 11, 13, 15, 16, 17, 18, 19, 20].map(x => x + (s[0] === 'C' ? 7 : 0)).filter(x => x < (s[0] === 'C' ? 28 : s.length - 1)).concat(s[0] === 'C' ? [31, 34, 37, 40, 47, 49, 50] : [])), up: chance(0.5) });
}
for (let i = 0; i < N; i++) {
  const rows = ['* List [/]']; const b = () => pick(['[ ]', '[X]', '[ ]']);
  for (let k = int(1, 4); k > 0; k--) { const kids = int(0, 3); const box = []; for (let j = 0; j < kids; j++) box.push(b());
    rows.push(`- ${kids ? (box.every(x => x === '[X]') ? '[X]' : box.every(x => x === '[ ]') ? '[ ]' : '[-]') : b()} item ${k}${chance(0.4) ? ' [%]' : ''}`); box.forEach((x, j) => rows.push(`  - ${x} sub ${j}`)); }
  const leaf = rows.flatMap((l, j) => (j && !(rows[j + 1] ?? '').startsWith('  -') || l.startsWith('  -') ? [j] : [])).filter(j => j > 0);
  add({ op: 'checkbox', text: rows.join('\n') + '\n', line: pick(leaf) });
}
fs.writeFileSync(process.argv[2], JSON.stringify(cases.map(c => { const o = {}; for (const k in c) if (c[k] !== undefined) o[k] = c[k]; return o; })));
console.log(cases.length, 'cases');
