// Random files, read by Emacs and by us.  node agenda-compare.mjs [rounds]
import { execFileSync } from 'node:child_process'; import fs from 'node:fs'; import { build } from 'esbuild';
await build({ entryPoints: ['../src/index.ts'], bundle: true, format: 'esm', outfile: '/tmp/core-ag.mjs', logLevel: 'error' }); const core = await import('/tmp/core-ag.mjs');
let seed = +(process.argv[3] ?? 7); const rnd = n => { seed = (seed * 1103515245 + 12345) % 2147483648; return Math.floor(seed / 2147483648 * n); }, pick = a => a[rnd(a.length)];
const cfg = { ...core.defaultConfig, todoKeywords: [['TODO(t)', 'WAIT(w)', '|', 'DONE(d)']] }; let bad = 0, total = 0;
for (let r = 0; r < +(process.argv[2] ?? 30); r++) {
  const today = core.addDays('2026-12-20', rnd(500) - 250), near = () => core.addDays(today, rnd(70) - 40), st = (extra = '') => { const t = core.fromDate(core.dayOf(near()), true, false); return core.formatTimestamp({ ...t, cookies: extra, ...(rnd(3) ? {} : { hour: rnd(24), minute: rnd(12) * 5 }) }); };
  const cookie = () => pick(['', '', '', '', '+1w', '+3d', '++1m', '.+2d', '+1y', '-3d', '-2w', '+1m -5d', '+2w -0d']);
  let t = ''; for (let i = 0; i < 25; i++) {
    const p = []; if (!rnd(2)) p.push(`DEADLINE: ${st(cookie())}`); if (!rnd(2)) p.push(`SCHEDULED: ${st(cookie())}`); const state = pick(['TODO ', 'WAIT ', 'DONE ', '', 'TODO ']); if (state === 'DONE ') p.unshift(`CLOSED: ${core.formatTimestamp({ ...core.fromDate(core.dayOf(near()), false, false), hour: 10, minute: 5 })}`);
    t += `${i % 9 ? '*'.repeat(1 + rnd(3)) : '*'} ${state}${i % 9 ? pick(['', '', '', '[#A] ']) : 'COMMENT '}Item ${i}${rnd(6) ? '' : ' ' + st(pick(['', '+1w'])).replace(/ \d\d:\d\d/, '')}\n${p.length ? p.join(' ') + '\n' : ''}${rnd(4) ? '' : `text ${st(pick(['', '', '+1w']))} more ${rnd(2) ? st() : ''}\n`}${rnd(8) ? '' : (d => `from <${d} Mon>--<${core.addDays(d, 1 + rnd(5))} Mon>\n`)(near())}${rnd(9) ? '' : `#+begin_src x\n${st()}\n#+end_src\n`}${rnd(9) ? '' : `# ${st()}\n`}`;
  }
  const file = '/home/claude/agcmp/a.org', days = [today, ...Array.from({ length: 5 }, (_, i) => core.addDays(today, i - 2)).filter(d => d !== today)]; fs.writeFileSync(file, t); fs.writeFileSync('/home/claude/agcmp/in.json', JSON.stringify({ file, today, days }));
  execFileSync('emacs', ['--batch', '-l', 'agenda.el', '/home/claude/agcmp/in.json', '/home/claude/agcmp/out.json'], { stdio: 'ignore' });
  const KIND = { deadline: 'deadline', 'upcoming-deadline': 'deadline', scheduled: 'scheduled', 'past-scheduled': 'scheduled', timestamp: 'event', block: 'event', closed: 'closed' };
  const theirs = JSON.parse(fs.readFileSync('/home/claude/agcmp/out.json', 'utf8')).map(([day, type, line, extra, time]) => { const n = +(/\d+/.exec(extra) ?? [0])[0], off = /^In/.test(extra) ? n : /ago/.test(extra) ? -n : /^Sched\./.test(extra) ? -n : 0; return `${day} ${KIND[type]} ${line} ${off} ${type === 'block' ? '' : (/(\d+):(\d\d)/.exec(time) ?? []).slice(1).map((x, i) => i ? x : +x).join(':')}`; }).sort();
  // Without its cache, org 9.6 lists tasks under a COMMENT heading, and with it, it loses deadlines. Its manual says they are left out.
  const tree = new core.Doc(t.split('\n'), cfg), hidden = x => { for (let h = tree.headingAt(+x.split(' ')[2] - 1); h; h = h.parent) if (/^COMMENT/.test(h.title)) return true; return false; };
  for (let i = theirs.length - 1; i >= 0; i--) if (hidden(theirs[i])) theirs.splice(i, 1);
  const ours = core.agendaItems([{ path: file, name: 'a.org', doc: new core.Doc(t.split('\n'), cfg) }], days, today, cfg).map(i => `${i.day} ${i.kind} ${i.line + 1} ${i.kind === 'event' ? 0 : i.off} ${i.start === undefined ? '' : `${Math.floor(i.start / 60)}:${String(i.start % 60).padStart(2, '0')}`}`).sort();
  if (process.env.SHOW == r) console.log(t.split('\n').map((l, i) => `${i + 1} ${l}`).filter(l => /^\d+ \*/.test(l)).join('\n'));
  if (process.env.SAVE) (globalThis.kept ??= []).push({ text: t, today, days, theirs });
  const a = theirs.filter(x => !ours.includes(x)), b = ours.filter(x => !theirs.includes(x)); total += theirs.length;
  if (a.length || b.length || theirs.length !== ours.length) { bad++; if (bad < 4) { console.log(`round ${r}, today ${today}\n only Emacs:`, a.slice(0, 6), '\n only ours:', b.slice(0, 6)); for (const x of [...a, ...b].slice(0, 3)) { const l = +x.split(' ')[2]; console.log('   ', t.split('\n').slice(l - 1, l + 3).join(' / ')); } } }
}
console.log(`${total} entries, ${bad} rounds differ`);
if (process.env.SAVE) fs.writeFileSync('fixtures/agenda.json', JSON.stringify(globalThis.kept) + '\n');
