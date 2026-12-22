import { followClockEnd } from './backdate';
import { Buffer, Edit, OrgError } from './buffer';
import { OrgConfig } from './config';
import { allTags } from './clocktable';
import { Doc, Heading, PLANNING } from './parse';
import { clockSum, repeaterOf, shift, stamp, TIMESTAMP, Timestamp, timestampsIn, toDate } from './time';

/** What is on an agenda, worked out from the notes by org's own rules. No dates are stored anywhere else. */
export interface AgendaFile { path: string; name: string; doc: Doc }
export type AgendaKind = 'deadline' | 'scheduled' | 'event' | 'closed';
export interface AgendaItem {
  file: number; line: number; kind: AgendaKind; title: string; todo?: string; done: boolean; priority?: string; tags: string[]; category: string;
  /** The day it is listed under, and the day it is for. They differ for what is late or coming up. Both as 2026-12-20. */
  day: string; date: string;
  /** Days from the day it is listed under to the day it is for: negative when late. */
  off: number;
  /** Minutes after midnight. */
  start?: number; end?: number; repeats: boolean;
}
export interface AgendaClock {
  file: number; line: number; heading: number; title: string; text: string; start: number; end?: number;
  /** The heading's TODO state and its own tags, for the day grid's tooltip. */
  todo?: string; done?: boolean; priority?: string; tags: string[];
  /** The headings above it, outermost first: their titles, and their lines (to add up a subtree's time). */
  path: string[]; parents: number[];
}
/** A stretch of time written as an active range, such as an interruption: from start to end (ms), with the heading's line. */
export interface AgendaRange {
  file: number; line: number; title: string; text: string; start: number; end: number;
  /** As for a clock entry: the heading's state and tags, and the titles of the headings above it. */
  todo?: string; done?: boolean; priority?: string; tags: string[]; path: string[];
}
/** What the day grid's tooltip shows of a heading. */
function headOf(h: Heading) {
  const up: Heading[] = []; for (let p = h.parent; p; p = p.parent) up.unshift(p);
  return { todo: h.todo?.name, done: h.todo?.done, priority: h.priority, tags: h.tags, path: up.map(titleOf), parents: up.map(p => p.line) };
}

const two = (n: number) => String(n).padStart(2, '0');
export const dayKey = (d: Date) => `${d.getFullYear()}-${two(d.getMonth() + 1)}-${two(d.getDate())}`;
export const dayOf = (key: string) => { const [y, m, d] = key.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (key: string, n: number) => { const d = dayOf(key); return dayKey(new Date(d.getFullYear(), d.getMonth(), d.getDate() + n)); };
const number = (t: { year: number; month: number; day: number }) => Math.round(Date.UTC(t.year, t.month - 1, t.day) / 864e5);
const dayNumber = (key: string) => { const [year, month, day] = key.split('-').map(Number); return number({ year, month, day }); };
const keyOf = (n: number) => { const d = new Date(n * 864e5); return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`; };

interface Dated { h: Heading; kind: AgendaKind; stamp: Timestamp; at: number; until?: number; to?: Timestamp }
const datedOf = new WeakMap<Doc, Dated[]>();
/** Every date in a file that can put something on an agenda. */
function dated(doc: Doc): Dated[] {
  let out = datedOf.get(doc); if (out) return out;
  out = [];
  const commented = new Set<Heading>(); // with everything under them
  for (const h of doc.headings) {
    if (/^COMMENT(?:\s|$)/.test(h.title) || (h.parent && commented.has(h.parent))) { commented.add(h); continue; }
    const p = doc.planning(h);
    for (const [k, kind] of [['DEADLINE', 'deadline'], ['SCHEDULED', 'scheduled'], ['CLOSED', 'closed']] as const) { const s = p[k]; if (s && (s.active || kind === 'closed')) out.push({ h, kind, stamp: s, at: number(s) }); }
  }
  for (let i = 0; i < doc.end; i++) {
    const l = doc.lines[i]; if (!l.includes('<') || !/<\d{4}-/.test(l) || PLANNING.test(l) || /^[ \t]*#(?:[ \t]|\+|$)|^[ \t]*:[^\s:]+\+?:[ \t]/.test(l) || doc.verbatim(i)) continue;
    const h = doc.headingAt(i); if (!h || commented.has(h)) continue;
    const found = timestampsIn(l).filter(f => f.stamp.active);
    for (let k = 0; k < found.length; k++) {
      const f = found[k], next = found[k + 1], range = next && l.slice(f.end, next.start) === '--';
      out.push({ h, kind: 'event', stamp: f.stamp, at: number(f.stamp), until: range ? number(next.stamp) : undefined, to: range ? next.stamp : undefined }); if (range) k++;
    }
  }
  datedOf.set(doc, out); return out;
}
/** Does a repeating date fall on this day? */
function repeatsOn(s: Timestamp, at: number, day: number): boolean {
  const r = repeaterOf(s); if (!r || day <= at || r.unit === 'h') return false;
  if (r.unit === 'd' || r.unit === 'w') return (day - at) % (r.n * (r.unit === 'w' ? 7 : 1)) === 0;
  const unit = r.unit === 'm' ? 'month' : 'year', guess = Math.floor((day - at) / (r.n * (r.unit === 'm' ? 30.44 : 365.25)));
  for (let k = Math.max(1, guess - 1); k <= guess + 1; k++) if (number(shift(s, k * r.n, unit)) === day) return true;
  return false;
}
/** Days of warning before a deadline: its own ("-3d"), or the general setting. For a scheduled date, days of delay. */
function cookie(s: Timestamp): number | undefined { const m = /(?:^| )--?(\d+)([hdwmy])/.exec(s.cookies); return m ? Math.floor(+m[1] * { h: 1 / 24, d: 1, w: 7, m: 30.4, y: 365.25 }[m[2] as 'd']) : undefined; }

const STAMPS = new RegExp(`\\s*${TIMESTAMP}(?:--${TIMESTAMP})?`, 'g');
/** A headline as text: links by their description, without dates and counts. */
export const titleOf = (h: Heading) => h.title.replace(STAMPS, '').replace(/\[\[([^\]]+)\](?:\[([^\]]+)\])?\]/g, (_, a, d) => d ?? a).replace(/\s*\[\d*(?:%|\/\d*)\]/g, '').trim() || '(no title)';
const categories = new WeakMap<Doc, string | undefined>();
function category(f: AgendaFile, h: Heading): string {
  for (let p: Heading | undefined = h; p; p = p.parent) { const c = f.doc.property(p, 'CATEGORY'); if (c) return c; }
  if (!categories.has(f.doc)) categories.set(f.doc, f.doc.lines.slice(0, 200).map(l => /^#\+CATEGORY:[ \t]+(.+?)[ \t]*$/i.exec(l)?.[1]).find(Boolean));
  return categories.get(f.doc) ?? f.name.replace(/\.org$/, '');
}

/**
 * The agenda for some days. As in Emacs, what is late or coming up is listed under today only,
 * and repeating tasks are listed on their coming dates. With `exact`, each thing is listed on its own day alone.
 */
export function agendaItems(files: readonly AgendaFile[], days: readonly string[], today: string, config: OrgConfig, exact = false): AgendaItem[] {
  const out: AgendaItem[] = [], now = dayNumber(today), { warningDays, skipDone } = config.agenda;
  const wanted = days.map(d => [d, dayNumber(d)] as const), first = Math.min(...wanted.map(d => d[1]));
  files.forEach((f, file) => {
    for (const x of dated(f.doc)) {
      const { h, kind, stamp: s, at } = x, done = !!h.todo?.done, repeats = !!repeaterOf(s);
      if (done && skipDone && (kind === 'deadline' || kind === 'scheduled')) continue;
      if (kind === 'closed' && !done) continue;
      if (!repeats && x.until === undefined && at < first && (exact || first > now)) continue;
      for (const [day, n] of wanted) {
        let show = n === at || (x.until !== undefined && n > at && n <= x.until), date = n;
        if (!show && repeats && kind !== 'closed' && (kind === 'event' || n >= now)) show = repeatsOn(s, at, n);
        if (!exact && n === now && !done && (kind === 'deadline' || kind === 'scheduled')) {
          if (kind === 'deadline') show ||= at < n || at - n <= (cookie(s) ?? warningDays);
          else show ||= at < n;
          if (show) date = at;
        }
        if (kind === 'scheduled' && !exact && n - at < (cookie(s) ?? 0)) show = false; // "-3d": wait three days
        if (!show) continue;
        out.push({
          file, line: h.line, kind, title: titleOf(h), todo: h.todo?.name, done, priority: h.priority, tags: allTags(f.doc, h), category: category(f, h), day, date: keyOf(date), off: date - n, repeats,
          ...(s.hour !== undefined && date === n ? { start: s.hour * 60 + (s.minute ?? 0), ...(s.endHour !== undefined ? { end: s.endHour * 60 + (s.endMinute ?? 0) } : {}) } : {}),
        });
      }
    }
  });
  const rank = { event: 0, deadline: 1, scheduled: 2, closed: 3 };
  return out.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0) || (a.start ?? 1441) - (b.start ?? 1441) || rank[a.kind] - rank[b.kind] || (a.priority ?? 'B').localeCompare(b.priority ?? 'B') || a.off - b.off || a.file - b.file || a.line - b.line);
}

/** Clock entries that touch a stretch of time. */
export function agendaClocks(files: readonly AgendaFile[], from: Date, to: Date, now: Date): AgendaClock[] {
  const out: AgendaClock[] = [], a = +from, z = +to;
  files.forEach((f, file) => { for (const h of f.doc.headings) for (const c of f.doc.clocks(h)) { const s = +c.start, e = +(c.end ?? now); if (s < z && (e > a || (s >= a && e === s))) {
    out.push({ file, line: c.line, heading: h.line, title: titleOf(h), text: f.doc.lines[c.line], start: s, end: c.end && +c.end, ...headOf(h) });
  } } });
  return out.sort((x, y) => x.start - y.start);
}

/**
 * Active ranges with a time at both ends that touch a stretch of time: <… 10:00>--<… 10:30>, which can run past midnight or over
 * days, and <… 10:00-10:30> (past midnight when it ends earlier than it starts). Planning lines, dates without a time, single
 * times and repeating dates (meetings, tasks put on the agenda) are left out.
 */
export function agendaRanges(files: readonly AgendaFile[], from: Date, to: Date): AgendaRange[] {
  const out: AgendaRange[] = [], a = +from, z = +to;
  files.forEach((f, file) => {
    for (const x of dated(f.doc)) {
      const s = x.stamp; if (x.kind !== 'event' || s.hour === undefined || repeaterOf(s) || (x.to && repeaterOf(x.to))) continue;
      let start = +toDate(s), end: number;
      if (x.to) { if (x.to.hour === undefined) continue; end = +toDate(x.to); }
      else if (s.endHour !== undefined) { end = +new Date(s.year, s.month - 1, s.day, s.endHour, s.endMinute ?? 0); if (end < start) end = +new Date(s.year, s.month - 1, s.day + 1, s.endHour, s.endMinute ?? 0); }
      else continue;
      if (end <= start || start >= z || end <= a) continue;
      const { parents: _, ...head } = headOf(x.h); out.push({ file, line: x.h.line, title: titleOf(x.h), text: f.doc.lines[x.h.line], start, end, ...head });
    }
  });
  return out.sort((p, q) => p.start - q.start || p.file - q.file || p.line - q.line);
}

/**
 * Clock resolution: what of a day [from, to) is covered by neither a clock entry nor anything else that accounts for the time
 * (such as an interruption's range). The day runs from the first clock entry that starts in it to the end of the last one; what
 * runs on from the day before covers time but doesn't start the day, and other cover neither starts nor ends it. Any unit will do.
 */
export function clockGaps(clocks: readonly { start: number; end: number }[], covered: readonly { start: number; end: number }[], from: number, to: number): { from: number; to: number }[] {
  const out: { from: number; to: number }[] = [], first = Math.min(...clocks.filter(c => c.start >= from && c.start < to).map(c => c.start));
  if (first === Infinity) return out;
  const last = Math.max(...clocks.filter(c => c.start < to && c.end > from).map(c => Math.min(c.end, to)));
  let end = first;
  for (const [s, e] of [...clocks, ...covered].map(c => [Math.max(c.start, from), Math.min(c.end, last)]).filter(([s, e]) => s < last && e > from).sort((p, q) => p[0] - q[0])) { if (s > end) out.push({ from: end, to: s }); end = Math.max(end, e); }
  return out;
}

/** The days to show around a day: the day, its week, or the weekdays of its week (Monday to Friday). */
export function spanDays(span: 'day' | 'weekdays' | 'week', day: string, weekStart: 'monday' | 'sunday'): string[] {
  if (span === 'day') return [day];
  const back = (dayOf(day).getDay() + (weekStart === 'monday' ? 6 : 0)) % 7, week = Array.from({ length: 7 }, (_, i) => addDays(day, i - back));
  return span === 'week' ? week : week.filter(d => dayOf(d).getDay() % 6 !== 0);
}
/** Whole weeks that cover a month (2026-12). */
export function monthDays(month: string, weekStart: 'monday' | 'sunday'): string[] {
  const first = spanDays('week', `${month}-01`, weekStart)[0], out: string[] = [];
  for (let d = first; d.slice(0, 7) <= month || out.length % 7; d = addDays(d, 1)) out.push(d);
  return out;
}

// ---- Groups ----
export type When = 'past' | 'today' | 'future' | 'any' | 'none';
/** One named group. An item has to meet every condition in it; a list means any one of the list. */
export interface AgendaGroup {
  name?: string; hide?: boolean;
  date?: When; deadline?: When; scheduled?: When; kind?: AgendaKind | AgendaKind[]; timed?: boolean;
  todo?: string | string[] | boolean; tag?: string | string[]; priority?: string | string[]; category?: string | string[];
  /** Part of the path, such as "guitar/" or "books.org". */
  file?: string | string[]; /** A regular expression. */ heading?: string;
  any?: AgendaGroup[]; not?: AgendaGroup;
}
const KEYS = ['name', 'hide', 'date', 'deadline', 'scheduled', 'kind', 'timed', 'todo', 'tag', 'priority', 'category', 'file', 'heading', 'any', 'not'], WHEN = ['past', 'today', 'future', 'any', 'none'];
export const defaultGroups: AgendaGroup[] = [{ name: 'Overdue', date: 'past', kind: ['deadline', 'scheduled'] }, { name: 'Today', date: 'today' }, { name: 'Coming up', date: 'future' }];
/** What is wrong with a group as written in the settings, if anything. */
export function groupProblem(g: unknown, inner = false): string | undefined {
  if (typeof g !== 'object' || g === null || Array.isArray(g)) return 'An agenda group should be written in { }';
  const o = g as Record<string, unknown>, name = typeof o.name === 'string' ? `"${o.name}"` : 'without a name';
  if (!inner && typeof o.name !== 'string' && !o.hide) return 'An agenda group needs a "name"';
  for (const [k, v] of Object.entries(o)) {
    if (!KEYS.includes(k)) return `The agenda group ${name} has an unknown condition "${k}"`;
    if (['date', 'deadline', 'scheduled'].includes(k) && !WHEN.includes(v as string)) return `"${k}" in the agenda group ${name} should be one of ${WHEN.join(', ')}`;
    if (k === 'heading') try { new RegExp(v as string); } catch { return `"heading" in the agenda group ${name} isn't a valid regular expression`; }
    if (k === 'not') { const p = groupProblem(v, true); if (p) return p; }
    if (k === 'any') { if (!Array.isArray(v)) return `"any" in the agenda group ${name} should be a list`; for (const x of v) { const p = groupProblem(x, true); if (p) return p; } }
  }
  return undefined;
}
const list = <T>(x: T | T[]) => Array.isArray(x) ? x : [x];
function fits(g: AgendaGroup, i: AgendaItem, files: readonly AgendaFile[], today: string): boolean {
  const when = (w: When, d: string | undefined) => w === 'any' ? d !== undefined : w === 'none' ? d === undefined : d !== undefined && (w === 'past' ? d < today : w === 'today' ? d === today : d > today);
  return (g.date === undefined || when(g.date, i.date)) && (g.deadline === undefined || when(g.deadline, i.kind === 'deadline' ? i.date : undefined)) && (g.scheduled === undefined || when(g.scheduled, i.kind === 'scheduled' ? i.date : undefined))
    && (g.kind === undefined || list(g.kind).includes(i.kind)) && (g.timed === undefined || g.timed === (i.start !== undefined))
    && (g.todo === undefined || (typeof g.todo === 'boolean' ? g.todo === (i.todo !== undefined) : list(g.todo).includes(i.todo ?? ''))) && (g.tag === undefined || list(g.tag).some(t => i.tags.includes(t)))
    && (g.priority === undefined || list(g.priority).includes(i.priority ?? '')) && (g.category === undefined || list(g.category).includes(i.category)) && (g.file === undefined || list(g.file).some(p => files[i.file].path.includes(p.replace(/^~/, ''))))
    && (g.heading === undefined || new RegExp(g.heading, 'i').test(i.title)) && (g.any === undefined || g.any.some(x => fits(x, i, files, today))) && (g.not === undefined || !fits(g.not, i, files, today));
}
/** Put each item in the first group that it fits. What fits none comes last, under "Other". */
export function groupItems<T extends AgendaItem>(items: readonly T[], groups: readonly AgendaGroup[], files: readonly AgendaFile[], today: string): { name: string; items: T[] }[] {
  const use = groups.length ? groups : defaultGroups, out = use.map(g => ({ name: g.name ?? '', items: [] as T[] })), other: T[] = [];
  for (const i of items) { const k = use.findIndex(g => fits(g, i, files, today)); (k < 0 ? other : out[k].items).push(i); }
  return [...out.filter((g, k) => g.items.length && !use[k].hide), ...(other.length ? [{ name: 'Other', items: other }] : [])];
}

/**
 * Give clock entries other times. Each names the line as it was, so that a file changed in the meantime is never spoilt.
 * A running clock has no end, and only its start can change. A state change, CLOSED or LAST_REPEAT at an entry's old end follows it.
 */
export function moveClocks(doc: Doc, changes: readonly { line: number; text: string; start: Date; end?: Date }[]): Edit[] {
  const b = new Buffer(doc.lines);
  for (const c of changes) {
    const was = doc.lines[c.line] === c.text ? doc.clockAt(c.line) : undefined;
    if (!was || !was.end !== !c.end) throw new OrgError('The file has changed. Nothing was moved');
    if (c.end && +c.end < +c.start) throw new OrgError("A clock entry can't end before it starts");
    const lead = `${/^\s*/.exec(c.text)![0]}CLOCK: ${stamp(c.start, false, true)}`;
    b.set(c.line, c.end ? `${lead}--${stamp(c.end, false, true)}${clockSum(c.start, c.end)}` : lead);
    if (c.end && was.end && +c.end !== +was.end) followClockEnd(doc, b, doc.needHeading(c.line), was.end, c.end);
  }
  return b.edits();
}
