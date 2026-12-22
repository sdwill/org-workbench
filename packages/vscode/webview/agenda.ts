// The agenda: tasks in groups on one page; clocked time on a day grid and a month calendar on the other (v v). VS Code sends what to show; each change goes back as an edit of the notes.
import * as org from '../../core/src';
import { agendaKeys, commands, general, letters, windowKeys } from '../keys.mjs';
import { $, app, attempt, esc, HostSettings, hours, say, watchTheme } from './app';
import { ask, askDate, askWhen, Item } from './ask';
import { order, pretty, strokeOf } from './stroke';
import { clockHtml } from './tables';

declare function acquireVsCodeApi(): { postMessage(m: unknown): void; getState(): unknown; setState(s: unknown): void };
const host = acquireVsCodeApi(); app.post = m => host.postMessage(m); app.focus = () => $('page').focus();

type Task = org.AgendaItem & { text: string };
type Entry = org.AgendaClock & { head: string };
interface Data {
  today: string; days: string[]; month: string; files: { path: string; name: string }[]; clocks: Entry[]; fixed: Task[]; ranges: org.AgendaRange[]; report: string[]; problem?: string; undo?: string;
  running?: { file: number; line: number; text: string; title: string; start: number }; groups: { name: string; items: Task[] }[]; states: { name: string; key?: string; done: boolean }[][];
  cells: { day: string; sums: number[]; due: { title: string; kind: string; file: number; done: boolean }[] }[];
}
/** The agenda has two pages: the tasks, and the calendar (clocked time and the month). */
interface Kept { span: 'day' | 'weekdays' | 'week'; by: 'group' | 'file'; month: boolean; report: boolean; view: 'tasks' | 'calendar'; resolve: boolean }
const S: Kept & { day: string; shown: string; sel: number } = { span: 'day', by: 'group', month: true, report: true, view: 'tasks', resolve: false, ...(host.getState() as Partial<Kept> | undefined ?? {}), day: '', shown: '', sel: -1 };
const isSet = !!host.getState(); if ((S.span as string) === '3days') S.span = 'weekdays'; // kept from before the weekdays replaced the three days
let D: Data | undefined, dragging = false, late: Data | undefined;
/** The time of day (minutes) at the top of the day grid; undefined until worked out for the days shown. */
let topAt: number | undefined, setTop = -1, setHigh = -1;

// ---- Times as minutes on the clock's face, so that a day is always 24 hours ----
const wall = (ms: number) => { const d = new Date(ms); return Date.UTC(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes()) / 6e4; };
const moment = (m: number) => { const d = new Date(m * 6e4); return +new Date(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate(), d.getUTCHours(), d.getUTCMinutes()); };
const dayStart = (key: string) => { const [y, m, d] = key.split('-').map(Number); return Date.UTC(y, m - 1, d) / 6e4; };
const face = (m: number) => { const x = ((m % 1440) + 1440) % 1440; return `${Math.floor(x / 60)}:${String(x % 60).padStart(2, '0')}`; };
const words = (key: string, o: Intl.DateTimeFormatOptions) => org.dayOf(key).toLocaleDateString('en-GB', o);
const short = (key: string) => words(key, { weekday: 'short', day: 'numeric', month: 'short', ...(key.slice(0, 4) !== D!.today.slice(0, 4) ? { year: 'numeric' } : {}) }).replace(',', '');
const colour = (file: number) => `--c:var(--a${file % 6 + 1})`;
const gap = (a: string, b: string) => Math.round((dayStart(b) - dayStart(a)) / 1440);

function keep() { host.setState({ span: S.span, by: S.by, month: S.month, report: S.report, view: S.view, resolve: S.resolve } satisfies Kept); }
function get() { keep(); app.post({ type: 'get', span: S.span, day: S.day, month: S.shown }); }
let lastDay = ''; // the date J goes to: the one last focused in the month, or the day last shown
function go(day: string) { S.day = day; lastDay = day; S.shown = day.slice(0, 7); get(); }
const step = (n: number) => go(org.addDays(S.day, n * (S.span === 'day' ? 1 : 7)));
const at = (file: number, line: number, text: string) => ({ path: D!.files[file].path, line, text });

// ---- Drawing ----
const seg = (id: string, items: [string, string][], now: string) => `<span class="seg" role="group" data-seg="${id}">${items.map(([k, t]) => `<button data-k="${k}" aria-pressed="${k === now}">${t}</button>`).join('')}</span>`;
function top() {
  const d = D!, r = d.running, first = d.days[0], last = d.days[d.days.length - 1];
  $('top').innerHTML = `<span class="seg"><button data-go="-1" aria-label="Earlier">‹</button><button data-go="0">Today</button><button data-go="1" aria-label="Later">›</button></span>
    <h1>${d.days.length === 1 ? esc(words(first, { weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' }).replace(',', '')) : `${short(first)} to ${short(last)}`}</h1>
    ${seg('view', [['tasks', 'Tasks'], ['calendar', 'Calendar']], S.view)}${seg('span', [['day', 'Day'], ['weekdays', 'Weekdays'], ['week', 'Week']], S.span)}${S.view === 'tasks' ? seg('by', [['group', 'Groups'], ['file', 'Files']], S.by) : ''}
    <span id="run">${r ? `<i></i><button data-run>${esc(r.title)}</button> <b class="num">${hours(Math.max(0, Math.floor((Date.now() - r.start) / 6e4)))}</b> <button data-out>Clock out</button>` : '<span class="soft">No clock running</span>'}</span>`;
}
interface Piece { from: number; to: number; lane?: number; lanes?: number }
/** Things at the same time go side by side. */
function lay<T extends Piece>(all: T[]): T[] {
  all.sort((a, b) => a.from - b.from || b.to - a.to); let group: T[] = [], end = -Infinity;
  const close = () => { const n = Math.max(0, ...group.map(g => g.lane! + 1)); for (const g of group) g.lanes = n; group = []; };
  for (const p of all) { if (p.from >= end) close(); const used = group.filter(g => g.to > p.from).map(g => g.lane!); let l = 0; while (used.includes(l)) l++; p.lane = l; group.push(p); end = Math.max(end === -Infinity ? p.to : end, p.to); }
  close(); return all;
}
const LEAST = 15; // minutes that a block is drawn high at least
/** Where a finished entry ends as the next one starts, within a day: [entry, next]. The next can be the running clock. */
function seams(s: number) {
  const out: [number, number][] = [];
  blocks.forEach((b, c) => { if (b.end === undefined || b.z <= s || b.z >= s + 1440) return; const o = blocks.findIndex(x => x !== b && x.a === b.z && x.z > x.a); if (o >= 0) out.push([c, o]); });
  return out;
}
type Shown = Piece & { c?: number; i?: org.AgendaItem; x?: number; r?: number; gap?: boolean };
/**
 * Clock resolution (c r): the stretches of a day that no entry covers, from the first entry that starts that day to the end of
 * the last one. An entry still running ends now. What runs on from the night before covers time but doesn't start the day.
 * A range (an interruption) covers its time too, but only clock entries start and end the day.
 */
const gapsOf = (s: number) => org.clockGaps(blocks.map(b => ({ start: b.a, end: b.z })), spans.map(r => ({ start: r.a, end: r.z })), s, s + 1440);
const gapText = (g: { from: number; to: number }) => `Nothing clocked from ${face(g.from)} to ${face(g.to)}, ${hours(g.to - g.from)}`;
type Block = Entry & { a: number; z: number };
let blocks: Block[] = [], spans: (org.AgendaRange & { a: number; z: number })[] = [];
/** A range's times: on another day than the one it is drawn on, with that day. */
const rangeText = (r: { a: number; z: number; title: string }, s: number) => {
  const end = (m: number) => (m >= s && m <= s + 1440 ? face(m) : `${words(org.dayKey(new Date(moment(m))), { weekday: 'short', day: 'numeric' }).replace(',', '')} ${face(m)}`);
  return `${r.title}, ${end(r.a)} to ${end(r.z)}, ${hours(r.z - r.a)}`;
};
/** For VS Code's menu on a right click (webview/context in the manifest). */
const menu = (piece: string) => `data-vscode-context="${esc(JSON.stringify({ webviewSection: 'clock', piece, preventDefaultContextMenuItems: true }))}"`;
function grid() {
  const d = D!, box = $('grid'), now = wall(Date.now());
  blocks = d.clocks.map(c => ({ ...c, a: wall(c.start), z: c.end === undefined ? now : wall(c.end) }));
  spans = (d.ranges ?? []).map(r => ({ ...r, a: wall(r.start), z: wall(r.end) }));
  const cols = `grid-template-columns:repeat(${d.days.length},minmax(0,1fr))`;
  const head = d.days.map(k => {
    const s = dayStart(k), min = blocks.reduce((n, b) => n + Math.max(0, Math.min(b.z, s + 1440) - Math.max(b.a, s)), 0), gaps = S.resolve ? gapsOf(s) : [];
    const missing = gaps.length ? ` <span class="gaps num" title="Not clocked between the first entry and the last">${gaps.length === 1 ? '1 gap' : `${gaps.length} gaps`}, ${hours(gaps.reduce((n, g) => n + g.to - g.from, 0))}</span>` : '';
    return `<div class="dh${k === d.today ? ' now' : ''}"><div>${d.days.length > 1 ? `<button data-day="${k}">${words(k, { weekday: 'short', day: 'numeric' }).replace(',', '')}</button>` : 'Clocked'} <span class="num soft">${min || d.days.length === 1 ? hours(min) : ''}</span>${missing}</div></div>`;
  }).join('');
  const body = d.days.map((k, n) => {
    const s = dayStart(k), e = s + 1440, all: Shown[] = [];
    blocks.forEach((b, c) => { if (b.a < e && (b.z > s || b.a >= s)) all.push({ c, from: Math.max(b.a, s), to: Math.max(Math.min(b.z, e), Math.max(b.a, s) + LEAST) }); });
    d.fixed.forEach((i, x) => { if (i.day === k && i.start !== undefined) all.push({ i, x, from: s + i.start, to: s + Math.max(i.end ?? i.start + 30, i.start + LEAST) }); });
    spans.forEach((r, x) => { if (r.a < e && r.z > s) all.push({ r: x, from: Math.max(r.a, s), to: Math.max(Math.min(r.z, e), Math.max(r.a, s) + LEAST) }); });
    if (S.resolve) for (const g of gapsOf(s)) all.push({ ...g, gap: true });
    const sides = new Map<number, string>();
    return `<div class="day" data-n="${n}">${lay(all).map(p => {
      const side = `left:calc(${(p.lane! / p.lanes!) * 100}% + 1px);width:calc(${100 / p.lanes!}% - 3px);`; if (p.c !== undefined) sides.set(p.c, side);
      // As high as it really is, however short: a minute or two is what there is most to find.
      if (p.gap) return `<div class="gap${p.to - p.from < 21 ? ' thin' : ''}" tabindex="0" role="button" data-g="${p.from}" ${menu(`g:${p.from}`)} data-to="${p.to}" style="${side}top:calc(${(p.from - s) / 60}*var(--hour));height:calc(${(p.to - p.from) / 60}*var(--hour))" aria-label="${gapText(p)}">${p.to - p.from >= 21 ? `<span class="num">${hours(p.to - p.from)} not clocked</span>` : ''}</div>`;
      if (p.i) return `<div class="plan${p.i.done ? ' done' : ''}" tabindex="0" role="button" data-p="${p.x}" data-at="${p.i.file}:${p.i.line}" style="${side}top:calc(${(p.from - s) / 60}*var(--hour));height:calc(${(p.to - p.from) / 60}*var(--hour) - 1px);${colour(p.i.file)}" aria-label="${esc(p.i.title)}"><b>${face(p.i.start!)}</b> ${esc(p.i.title)}</div>`;
      if (p.r !== undefined) { const r = spans[p.r], text = rangeText(r, s), long = p.to - p.from; return `<div class="plan range${long < 40 ? ' thin' : ''}" tabindex="0" role="button" data-r="${p.r}" data-at="r:${r.file}:${r.line}:${r.start}" style="${side}top:calc(${(p.from - s) / 60}*var(--hour));height:calc(${long / 60}*var(--hour) - 1px);${colour(r.file)}" aria-label="${esc(text)}"><b>${esc(r.title)}</b> <small class="num">${r.a >= s ? face(r.a) : '…'} to ${r.z <= e ? face(r.z) : '…'}</small></div>`; }
      const b = blocks[p.c!]; return `<div class="ev${b.end === undefined ? ' run' : ''}" tabindex="0" role="button" data-c="${p.c}" ${menu(`c:${p.c}`)} data-n="${n}" style="${side}${colour(b.file)}"><u></u><span class="in"></span><u></u></div>`;
    }).join('')}${seams(s).map(([c, o]) => `<div class="seam" data-seam="${c}" data-o="${o}" style="${sides.get(c) ?? ''}top:calc(${(blocks[c].z - s) / 60}*var(--hour))" title="Drag to move where ${esc(blocks[c].title)} ends and ${esc(blocks[o].title)} starts; with Alt, only the one you grab"></div>`).join('')}${k === d.today ? `<div class="nowl" style="top:calc(${(now - s) / 60}*var(--hour))"></div>` : ''}</div>`;
  }).join('');
  box.innerHTML = `<div class="heads" style="${cols}">${head}</div><div class="hours"><div class="days" style="${cols}">${Array.from({ length: 23 }, (_, i) => `<span class="hr num" style="top:calc(${i + 1}*var(--hour))">${i + 1}:00</span>`).join('')}${body}</div></div>`;
  for (const e of box.querySelectorAll<HTMLElement>('.ev')) place(e);
  const h = box.querySelector<HTMLElement>('.hours')!;
  // The scroll is kept as a time of day, not in pixels: the height of an hour changes when the stylesheet comes in, and a
  // hidden grid has none, so it is put back each time the grid changes size. Scrolling by hand moves it.
  topAt ??= startOf(); toTop(h);
  // Only a scroll at the height it was set for is the user's: one that comes with a change of height is the browser keeping its place.
  h.addEventListener('scroll', () => { if (!h.scrollHeight) return; if (h.scrollHeight !== setHigh) return toTop(h); if (Math.abs(h.scrollTop - setTop) > 1) topAt = (h.scrollTop / (h.scrollHeight / 24)) * 60; });
  sized.disconnect(); sized.observe(box); sized.observe(h.firstElementChild!);
}
/** An hour above the first clocked entry or deadline in the days shown; with none, 8:00, or now if earlier. */
function startOf() {
  const d = D!, s0 = dayStart(d.days[0]), starts = [...blocks.filter(b => b.a >= s0).map(b => b.a % 1440), ...d.fixed.filter(i => i.start !== undefined).map(i => i.start!), ...spans.filter(r => r.a >= s0).map(r => r.a % 1440)];
  const first = starts.length ? Math.min(...starts) : d.days.includes(d.today) ? Math.min(wall(Date.now()) % 1440, 8 * 60) : 8 * 60;
  return Math.max(0, first - 60);
}
function toTop(h: HTMLElement) { if (topAt === undefined || !h.scrollHeight) return; h.scrollTop = (topAt / 60) * (h.scrollHeight / 24); setTop = h.scrollTop; setHigh = h.scrollHeight; }
const sized = new ResizeObserver(() => { const h = $('grid').querySelector<HTMLElement>('.hours'); if (h) toTop(h); });
/** Put a block where its entry says. */
function place(e: HTMLElement) {
  const b = blocks[+e.dataset.c!], s = dayStart(D!.days[+(e.parentElement as HTMLElement).dataset.n!]), from = Math.max(b.a, s), to = Math.min(Math.max(b.z, from), s + 1440), long = to - from;
  e.style.top = `calc(${(from - s) / 60}*var(--hour))`; e.style.height = `calc(${Math.max(long, LEAST) / 60}*var(--hour) - 1px)`; e.hidden = b.a >= s + 1440 || (b.z <= s && b.a < s);
  const when = b.end === undefined ? `since ${face(b.a)}` : `${face(b.a)} to ${face(b.z)}`, text = `${b.title}, ${when}, ${hours(Math.max(0, b.z - b.a))}`;
  e.querySelector('.in')!.innerHTML = `<b>${esc(b.title)}</b> <small class="num">${when}</small>`; e.setAttribute('aria-label', text); e.classList.toggle('thin', long < 40); e.classList.toggle('tiny', long < 21);
}

let flat: Task[] = [];
const same = (a: Task, b: Task) => a.file === b.file && a.line === b.line && a.kind === b.kind;
function when(i: Task): string {
  const n = gap(D!.today, i.date), t = i.start !== undefined ? face(i.start) : '', days = `${Math.abs(n)} ${Math.abs(n) === 1 ? 'day' : 'days'}`;
  const day = n === 0 ? 'today' : n === 1 ? 'tomorrow' : n === -1 ? 'yesterday' : n > 1 && n < 15 ? `in ${days}` : n < -1 ? `${days} ago` : short(i.date);
  if (i.kind === 'deadline') return n < 0 && !i.done ? `${days} overdue` : `due ${day}${t && ` at ${t}`}`;
  if (i.kind === 'closed') return `finished ${day}${t && ` at ${t}`}`;
  return `${i.kind === 'scheduled' ? 'scheduled ' : ''}${day}${t && ` at ${t}${i.end !== undefined ? ` to ${face(i.end)}` : ''}`}`;
}
const states = (i: { todo?: string }) => /^(NEXT|ACTIVE|STRT|STARTED|DOING|PROG\w*|READING)$/i.test(i.todo!) ? ' next' : /^(A?WAIT\w*|HOLD|BLOCKED|PAUSED|IDEA)$/i.test(i.todo!) ? ' wait' : '';
function list() {
  const d = D!, old = flat[S.sel], seen: Task[] = [], groups = d.groups.map(g => ({ name: g.name, items: g.items.filter(i => { if (seen.some(x => same(x, i))) return false; seen.push(i); return true; }) })).filter(g => g.items.length);
  const use = S.by === 'group' ? groups : d.files.map((f, n) => ({ name: f.name, items: seen.filter(i => i.file === n) })).filter(g => g.items.length);
  flat = use.flatMap(g => g.items); if (old) { const k = flat.findIndex(i => same(i, old)); S.sel = k >= 0 ? k : Math.min(S.sel, flat.length - 1); }
  let n = 0;
  $('list').innerHTML = `${d.problem ? `<p class="problem">${esc(d.problem)} <button data-settings>Open settings</button></p>` : ''}${use.map(g => `<h2>${esc(g.name)} <span class="soft num">${g.items.length}</span></h2>${g.items.map(i => { const k = n++; return `<div class="it${k === S.sel ? ' here' : ''}${i.done ? ' done' : ''}" data-i="${k}" style="${colour(i.file)}"><i title="${esc(d.files[i.file].name)}"></i>${i.todo ? `<button class="o-kw${i.done ? ' done' : states(i)}" data-todo tabindex="-1" aria-label="Change state: ${esc(i.todo)}">${esc(i.todo)}</button>` : ''}<button class="t" data-open tabindex="-1">${i.priority ? `<b class="pri">${esc(i.priority)}</b> ` : ''}${esc(i.title)}</button>${i.tags.map(t => `<span class="o-tag">${esc(t)}</span>`).join('')}<span class="w${i.date < d.today && !i.done && i.kind === 'deadline' ? ' late' : ''}">${esc(when(i))}</span></div>`; }).join('')}`).join('') || (d.problem ? '' : '<p class="soft">Nothing is due or scheduled.</p>')}${S.report && d.report.length ? `<h2>Clock report</h2>${clockHtml(d.report)}` : ''}`;
}
function month() {
  const d = D!; $('page').classList.toggle('nomonth', !S.month); $('month').hidden = !S.month || S.view !== 'calendar'; if ($('month').hidden) return;
  const most = Math.max(240, ...d.cells.map(c => c.sums.reduce((a, b) => a + b, 0))), total = d.cells.filter(c => c.day.startsWith(d.month)).reduce((n, c) => n + c.sums.reduce((a, b) => a + b, 0), 0);
  $('month').innerHTML = `<div class="mh"><h2>${words(`${d.month}-01`, { month: 'long', year: 'numeric' })}</h2><span class="soft num">${hours(Math.round(total))} clocked</span><span class="seg"><button data-month="-1" aria-label="Earlier month">‹</button><button data-month="1" aria-label="Later month">›</button></span></div>
    <div class="cal">${d.cells.slice(0, 7).map(c => `<span class="wd soft">${words(c.day, { weekday: 'short' })}</span>`).join('')}${d.cells.map(c => {
      const sum = c.sums.reduce((a, b) => a + b, 0), min = Math.round(sum), due = c.due.filter(x => !x.done);
      return `<button data-day="${c.day}" class="${[c.day.startsWith(d.month) ? '' : 'out', c.day === d.today ? 'today' : '', d.days.includes(c.day) ? 'sel' : ''].join(' ')}" aria-label="${short(c.day)}${min ? `, ${hours(min)} clocked` : ''}${due.length ? `, ${due.length} due` : ''}"><span class="n"><b class="num">${+c.day.slice(8)}</b><span class="soft num">${due.length > 1 ? `${due.length} due${min ? ', ' : ''}` : ''}${min ? hours(min) : ''}</span></span>${due.slice(0, 1).map(x => `<span class="due" style="${colour(x.file)}">${esc(x.title)}</span>`).join('')}${min ? `<span class="bar" style="width:${Math.max(6, (sum / most) * 100)}%">${c.sums.map((s, f) => s ? `<i style="${colour(f)};flex:${s}"></i>` : '').join('')}</span>` : ''}</button>`;
    }).join('')}</div>`;
}
/** Show one page or the other. */
function page() { const p = $('page'); p.classList.toggle('tasks', S.view === 'tasks'); p.classList.toggle('calendar', S.view === 'calendar'); $('grid').hidden = S.view !== 'calendar'; $('list').hidden = S.view !== 'tasks'; }
function draw() {
  if (!D) return; page(); const was = tipOn ? tipBy : undefined;
  // What had the focus gets it back once drawn again: a block, a deadline or a date in the month.
  const f = document.activeElement as HTMLElement | null, b = f?.dataset.c !== undefined ? blocks[+f.dataset.c] : undefined, plan = f?.dataset.at, gap = f?.dataset.g, day = f?.closest('#month') ? f.dataset.day : undefined, head = f?.closest('#grid .dh') ? f.dataset.day : undefined;
  top(); grid(); list(); month();
  const want = wantGrid && D.days.includes(wantGrid.day) ? wantGrid : undefined; if (want) wantGrid = undefined;
  if (want) land(want.day, want.time);
  else if (b) { const k = blocks.findIndex(x => x.file === b.file && x.line === b.line); $('grid').querySelector<HTMLElement>(`[data-c="${k}"]`)?.focus({ preventScroll: true }); }
  else if (plan) $('grid').querySelector<HTMLElement>(`.plan[data-at="${plan}"]`)?.focus({ preventScroll: true });
  else if (gap) $('grid').querySelector<HTMLElement>(`.gap[data-g="${gap}"]`)?.focus({ preventScroll: true });
  else if (head) $('grid').querySelector<HTMLElement>(`.dh [data-day="${head}"]`)?.focus({ preventScroll: true });
  else if (wantDay) { into(cell(wantDay)); wantDay = ''; } else if (day) cell(day)?.focus({ preventScroll: true });
  if (document.hasFocus() && $('ask').hidden && (!document.activeElement || document.activeElement === document.body)) app.focus();
  tipAgain(was);
}

// ---- Moving around the calendar with h j k l ----
const pieces = () => [...$('grid').querySelectorAll<HTMLElement>('.ev, .plan, .gap')].filter(e => !e.hidden);
const cell = (day: string) => $('month').querySelector<HTMLElement>(`.cal [data-day="${day}"]`);
const onCell = () => !!(document.activeElement as HTMLElement | null)?.closest?.('#month .cal [data-day]');
const onPiece = () => { const e = document.activeElement as HTMLElement | null; return S.view === 'calendar' && e?.matches?.('#grid .ev, #grid .plan, #grid .gap') ? e : undefined; };
let wantDay = ''; // a date in another month, to be focused once that month is drawn
function into(e: HTMLElement | null | undefined) { if (!e) return false; e.focus({ preventScroll: true }); e.scrollIntoView({ block: 'nearest' }); corner(); return true; }
/** J: the date last focused in the month, or the day shown; another month is drawn first if need be. */
function toMonth() {
  if ($('month').hidden) return;
  const to = lastDay || S.day;
  if (into(cell(to))) return;
  wantDay = to; S.shown = to.slice(0, 7); get();
}
/** Days or weeks in the month; past its edge, into the next or last month. */
function inMonth(by: number) {
  const to = org.addDays((document.activeElement as HTMLElement).dataset.day!, by);
  if (into(cell(to))) return;
  wantDay = to; S.shown = to.slice(0, 7); get();
}
let lastPiece = ''; // the block last focused, to come back to with K
/** K: back up from the month to the day grid. */
function toDay() { if (!onCell()) return; if (!into($('grid').querySelector<HTMLElement>(lastPiece || '#none') ?? pieces()[0])) { app.focus(); corner(); } }
/** j and k: the blocks of the day grid in turn, or the dates of the month; J and K go between the two. */
function vertical(down: boolean) {
  if (onCell()) return inMonth(down ? 7 : -7);
  const head = onHead();
  if (head) { if (!down) { app.focus(); return corner(); } const n = D!.days.indexOf(head.dataset.day!); into(pieces().find(e => (e.parentElement as HTMLElement).dataset.n === String(n))); return; }
  const all = pieces(), k = all.indexOf(document.activeElement as HTMLElement);
  if (down) { if (k + 1 < all.length) into(all[k + 1]); } else if (k > 0) into(all[k - 1]); else if (k === 0) { app.focus(); corner(); }
}
const onHead = () => { const e = document.activeElement as HTMLElement | null; return S.view === 'calendar' && e?.matches?.('#grid .dh [data-day]') ? e : undefined; };
/** When a block, deadline or gap starts, in minutes into its day's column. */
function startIn(e: HTMLElement) {
  const s = dayStart(D!.days[+(e.parentElement as HTMLElement).dataset.n!]);
  return e.dataset.c !== undefined ? Math.max(blocks[+e.dataset.c].a, s) - s : e.dataset.g !== undefined ? +e.dataset.g - s : D!.fixed[+e.dataset.p!].start ?? 0;
}
let headTime: number | undefined; // the time of the block that h or l left, while a day's heading stands in for it
let wantGrid: { day: string; time?: number } | undefined; // where h l H L go once the days they moved to are drawn
/** The focus on a day of the grid: the block nearest the time, or the day's heading if there is none or no time. */
function land(day: string, time?: number) {
  const n = D!.days.indexOf(day); if (n < 0) return false;
  if (time !== undefined) { const near = pieces().filter(e => (e.parentElement as HTMLElement).dataset.n === String(n)).sort((a, b) => Math.abs(startIn(a) - time) - Math.abs(startIn(b) - time))[0]; if (near) return into(near); }
  headTime = time; return into($('grid').querySelector<HTMLElement>(`.dh [data-day="${day}"]`));
}
/** h l (a day) and H L (a week), on both pages. On the calendar the focus goes along to the same time on that day; the days shown follow it. The weekdays skip the weekend. */
function across(by: number) {
  const e = onPiece(), head = onHead(), from = e ? D!.days[+(e.parentElement as HTMLElement).dataset.n!] : head ? head.dataset.day! : S.day, time = e ? startIn(e) : head ? headTime : undefined;
  let to = org.addDays(from, by);
  while (S.span === 'weekdays' && org.dayOf(to).getDay() % 6 === 0) to = org.addDays(to, Math.sign(by));
  S.day = to; lastDay = to;
  // On the tasks page a day inside the days shown changes nothing to see, so the day is named.
  if (S.view === 'tasks') { say(words(to, { weekday: 'long', day: 'numeric', month: 'long' }).replace(',', '')); if (!D!.days.includes(to)) go(to); return; }
  if (D!.days.includes(to)) { if (!land(to, time)) { app.focus(); corner(); } return; }
  wantGrid = { day: to, time }; S.shown = to.slice(0, 7); get();
}
/** The heading of a block or deadline. */
function placeOf(e: HTMLElement) { if (e.dataset.g !== undefined) throw new org.OrgError('Nothing is clocked here: move the entry before or after it'); if (e.dataset.c !== undefined) { const b = blocks[+e.dataset.c]; return at(b.file, b.heading, b.head); } if (e.dataset.r !== undefined) { const r = spans[+e.dataset.r]; return at(r.file, r.line, r.text); } const i = D!.fixed[+e.dataset.p!]; return at(i.file, i.line, i.text); }

// ---- Moving clock entries ----
const closeTo = (n: number) => { const s = app.config.agenda.snap; return Math.round(n / s) * s; };
function save(list: Block[]) {
  const changed = list.filter(b => b.a !== wall(b.start) || (b.end !== undefined && b.z !== wall(b.end))); if (!changed.length) return draw();
  app.post({ type: 'move', changes: changed.map(b => ({ ...at(b.file, b.line, b.text), start: moment(b.a), end: b.end === undefined ? undefined : moment(b.z) })) });
  const one = changed[0];
  say(`${one.title}: ${one.end === undefined ? `since ${face(one.a)}` : `${face(one.a)} to ${face(one.z)}, ${hours(one.z - one.a)}`}${changed.length > 1 ? `. "${changed[1].title}" follows` : ''}. u takes it back`);
}
$('grid').addEventListener('pointerdown', p => {
  if (p.button) return;
  // The seam where two entries meet moves both; with Alt, the half grabbed says which one alone.
  const seam = (p.target as Element).closest<HTMLElement>('.seam'), lower = !!seam && p.offsetY > seam.offsetHeight / 2, pick = seam ? (p.altKey && lower ? seam.dataset.o! : seam.dataset.seam!) : undefined;
  const e = seam ? seam.parentElement!.querySelector<HTMLElement>(`.ev[data-c="${pick}"]`) ?? $('grid').querySelector<HTMLElement>(`.ev[data-c="${pick}"]`) : (p.target as Element).closest<HTMLElement>('.ev'); if (!e) return;
  const b = blocks[+e.dataset.c!]; e.focus(); p.preventDefault();
  const part = seam ? (pick === seam.dataset.o ? 'a' : 'z') : p.target === e.firstElementChild ? 'a' : p.target === e.lastElementChild ? 'z' : 'both';
  // A running clock has no end yet: only when it started can change.
  if (b.end === undefined && part !== 'a') return;
  const box = $('grid').querySelector<HTMLElement>('.hours')!, hour = box.scrollHeight / 24, a0 = b.a, z0 = b.z, y0 = p.clientY + box.scrollTop, n0 = +(e.parentElement as HTMLElement).dataset.n!, least = app.config.agenda.snap;
  // An entry that touches this one shares the edge, so dragging the edge moves both.
  // The running clock can follow as the next entry: its start moves.
  const next = part === 'z' && !p.altKey ? blocks.find(o => o !== b && o.a === z0 && o.z > o.a) : undefined, prev = part === 'a' && !p.altKey ? blocks.find(o => o !== b && o.end !== undefined && o.z === a0 && o.z > o.a) : undefined;
  let moved = false, x = p.clientX, y = p.clientY, scroll = 0;
  const show = () => {
    const by = ((y + box.scrollTop - y0) / hour) * 60; if (!moved && Math.abs(y - p.clientY) < 4 && Math.abs(x - p.clientX) < 8) return;
    if (!moved) { moved = dragging = true; e.classList.add('drag'); $('grid').classList.add('dragging'); hideTip(); }
    if (part === 'both') {
      const col = document.elementsFromPoint(x, y).find(n => n.classList.contains('day')) as HTMLElement | undefined; if (col && col !== e.parentElement) col.append(e);
      const n = +(e.parentElement as HTMLElement).dataset.n!, s = dayStart(D!.days[n]), want = a0 + closeTo(by) + (dayStart(D!.days[n]) - dayStart(D!.days[n0]));
      b.a = a0 < dayStart(D!.days[n0]) ? want : Math.max(s, Math.min(s + 1440 - least, want)); b.z = b.a + z0 - a0; e.style.left = '1px'; e.style.width = 'calc(100% - 3px)';
    } else if (part === 'z') { b.z = Math.max(a0 + least, Math.min(closeTo(z0 + by), next ? next.z - least : Infinity)); if (next) next.a = b.z; } else { b.a = Math.min(z0 - least, Math.max(closeTo(a0 + by), prev ? prev.a + least : -Infinity)); if (prev) prev.z = b.a; }
    for (const o of $('grid').querySelectorAll<HTMLElement>('.ev')) if ([b, next, prev].includes(blocks[+o.dataset.c!])) place(o);
  };
  const near = () => { const r = box.getBoundingClientRect(), v = y < r.top + 24 && y < p.clientY ? -8 : y > r.bottom - 24 && y > p.clientY ? 8 : 0; if (moved && v) { box.scrollTop += v; show(); } scroll = requestAnimationFrame(near); };
  const move = (q: PointerEvent) => { x = q.clientX; y = q.clientY; show(); };
  const end = (keepIt: boolean) => { cancelAnimationFrame(scroll); $('grid').classList.remove('dragging'); box.removeEventListener('pointermove', move); box.removeEventListener('pointerup', up); box.removeEventListener('pointercancel', stop); window.removeEventListener('keydown', esc, true); dragging = false; if (late) { D = late; late = undefined; } if (moved && keepIt) save([b, next, prev].filter(x => !!x)); else if (moved) draw(); };
  const up = () => end(true), stop = () => end(false), esc = (k: KeyboardEvent) => { if (k.key === 'Escape') { k.preventDefault(); k.stopPropagation(); end(false); } };
  // The block itself can move to another day, so the grid is what keeps hold of the pointer.
  box.setPointerCapture(p.pointerId); box.addEventListener('pointermove', move); box.addEventListener('pointerup', up); box.addEventListener('pointercancel', stop); window.addEventListener('keydown', esc, true); near();
});
let typed: ReturnType<typeof setTimeout> | undefined;
/** Arrow keys on a block: move it, or with Shift change when it ends. */
function nudge(e: HTMLElement, up: boolean, size: boolean) { const b = blocks[+e.dataset.c!], by = app.config.agenda.snap * (up ? -1 : 1); if (b.end === undefined) return; if (!size) b.a += by; b.z = Math.max(b.a + app.config.agenda.snap, b.z + by); for (const o of $('grid').querySelectorAll<HTMLElement>(`[data-c="${e.dataset.c}"]`)) place(o); retip(); clearTimeout(typed); dragging = true; typed = setTimeout(() => { dragging = false; if (late) { D = late; late = undefined; } save([b]); }, 600); }
/** c s: an entry ends where the next one that day starts, so a minute or two between tasks is clocked to the first. On a gap, the entry before it. */
function snap(e: HTMLElement | null | undefined) {
  if (!e) throw new org.OrgError('Pick a clocked entry or a gap with j first');
  let b: Block | undefined;
  if (e.dataset.g !== undefined) { b = blocks.find(x => x.end !== undefined && x.z === +e.dataset.g!); if (!b) { const r = spans.find(x => x.z === +e.dataset.g!); throw new org.OrgError(r ? `The gap starts where ${r.title} ends, and that isn't clocked: move the start of the entry after it instead` : 'No finished entry ends where this gap starts'); } }
  else if (e.dataset.c !== undefined) b = blocks[+e.dataset.c]; else throw new org.OrgError('Only clocked time can be snapped');
  if (b.end === undefined) throw new org.OrgError(`The clock on ${b.title} is still running`);
  // A range (an interruption) in the way stops it: the entry ends where the range starts.
  const next = [...blocks.filter(x => x !== b && x.a > b!.a), ...spans.filter(x => x.a >= b!.z)].sort((x, y) => x.a - y.a)[0];
  if (!next || Math.floor(next.a / 1440) !== Math.floor((b.z - 1) / 1440)) throw new org.OrgError(`Nothing is clocked after ${b.title} that day`);
  if (next.a === b.z) throw new org.OrgError(`${b.title} already ends where ${next.title} starts`);
  // The block keeps the focus once drawn again, the gap having gone.
  $('grid').querySelector<HTMLElement>(`.ev[data-c="${blocks.indexOf(b)}"]`)?.focus({ preventScroll: true });
  b.z = next.a; save([b]);
}
const openClock = (e: HTMLElement, beside = false) => app.post({ type: 'open', at: placeOf(e), beside });
// The grid holds the pointer while a block is pressed, so ask what is under it.
$('grid').addEventListener('dblclick', p => { const e = document.elementsFromPoint(p.clientX, p.clientY).find(x => x.classList.contains('ev') || x.classList.contains('plan')) as HTMLElement | undefined; if (e) openClock(e); });

// ---- The tooltip: a block, deadline or gap in full, under the mouse or beside the piece that j and k focused ----
const tip = document.createElement('div'); tip.id = 'tip'; tip.setAttribute('role', 'tooltip'); tip.hidden = true; document.body.append(tip);
/** What the tooltip is for, and whether it follows the mouse or sits beside a focused piece. The last of the two used wins. */
let tipOn: HTMLElement | undefined, tipBy: 'mouse' | 'focus' = 'mouse', tipWait: ReturnType<typeof setTimeout> | undefined, pressed = false;
/** Whether the keyboard was used last: a block focused by a click or a drag gets no tooltip of its own once the mouse leaves. */
let byKeys = false;
const mouse = { x: -1, y: -1 };
const columnOf = (e: HTMLElement) => dayStart(D!.days[+(e.closest('.day') as HTMLElement).dataset.n!]);
/** A minute as a time, with the date when it isn't on the day of the column. An end at midnight is still that day's. */
const timeOn = (m: number, s: number, end = false) => (m < s || (end ? m > s + 1440 : m >= s + 1440) ? `${short(org.dayKey(new Date(moment(m))))} ` : '') + face(m);
const headOf = (h: { todo?: string; done?: boolean; priority?: string; title: string; tags: string[] }) =>
  `${h.todo ? `<span class="o-kw${h.done ? ' done' : states(h)}">${esc(h.todo)}</span> ` : ''}${h.priority ? `<b class="pri">${esc(h.priority)}</b> ` : ''}${esc(h.title)}${h.tags.map(t => `<span class="o-tag">${esc(t)}</span>`).join('')}`;
const whereOf = (file: number, path: string[] = []) => `<div class="soft">${[D!.files[file].name, ...path].map(esc).join(' › ')}</div>`;
/** The time clocked to a heading on a day: its own entries, and with those of the headings under it. */
function dayTotal(b: Block, s: number) {
  let own = 0, all = 0, n = 0;
  for (const o of blocks) {
    if (o.file !== b.file) continue;
    const m = Math.max(0, Math.min(o.z, s + 1440) - Math.max(o.a, s)), mine = o.heading === b.heading;
    if (mine && (m || o.a >= s && o.a < s + 1440)) { own += m; n++; }
    if (mine || o.parents.includes(b.heading)) all += m;
  }
  return { own, all, n };
}
function tipHtml(e: HTMLElement): string {
  const s = columnOf(e);
  if (e.dataset.c !== undefined) {
    const b = blocks[+e.dataset.c], t = dayTotal(b, s), day = s === dayStart(D!.today) ? 'today' : `on ${short(org.dayKey(new Date(moment(s))))}`;
    const span = b.end === undefined ? `since ${timeOn(b.a, s)}, ${hours(Math.max(0, b.z - b.a))} so far` : `${timeOn(b.a, s)} to ${timeOn(b.z, s, true)}, ${hours(Math.max(0, b.z - b.a))}`;
    return `<div class="tt-h" style="${colour(b.file)}">${headOf(b)}</div>${whereOf(b.file, b.path)}<div class="num">${span}</div>
      <div class="num">Clocked ${day}: ${hours(t.own)}${t.n > 1 ? ` in ${t.n} entries` : ''}${t.all > t.own ? `; ${hours(t.all)} with the headings under it` : ''}</div>`;
  }
  if (e.dataset.r !== undefined) {
    const r = spans[+e.dataset.r];
    return `<div class="tt-h" style="${colour(r.file)}">${headOf(r)}</div>${whereOf(r.file, r.path)}<div class="num">${timeOn(r.a, s)} to ${timeOn(r.z, s, true)}, ${hours(r.z - r.a)}</div><div class="soft">A time range in the note, not clocked time</div>`;
  }
  if (e.dataset.p !== undefined) {
    const i = D!.fixed[+e.dataset.p];
    return `<div class="tt-h" style="${colour(i.file)}">${headOf(i)}</div>${whereOf(i.file)}<div class="num">Due at ${face(i.start!)}${i.end !== undefined ? ` to ${face(i.end)}` : ''}</div>`;
  }
  const from = +e.dataset.g!, to = +e.dataset.to!, clocked = blocks.find(b => b.z === from && b.end !== undefined), before = clocked ?? spans.find(r => r.z === from), after = blocks.find(b => b.a === to) ?? spans.find(r => r.a === to);
  return `<div class="tt-h tt-gap">Nothing clocked</div><div class="num">${timeOn(from, s)} to ${timeOn(to, s, true)}, ${hours(to - from)}</div>
    ${before || after ? `<div class="soft">${esc([before && `After ${before.title}`, after && `${before ? 'before' : 'Before'} ${after.title}`].filter(x => x).join(', '))}</div>` : ''}${clocked ? '<div class="soft">c s clocks it to the entry before</div>' : ''}`;
}
const clamp = (n: number, lo: number, hi: number) => Math.max(lo, Math.min(n, hi));
/** Near the mouse, below and to the right of it unless that runs off the window; beside a focused piece, or else over its right end (a block as wide as the day). */
function placeTip() {
  tip.style.left = tip.style.top = '0'; tip.hidden = false;
  const e = tipOn!, M = 6, W = innerWidth, H = innerHeight, w = tip.offsetWidth, h = tip.offsetHeight;
  let x: number, y: number;
  if (tipBy === 'mouse') {
    x = mouse.x + 14; if (x + w > W - M) x = mouse.x - 14 - w;
    y = mouse.y + 18; if (y + h > H - M) y = mouse.y - 10 - h;
  } else {
    // Only the part of the piece that the grid shows.
    const r = e.getBoundingClientRect(), v = $('grid').querySelector('.hours')!.getBoundingClientRect(), top = Math.max(r.top, v.top), bottom = Math.min(r.bottom, v.bottom);
    if (bottom <= top) { tip.hidden = true; return; }
    y = clamp(top, M, H - h - M);
    if (r.right + 8 + w <= W - M) x = r.right + 8; else if (r.left - 8 - w >= M) x = r.left - 8 - w;
    else { x = r.right - w - 8; y = clamp(top + 2, M, H - h - M); }
  }
  tip.style.left = `${clamp(x, M, W - w - M)}px`; tip.style.top = `${clamp(y, M, H - h - M)}px`;
}
function showTip(e: HTMLElement, by: 'mouse' | 'focus') {
  clearTimeout(tipWait); if (pressed || S.view !== 'calendar' || !e.isConnected || e.hidden) return hideTip();
  tipOn = e; tipBy = by; tip.innerHTML = tipHtml(e); placeTip();
}
function hideTip() { clearTimeout(tipWait); tip.hidden = true; tipOn = undefined; }
/** The tooltip again, for the same piece, after a nudge has changed its times. */
function retip() { if (tipOn) showTip(tipOn, tipBy); }
const pieceAt = (t: EventTarget | null) => (t as Element | null)?.closest?.<HTMLElement>('#grid .ev, #grid .plan, #grid .gap') ?? undefined;
const focusTip = () => { const f = onPiece(); if (f && byKeys) showTip(f, 'focus'); else hideTip(); };
/** After a redraw the pieces are new: the tooltip goes to what is now under the mouse or focused. */
function tipAgain(was: typeof tipBy | undefined) {
  if (!was) return;
  if (was === 'mouse') { const e = pieceAt(document.elementFromPoint(mouse.x, mouse.y)); if (e) return showTip(e, 'mouse'); }
  focusTip();
}
$('grid').addEventListener('pointermove', p => {
  if (p.pointerType !== 'mouse') return;
  mouse.x = p.clientX; mouse.y = p.clientY; const e = pieceAt(p.target);
  if (!e) { if (tipBy === 'mouse') { clearTimeout(tipWait); if (tipOn) focusTip(); } return; }
  if (e === tipOn && tipBy === 'mouse') return placeTip();
  // As a tooltip is, after a moment; at once when one is already up.
  clearTimeout(tipWait); if (tipOn && tipBy === 'mouse') showTip(e, 'mouse'); else tipWait = setTimeout(() => showTip(e, 'mouse'), 400);
});
$('grid').addEventListener('pointerleave', () => { if (tipBy === 'mouse') { clearTimeout(tipWait); focusTip(); } });
// Pressed, a block is being dragged or about to be: no tooltip until the button is let go.
$('grid').addEventListener('pointerdown', () => { pressed = true; byKeys = false; hideTip(); }, true);
window.addEventListener('keydown', () => { byKeys = true; }, true);
const unpress = () => { pressed = false; };
window.addEventListener('pointerup', unpress, true); window.addEventListener('pointercancel', unpress, true);
document.addEventListener('focusin', () => { if (byKeys && onPiece()) focusTip(); });
document.addEventListener('focusout', p => { if (tipBy === 'focus' && !pieceAt(p.relatedTarget)) hideTip(); });
// Scrolling moves the pieces: one beside a focused piece goes with it; one under the mouse waits for the mouse to move.
document.addEventListener('scroll', () => { if (!tipOn) return; if (tipBy === 'focus') placeTip(); else hideTip(); }, true);
window.addEventListener('resize', () => { if (tipOn) placeTip(); });
window.addEventListener('blur', hideTip);

// ---- Commands ----
const need = () => { if (S.view !== 'tasks') throw new org.OrgError('Pick a block with j first, or go to the tasks with v v'); const i = flat[S.sel]; if (!i) throw new org.OrgError(flat.length ? 'Pick a task first, with j and k' : 'There is no task here'); return i; };
const select = (n: number) => { if (!flat.length) return; S.sel = Math.max(0, Math.min(flat.length - 1, n)); for (const e of $('list').querySelectorAll('.it')) e.classList.toggle('here', +(e as HTMLElement).dataset.i! === S.sel); $('list').querySelector('.it.here')?.scrollIntoView({ block: 'nearest' }); corner(); };
const open = (beside: boolean) => { const i = need(); app.post({ type: 'open', at: at(i.file, i.line, i.text), beside }); };
const setState = (i: Task, to?: string) => app.post({ type: 'todo', at: at(i.file, i.line, i.text), to });
const todo = () => { const i = need(); ask({ title: i.title, hint: 'Press a key, or Space for no state', instant: true, items: [...D!.states[i.file].map(k => ({ label: k.name, more: k.key, key: k.key, to: k.name })), { label: 'No state', more: 'Space', key: ' ' }] }, (x: Item) => setState(i, x.to)); };
const plan = (what: 'SCHEDULED' | 'DEADLINE', verb: string) => () => { const i = need(), now = (i.kind === 'deadline') === (what === 'DEADLINE') && (i.kind === 'deadline' || i.kind === 'scheduled') ? org.fromDate(org.dayOf(i.date), true, false) : undefined; askDate(`${verb}: ${i.title}`, now, true, t => app.post({ type: 'plan', at: at(i.file, i.line, i.text), what, when: t })); };
const shiftDay = (by: number) => () => { const i = need(); if (i.kind !== 'deadline' && i.kind !== 'scheduled') throw new org.OrgError('Open the note to change this date'); app.post({ type: 'shift', at: at(i.file, i.line, i.text), what: i.kind === 'deadline' ? 'DEADLINE' : 'SCHEDULED', by }); };
const vscode = (command: string, args?: unknown) => app.post({ type: 'command', command, args });
const span = (s: Kept['span']) => () => { S.span = s; topAt = undefined; get(); };
/** c r: the gaps in the clocked time, shown or hidden; on the tasks page it goes to the calendar. */
function resolve() {
  S.resolve = S.view === 'tasks' || !S.resolve; S.view = 'calendar'; keep(); draw(); corner();
  if (!S.resolve) return say('Clock resolution off');
  const gaps = D!.days.flatMap(k => gapsOf(dayStart(k))), min = gaps.reduce((n, g) => n + g.to - g.from, 0);
  say(gaps.length ? `${gaps.length === 1 ? '1 gap' : `${gaps.length} gaps`} in the clocked time, ${hours(min)} in all. c r hides them` : 'No gaps in the clocked time');
}
const run: Record<string, () => void> = {
  next: () => S.view === 'calendar' ? vertical(true) : select(S.sel + 1), previous: () => S.view === 'calendar' ? vertical(false) : select(S.sel < 0 ? 0 : S.sel - 1), first: () => select(0), last: () => select(flat.length - 1),
  open: () => { const e = onPiece(); if (e) openClock(e); else open(false); }, beside: () => { const e = onPiece(); if (e) openClock(e, true); else open(true); },
  toMonth: () => { if (S.view === 'calendar' && !onCell()) toMonth(); }, toDay: () => { if (S.view === 'calendar') toDay(); },
  left: () => onCell() ? inMonth(-1) : across(-1), right: () => onCell() ? inMonth(1) : across(1),
  todo, earlier: shiftDay(-1), later: shiftDay(1), weekBack: () => { if (!onCell()) across(-7); }, weekOn: () => { if (!onCell()) across(7); }, schedule: plan('SCHEDULED', 'Schedule'), deadline: plan('DEADLINE', 'Deadline'),
  clockIn: () => { const e = onPiece(); if (e) return app.post({ type: 'clockIn', at: placeOf(e) }); const i = need(); app.post({ type: 'clockIn', at: at(i.file, i.line, i.text) }); }, clockOut: () => vscode('org.clockOut'), clockGoto: () => vscode('org.clockGoto'), clockCancel: () => vscode('org.clockCancel'), clockToggle: () => vscode('org.clockToggleLast'),
  resolve, snap: () => snap(onPiece()), undo: () => app.post({ type: 'undo' }), today: () => { topAt = undefined; go(D!.today); }, back: () => step(-1), forward: () => step(1),
  date: () => askDate('Go to a date', org.fromDate(org.dayOf(S.day), true, false), false, t => { if (t) go(org.dayKey(org.toDate(t))); }),
  view: () => { S.view = S.view === 'tasks' ? 'calendar' : 'tasks'; keep(); draw(); corner(); },
  day: span('day'), weekdays: span('weekdays'), week: span('week'), month: () => { S.month = !S.month; keep(); month(); }, report: () => { S.report = !S.report; keep(); list(); }, by: () => { S.by = S.by === 'group' ? 'file' : 'group'; keep(); top(); list(); },
  refresh: () => { get(); say('Read again'); }, quit: () => vscode('workbench.action.closeActiveEditor'),
  keys: () => ask({ title: 'Keys in the agenda', hint: 'Type to search; Enter runs the command', items: agendaKeys.map(([k, title, id]) => ({ label: title, more: pretty(k), id })) }, (i: Item) => run[i.id!]()),
};

// ---- Keys ----
const FROM: Record<string, string> = { 'org.clockIn': 'clockIn', 'org.todo': 'todo', 'org.schedule': 'schedule', 'org.deadline': 'deadline' };
const bindings: { keys: string[]; title: string; f: () => void }[] = [];
const bind = (keys: string, title: string, f: () => void) => bindings.push({ keys: keys.split(' ').map(order), title, f });
for (const [k, title, id] of agendaKeys) bind(k, title, () => run[id]());
for (const [id, title, spc] of commands) if (spc) { if (FROM[id]) bind(`space ${spc}`, title, () => run[FROM[id]]()); else if (/^org\.(clock(?!Table)|capture$)/.test(id)) bind(`space ${spc}`, title, () => vscode(id)); }
for (const [key, char] of letters) bind(`space m t ${key}`, char, () => { const i = need(); if (char === ' ') return setState(i); const k = D!.states[i.file].find(k => k.key === char); if (!k) throw new org.OrgError(`No TODO state uses the key "${char}"`); setState(i, k.name); });
for (const [k, title, id, args] of general) if (id !== 'vim.remap' && id !== 'workbench.action.files.save') { bind(`space ${k}`, title, () => vscode(id, args)); }
for (const [k, title, id, args] of windowKeys) bind(`ctrl+w ${k}`, title, () => vscode(id, args));
let pending: string[] = [], hintTimer: ReturnType<typeof setTimeout> | undefined;
const corner = () => { const e = $('keys'); e.className = pending.length ? '' : 'soft'; e.textContent = pending.length ? `${pretty(pending.join(' '))} …` : S.view === 'calendar' ? (onPiece()?.dataset.g !== undefined ? 'Nothing is clocked here: c s closes the gap from the entry before' : onPiece() ? 'Enter opens, I clocks in, c s snaps, h and l go to the next day, J to the month' : onCell() ? 'h j k l move, Enter shows the day, K goes back up' : onHead() ? 'j goes into the day, h and l to the next day, H and L a week' : 'j goes through the day, J to the month, h and l change the day, H and L the week') : flat[S.sel] ? 'Enter opens, t sets the state, I clocks in, ? shows all keys' : 'j and k pick a task, ? shows all keys'; };
const GROUP: Record<string, string> = { m: 'org', 'm c': 'clock', 'm t': 'state', 'm d': 'dates', f: 'file', b: 'buffer', w: 'window' };
function setPending(keys: string[]) {
  pending = keys; clearTimeout(hintTimer); $('hint').hidden = true; corner(); if (!keys.length) return;
  hintTimer = setTimeout(() => { const n = keys.length, next = new Map<string, string>(); for (const b of bindings) if (b.keys.length > n && keys.every((k, i) => b.keys[i] === k)) { if (b.title.length === 1) { const s = D?.states[flat[S.sel]?.file]?.find(k => k.key === b.title); if (s) next.set(b.keys[n], s.name); continue; } next.set(b.keys[n], b.keys.length > n + 1 ? `${GROUP[b.keys.slice(1, n + 1).join(' ')] ?? 'more'}…` : b.title); } $('hint').innerHTML = [...next].map(([k, t]) => `<div><kbd>${esc(pretty(k))}</kbd>${esc(t)}</div>`).join(''); $('hint').hidden = false; }, 450);
}
document.addEventListener('keydown', e => {
  if (!$('ask').hidden || e.isComposing) return; const el = e.target as HTMLElement, k = strokeOf(e); if (!k) return;
  const used = () => { e.preventDefault(); e.stopPropagation(); };
  if (!pending.length) {
    if (el.classList?.contains('ev') || el.classList?.contains('plan')) { if (k === 'enter' || k === 'tab') { used(); return openClock(el, k === 'tab'); } if (el.classList.contains('ev') && ['up', 'down', 'shift+up', 'shift+down'].includes(k)) { used(); return nudge(el, k.endsWith('up'), k.startsWith('shift')); } if (k === 'escape') { used(); app.focus(); return corner(); } }
    if ((el.classList?.contains('gap') || onHead()) && k === 'escape') { used(); app.focus(); return corner(); }
    if ((k === 'escape' || k === 'enter') && onCell()) { used(); if (k === 'enter') { topAt = undefined; go(el.dataset.day!); } app.focus(); return corner(); }
    if (el.tagName === 'BUTTON' && (k === 'enter' || k === 'space')) return;
    if (k === 'down' || k === 'up') { used(); return run[k === 'down' ? 'next' : 'previous'](); }
  }
  if (pending.length && (k === 'escape' || k === 'ctrl+g')) { used(); return setPending([]); }
  const seq = [...pending, k], match = bindings.filter(b => b.keys.length >= seq.length && seq.every((x, i) => b.keys[i] === x));
  if (match.some(b => b.keys.length > seq.length)) { used(); return setPending(seq); }
  const was = pending.length; if (was) setPending([]);
  if (match.length) { used(); attempt(match[match.length - 1].f); } else if (was) { used(); say(`Nothing on ${pretty(seq.join(' '))}`); } else if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) e.stopPropagation();
});

// ---- Mouse ----
document.addEventListener('click', e => {
  const b = (e.target as Element).closest<HTMLElement>('button'), row = (e.target as Element).closest<HTMLElement>('.it'); if (row) select(+row.dataset.i!); if (!b || b.closest('#ask')) return;
  const d = b.dataset, s = b.closest<HTMLElement>('[data-seg]')?.dataset.seg;
  attempt(() => {
    if (s === 'span') run[d.k!](); else if (s === 'view') { if (S.view !== d.k) run.view(); } else if (s === 'by') { if (S.by !== d.k) run.by(); } else if (d.go) { if (d.go === '0') run.today(); else step(+d.go); }
    else if (d.month) { const [y, m] = S.shown.split('-').map(Number), x = new Date(y, m - 1 + +d.month, 1); S.shown = org.dayKey(x).slice(0, 7); get(); } else if (d.day) { topAt = undefined; go(d.day); }
    else if (d.todo !== undefined) todo(); else if (d.open !== undefined) open(e.metaKey || e.ctrlKey); else if (d.out !== undefined) run.clockOut(); else if (d.run !== undefined) run.clockGoto(); else if (d.settings !== undefined) vscode('org.openSettings');
  });
  // A date clicked in the month keeps the focus, so that h j k l go on from it.
  if (b.isConnected && b.closest('#month .cal')) b.focus(); else if (!b.isConnected || b.tabIndex < 0 || b.closest('#top,#month')) app.focus();
});

const sheet = (id: string, css: string) => { const e = document.getElementById(id)!; if (e.textContent !== css) e.textContent = css; };
window.addEventListener('message', ({ data: m }) => {
  switch (m.type) {
    case 'settings': { const s = m.settings as HostSettings; app.settings = s; app.config = m.config; sheet('s-size', `:root{${s.fontFamily ? `--text:${s.fontFamily.replace(/[;{}<]/g, '')};` : ''}--size:${s.fontSize}px;--lh:${s.lineHeight};--wide:${s.width}px}`); if (!S.day) { if (!isSet) S.span = m.span; go(org.dayKey(new Date())); } break; }
    case 'style': sheet('s-theme', m.theme); sheet('s-user', m.user); tellTheme(); break;
    case 'data': if (dragging) late = m; else { const first = !D, sameDay = D?.days.join() === m.days.join(); if (!sameDay && !first) topAt = undefined; D = m; draw(); corner(); if (first && flat.length) select(0); } break;
    case 'when': askWhen(m.to, { at: new Date(m.back.at), why: m.back.why }, at => app.post({ type: 'todo', at: m.at, to: m.to, when: at.getTime() })); break;
    case 'note': ask({ title: `Note for ${m.to}`, hint: 'Leave empty for none' }, (note: string) => app.post({ type: 'todo', at: m.at, to: m.to, note, when: m.when })); break;
    case 'run': attempt(() => run[m.id]?.()); break;
    case 'snap': { const [k, v] = String(m.piece).split(':'); attempt(() => snap($('grid').querySelector<HTMLElement>(k === 'g' ? `.gap[data-g="${v}"]` : `.ev[data-c="${v}"]`))); break; }
    case 'say': say(m.text); break;
  }
});
document.addEventListener('focusin', () => { if (onCell()) lastDay = (document.activeElement as HTMLElement).dataset.day!; const e = onPiece(); if (e) lastPiece = e.dataset.c !== undefined ? `.ev[data-c="${e.dataset.c}"]` : e.dataset.g !== undefined ? `.gap[data-g="${e.dataset.g}"]` : `.plan[data-at="${e.dataset.at}"]`; if (!pending.length) corner(); });
window.addEventListener('focus', () => { if ($('ask').hidden && (!document.activeElement || document.activeElement === document.body)) app.focus(); });
setInterval(() => { if (!D || dragging || document.hidden) return; if (org.dayKey(new Date()) !== D.today) return S.day === D.today ? go(org.dayKey(new Date())) : get(); if (D.running) draw(); else { const l = $('grid').querySelector<HTMLElement>('.nowl'); if (l) l.style.top = `calc(${(wall(Date.now()) % 1440) / 60}*var(--hour))`; } }, 30_000);
(globalThis as unknown as { agendaTest: unknown }).agendaTest = { S, run, get D() { return D; }, get flat() { return flat; } };
const tellTheme = watchTheme();
app.post({ type: 'ready' });
