import { Buffer, Edit, OrgError } from './buffer';
import { Clock, Doc, Heading, indentOf } from './parse';
import { formatTable, Row } from './table';
import { duration, formatTimestamp, stamp, timestampsIn } from './time';

// ---- Parameters, written as a Lisp property list ---------------------------

type Value = string | number | boolean | Value[] | { text: string };
const text = (v: Value | undefined): string | undefined =>
  v === undefined || v === false ? undefined : typeof v === 'object' && !Array.isArray(v) ? v.text : String(v);

export function readParams(source: string): Map<string, Value> {
  const tokens = source.match(/"(?:\\.|[^"\\])*"|[()']|[^\s()"']+/g) ?? [];
  let i = 0;
  const read = (): Value => {
    const t = tokens[i++];
    if (t === undefined) throw new OrgError('The clock table options end too early');
    if (t === "'") return read();
    if (t === '(') {
      const list: Value[] = [];
      while (tokens[i] !== ')') { if (i >= tokens.length) throw new OrgError('Missing ")" in the clock table options'); list.push(read()); }
      i++;
      return list;
    }
    if (t === ')') throw new OrgError('Unexpected ")" in the clock table options');
    if (t[0] === '"') return { text: t.slice(1, -1).replace(/\\(.)/g, '$1') };
    if (t === 'nil') return false;
    if (t === 't') return true;
    return /^[-+]?\d+$/.test(t) ? Number(t) : t;
  };
  const out = new Map<string, Value>();
  while (i < tokens.length) {
    const key = tokens[i++];
    if (!key.startsWith(':')) throw new OrgError(`"${key}" in the clock table options isn't an option; options start with ":"`);
    const value = i < tokens.length ? read() : false;
    if (!out.has(key)) out.set(key, value);
  }
  return out;
}

const KNOWN = new Set([':maxlevel', ':scope', ':block', ':wstart', ':mstart', ':tstart', ':tend', ':step', ':stepskip0', ':fileskip0',
  ':tags', ':match', ':emphasize', ':link', ':narrow', ':indent', ':filetitle', ':hidefiles', ':formula', ':timestamp', ':level',
  ':tcolumns', ':compact', ':header', ':properties', ':inherit-props', ':lang', ':name']);

// ---- Ranges ----------------------------------------------------------------

export interface Range { start?: Date; end?: Date; label: string }
const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const two = (n: number) => String(n).padStart(2, '0');

function isoWeek(d: Date): [number, number] {
  const thursday = new Date(d.getFullYear(), d.getMonth(), d.getDate() + 3 - ((d.getDay() + 6) % 7));
  const jan4 = new Date(thursday.getFullYear(), 0, 4);
  const first = new Date(jan4.getFullYear(), 0, 4 + 3 - ((jan4.getDay() + 6) % 7));
  return [thursday.getFullYear(), 1 + Math.round((thursday.getTime() - first.getTime()) / 604800000)];
}

/** The time span of a :block value such as thisweek, today-1, 2026-12, 2026-W50 or 2026-Q4. */
export function blockRange(block: string, now: Date, wstart = 1, mstart = 1): Range {
  let y = now.getFullYear(), mo = now.getMonth(), d = now.getDate(), shift = 0, key = block;
  let dow = now.getDay();
  let m: RegExpExecArray | null;
  if ((m = /^(\d+)$/.exec(block))) { y = +m[1]; key = 'thisyear'; }
  else if ((m = /^(\d+)-(\d{1,2})$/.exec(block))) { y = +m[1]; mo = +m[2] - 1; key = 'thismonth'; }
  else if ((m = /^(\d+)-[wW](\d{1,2})$/.exec(block))) {
    const jan4 = new Date(+m[1], 0, 4);
    const at = new Date(+m[1], 0, 4 - ((jan4.getDay() + 6) % 7) + 7 * (+m[2] - 1));
    y = at.getFullYear(); mo = at.getMonth(); d = at.getDate(); dow = 1; key = 'thisweek';
  } else if ((m = /^(\d+)-[qQ]([1-4])$/.exec(block))) { y = +m[1]; mo = (+m[2] - 1) * 3; key = 'thisq'; }
  else if ((m = /^(\d+)-(\d{1,2})-(\d{1,2})$/.exec(block))) { y = +m[1]; mo = +m[2] - 1; d = +m[3]; key = 'today'; }
  else if ((m = /([-+]\d+)$/.exec(block))) { shift = +m[1]; key = block.slice(0, m.index); }
  const names: Record<string, [string, number]> = {
    yesterday: ['today', -1], lastweek: ['thisweek', -1], lastmonth: ['thismonth', -1], lastyear: ['thisyear', -1], lastq: ['thisq', -1],
    day: ['today', 0], week: ['thisweek', 0], month: ['thismonth', 0], year: ['thisyear', 0], quarter: ['thisq', 0],
  };
  if (names[key] && (shift === 0 || !/^(yesterday|last)/.test(key))) { shift += names[key][1]; key = names[key][0]; }
  switch (key) {
    case 'today': {
      const start = new Date(y, mo, d + shift);
      return { start, end: new Date(y, mo, d + shift + 1), label: `${DAYS[start.getDay()]}, ${MONTHS[start.getMonth()]} ${two(start.getDate())}, ${start.getFullYear()}` };
    }
    case 'thisweek': {
      const back = -7 * shift + (dow === 0 ? 7 - wstart : dow - wstart);
      const start = new Date(y, mo, d - back);
      const [wy, w] = isoWeek(start);
      return { start, end: new Date(y, mo, d - back + 7), label: `week ${wy}-W${two(w)}` };
    }
    case 'thismonth': {
      const start = new Date(y, mo + shift, mstart);
      return { start, end: new Date(y, mo + shift + 1, mstart), label: `${MONTHS[start.getMonth()]} ${start.getFullYear()}` };
    }
    case 'thisq': {
      const q = Math.floor(mo / 3) + shift;
      const start = new Date(y, q * 3, 1);
      return { start, end: new Date(y, q * 3 + 3, 1), label: `${['1st', '2nd', '3rd', '4th'][start.getMonth() / 3]} quarter of ${start.getFullYear()}` };
    }
    case 'thisyear': return { start: new Date(y + shift, 0, 1), end: new Date(y + shift + 1, 0, 1), label: `the year ${y + shift}` };
    case 'untilnow': return { end: now, label: 'now' };
  }
  throw new OrgError(`"${block}" isn't a time span a clock table knows. Try thisweek, lastweek, today, thismonth, 2026-12 or 2026-W50`);
}

/** :tstart and :tend: a timestamp, or <today>, <now>, <-2w>. */
function moment(v: Value | undefined, now: Date): Date | undefined {
  const s = text(v);
  if (s === undefined) return undefined;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const plus = (ms: number, from = today) => new Date(from.getTime() + ms);
  const DAY = 86400000;
  if (s === '<now>') return now;
  if (s === '<today>') return today;
  if (s === '<tomorrow>') return plus(DAY);
  if (s === '<yesterday>') return plus(-DAY);
  const m = /^<([-+]\d+)([hdwmy])>$/.exec(s);
  if (m) return plus(+m[1] * { h: 3600000, d: DAY, w: 7 * DAY, m: 31 * DAY, y: 365.25 * DAY }[m[2] as 'h'], m[2] === 'h' ? now : today);
  const t = /(\d{4})-(\d\d)-(\d\d)(?:\D*?(\d{1,2}):(\d\d))?/.exec(s);
  if (t) return new Date(+t[1], +t[2] - 1, +t[3], +(t[4] ?? 0), +(t[5] ?? 0));
  throw new OrgError(`"${s}" isn't a date a clock table can use`);
}

// ---- Adding up -------------------------------------------------------------

/** Tag filter: work+urgent-home|errand, and TODO="x" or TODO={regexp} style tests on the state. */
export function matcher(source: string): (doc: Doc, h: Heading) => boolean {
  const alternatives = source.split('|').map(part => {
    const tests: ((doc: Doc, h: Heading, tags: Set<string>) => boolean)[] = [];
    let rest = part.replace(/&/g, '+').trim();
    while (rest) {
      const m = /^([-+]?)(?:TODO(=|<>)"([^"]*)"|\{([^}]+)\}|([\p{L}\p{N}_@#%]+))\s*/u.exec(rest);
      if (!m) throw new OrgError(`The clock table can't read the filter "${source}"`);
      const no = m[1] === '-';
      const re = m[4] ? new RegExp(m[4]) : undefined;
      tests.push((_d, h, tags) => {
        const hit = m[2] ? ((h.todo?.name ?? '') === m[3]) === (m[2] === '=') : re ? [...tags].some(t => re.test(t)) : tags.has(m[5]);
        return hit !== no;
      });
      rest = rest.slice(m[0].length);
    }
    return tests;
  });
  return (doc, h) => { const tags = new Set(allTags(doc, h)); return alternatives.some(ts => ts.every(t => t(doc, h, tags))); };
}

/** Tags of a heading with those it inherits, outermost first. */
export function allTags(doc: Doc, h: Heading): string[] {
  const out: string[] = [];
  for (const l of doc.lines) { const m = /^#\+FILETAGS:\s*(.*)$/i.exec(l); if (m) out.push(...m[1].split(':').map(t => t.trim()).filter(Boolean)); }
  const path: Heading[] = [];
  for (let at: Heading | undefined = h; at; at = at.parent) path.unshift(at);
  for (const p of path) out.push(...p.tags);
  return out.filter((t, i) => out.lastIndexOf(t) === i);
}

const within = (c: Clock, r: Range, now: Date): number => {
  const end = c.end!;
  const a = r.start && r.start > c.start ? r.start : c.start;
  const z = r.end && r.end < end ? r.end : end;
  void now;
  return Math.max(0, Math.floor((z.getTime() - a.getTime()) / 60000));
};

export interface Entry { heading: Heading; minutes: number }

/**
 * Minutes under each heading, children included. The running clock counts only
 * when asked, since Emacs leaves it out by default.
 */
export function sumClocks(doc: Doc, roots: readonly Heading[], range: Range, now: Date, filter?: (doc: Doc, h: Heading) => boolean): { total: number; entries: Entry[] } {
  const entries: Entry[] = [];
  const visit = (h: Heading): { minutes: number; shown: boolean } => {
    const at = entries.length;
    const entry: Entry = { heading: h, minutes: 0 };
    entries.push(entry);
    const included = !filter || filter(doc, h);
    let minutes = included ? doc.clocks(h).reduce((n, c) => n + (c.end ? within(c, range, now) : 0), 0) : 0;
    for (const c of h.children) minutes += visit(c).minutes;
    entry.minutes = minutes;
    if (minutes <= 0) entries.splice(at);
    return { minutes, shown: minutes > 0 };
  };
  let total = 0;
  for (const r of roots) total += visit(r).minutes;
  return { total, entries };
}

// ---- Writing the table -----------------------------------------------------

export interface TableSource { name: string; path?: string; doc: Doc; roots?: readonly Heading[] }
export interface TableContext { now: Date; /** This file, for `:scope file` and the like. */ doc: Doc; name: string; path?: string; block: { start: number }; /** Files for :scope agenda. */ agenda: () => TableSource[]; /** Files named in :scope ("a.org" "b.org"). */ open: (path: string) => TableSource }

function shorten(s: string, max: number): string {
  if (s.length <= max) return s;
  const n = Math.max(max - 4, 1);
  const m = new RegExp(`^(.{1,${n}}[^ ])( |$)`, 's').exec(s);
  return (m ? m[1] : s.slice(0, Math.max(max - 3, 0))) + '...';
}
const LINK = /^\[\[([^\[\]]+)\](?:\[([\s\S]+?)\])?\]$/;

function sources(p: Map<string, Value>, cx: TableContext): { list: TableSource[]; multi: boolean } {
  const scope = p.has(':scope') ? p.get(':scope')! : 'file';
  const here = (roots: readonly Heading[]) => ({ list: [{ name: cx.name, path: cx.path, doc: cx.doc, roots }], multi: false });
  const all = cx.doc.headings.filter(h => !h.parent);
  if (scope === false || scope === 'file') return here(all);
  const owner = cx.doc.headingAt(cx.block.start);
  if (typeof scope === 'string' && /^(subtree|tree\d*)$/.test(scope)) {
    if (!owner) throw new OrgError(`:scope ${scope} needs the table to be under a heading`);
    let h = owner;
    if (scope === 'tree') while (h.parent) h = h.parent;
    // treeN goes up at least one level, even from level N. That is what Emacs does.
    else if (scope !== 'subtree') while (h.parent) { h = h.parent; if (h.level <= Number(scope.slice(4))) break; }
    return here([h]);
  }
  if (scope === 'agenda') return { list: cx.agenda(), multi: true };
  if (Array.isArray(scope)) return { list: scope.map(f => cx.open(text(f)!)), multi: true };
  throw new OrgError(`":scope ${text(scope)}" isn't supported. Use file, subtree, tree, tree1…, agenda or a list of files`);
}

/** The lines of a clock table, without #+BEGIN and #+END. Also returns the total in minutes. */
export function clockTable(params: Map<string, Value>, cx: TableContext): { lines: string[]; total: number } {
  for (const k of params.keys()) {
    if (!KNOWN.has(k)) throw new OrgError(`The clock table option "${k}" isn't supported yet`);
  }
  const on = (k: string, otherwise: Value = false) => { const v = params.has(k) ? params.get(k)! : otherwise; return v !== false; };
  const num = (k: string) => { const v = params.get(k); return typeof v === 'number' ? v : undefined; };
  const wstart = num(':wstart') ?? 1, mstart = num(':mstart') ?? 1;
  const block = text(params.get(':block'));
  const range: Range = block ? blockRange(block, cx.now, wstart, mstart)
    : { start: moment(params.get(':tstart'), cx.now), end: moment(params.get(':tend'), cx.now), label: '' };
  const step = text(params.get(':step'));
  if (step) return steps(step, params, range, wstart, mstart, cx);

  const { list, multi: several } = sources(params, cx);
  const multi = several && !on(':hidefiles');
  const filter = on(':match') ? matcher(text(params.get(':match'))!) : undefined;
  const maxlevel = num(':maxlevel') ?? (params.has(':maxlevel') ? 3 : 2);
  const tables = list.map(s => {
    const { total, entries } = sumClocks(s.doc, s.roots ?? s.doc.headings.filter(h => !h.parent), range, cx.now, filter);
    return { source: s, total, entries: entries.filter(e => e.heading.level <= maxlevel) };
  });
  const total = tables.reduce((n, t) => n + t.total, 0);

  const compact = on(':compact');
  const levels = tables.filter(t => t.total > 0).flatMap(t => t.entries.map(e => e.heading.level));
  const timeColumns = compact || maxlevel < 2 ? 1 : Math.min(maxlevel, num(':tcolumns') ?? 100, levels.length ? Math.max(...levels) : 1);
  const narrowText = params.has(':narrow') ? text(params.get(':narrow')) : '40!';
  const cut = narrowText === undefined ? (compact ? 40 : 0) : /^\d+!?$/.test(narrowText) ? parseInt(narrowText, 10) : NaN;
  if (Number.isNaN(cut)) throw new OrgError(`":narrow ${narrowText}" should be a number such as 40!`);
  const link = on(':link'), emph = on(':emphasize');
  const soft = !!narrowText && !narrowText.endsWith('!') && !link;
  const level = !compact && on(':level'), time = on(':timestamp'), tags = on(':tags');
  const indent = compact || on(':indent', true);
  const formula = text(params.get(':formula'));
  if (formula && formula !== '%') throw new OrgError('Only ":formula %" is supported in clock tables so far');
  const props = params.get(':properties');
  const properties = Array.isArray(props) ? props.map(p => text(p)!) : [];
  const extra = [level, time, tags].filter(Boolean).length + properties.length;
  const blanks = (n: number) => Array<string>(Math.max(0, n)).fill('');
  const share = (m: number) => (formula ? [total ? ((100 * m) / total).toFixed(1) : '0.0'] : []);

  const rows: Row[] = [];
  if (soft) rows.push([...blanks((multi ? 1 : 0) + extra), `<${cut}>`, '']);
  rows.push([...(multi ? ['File'] : []), ...(level ? ['L'] : []), ...(time ? ['Timestamp'] : []), ...(tags ? ['Tags'] : []),
    ...properties, 'Headline', 'Time', ...blanks(timeColumns - 1), ...(formula ? ['%'] : [])]);
  rows.push('rule');
  // Newer org versions write ALL beside the total, not in the File column.
  rows.push([...(multi ? [''] : []), ...blanks(extra), multi ? 'ALL *Total time*' : '*Total time*', `*${duration(total)}*`, ...blanks(timeColumns - 1), ...(formula ? [total ? '100.0' : '0.0'] : [])]);
  if (total > 0) for (const t of tables) {
    if (t.total <= 0 && on(':fileskip0')) continue;
    rows.push('rule');
    if (multi) {
      const title = on(':filetitle') && t.source.doc.lines.map(l => /^#\+TITLE:\s*(.+?)\s*$/i.exec(l)?.[1]).find(Boolean);
      rows.push([title || t.source.name, ...blanks(extra), '*File time*', `*${duration(t.total)}*`, ...blanks(timeColumns - 1), ...share(t.total)]);
    }
    for (const { heading: h, minutes } of t.entries) {
      let name = h.title;
      if (link) {
        const search = h.title.replace(/\[(?:\d*%|\d*\/\d*)\]/g, '').replace(/\s+/g, ' ').trim();
        const target = t.source.path ? `file:${t.source.path}::*${search}` : `*${search}`;
        const shown = h.title.replace(/\[\d*(?:%|\/\d*)\]/g, '').replace(/\[\[([^\]]+)\](?:\[([^\]]+)\])?\]/g, (_, a, d) => d ?? a).trim();
        name = `[[${target.replace(/([\\[\]])/g, '\\$1')}][${shown}]]`;
      }
      if (cut && !soft) {
        const m = LINK.exec(name);
        name = m && m[2] ? `[[${m[1]}][${shorten(m[2], cut)}]]` : shorten(name, cut);
      }
      const mark = (s: string) => (!emph ? s : h.level === 1 ? `*${s}*` : h.level === 2 ? `/${s}/` : s);
      rows.push([
        ...(multi ? [''] : []), ...(level ? [String(h.level)] : []), ...(time ? [firstDate(t.source.doc, h)] : []),
        ...(tags ? [allTags(t.source.doc, h).join(', ')] : []),
        ...properties.map(p => t.source.doc.property(h, p) ?? ''),
        (indent && h.level > 1 ? `\\_${' '.repeat(2 * (h.level - 1))}` : '') + mark(name),
        ...blanks(Math.min(timeColumns, h.level) - 1), mark(duration(minutes)), ...blanks(timeColumns - h.level), ...share(minutes),
      ]);
    }
  }
  const header = text(params.get(':header'));
  const caption = header !== undefined && params.get(':header') !== false ? header.split('\n').filter((l, i, a) => l || i < a.length - 1)
    : [`#+CAPTION: Clock summary at ${stamp(cx.now, false, true)}${block ? `, for ${range.label}.` : ''}`];
  return { lines: [...caption, ...formatTable(rows)], total };
}

function firstDate(doc: Doc, h: Heading): string {
  const p = doc.planning(h);
  if (p.SCHEDULED ?? p.DEADLINE) return formatTimestamp((p.SCHEDULED ?? p.DEADLINE)!);
  let inactive = '';
  for (let i = h.line; i < h.end; i++) {
    if (i === doc.planningLine(h) || doc.clockAt(i) || doc.verbatim(i) || /^[ \t]*#/.test(doc.lines[i])) continue;
    for (const f of timestampsIn(doc.lines[i])) {
      if (f.stamp.active) return doc.lines[i].slice(f.start, f.end);
      inactive ||= doc.lines[i].slice(f.start, f.end);
    }
  }
  return inactive;
}

function steps(step: string, params: Map<string, Value>, range: Range, wstart: number, mstart: number, cx: TableContext): { lines: string[]; total: number } {
  const names: Record<string, string> = {
    day: 'Daily report: ', week: 'Weekly report starting on: ', semimonth: 'Semimonthly report starting on: ',
    month: 'Monthly report starting on: ', quarter: 'Quarterly report starting on: ', year: 'Annual report starting on: ',
  };
  if (!names[step]) throw new OrgError(`":step ${step}" isn't one of day, week, semimonth, month, quarter or year`);
  if (!params.get(':block') && !(params.get(':tstart') && params.get(':tend'))) throw new OrgError(':step needs :block, or both :tstart and :tend');
  const next = (d: Date): Date => {
    const y = d.getFullYear(), m = d.getMonth(), day = d.getDate();
    switch (step) {
      case 'day': return new Date(y, m, day + 1);
      case 'week': return new Date(y, m, day + (d.getDay() === wstart % 7 ? 7 : (wstart - d.getDay() + 7) % 7));
      case 'semimonth': return day < 16 ? new Date(y, m, 16) : new Date(y, m + 1, 1);
      case 'month': return new Date(y, m + 1, mstart);
      case 'quarter': return new Date(y, m + 3, mstart);
      default: return new Date(y + 1, 0, 1);
    }
  };
  const lines: string[] = [];
  let total = 0, skipped = false;
  for (let at = range.start ?? new Date(2003, 0, 1); at < range.end!;) {
    const end = next(at);
    const p = new Map(params);
    for (const k of [':step', ':block']) p.delete(k);
    p.set(':header', { text: '' });
    p.set(':tstart', { text: stamp(at, true, true) });
    p.set(':tend', { text: stamp(end < range.end! ? end : range.end!, true, true) });
    const t = clockTable(p, cx);
    skipped = t.total <= 0 && !!params.get(':stepskip0');
    if (!skipped) lines.push('', names[step] + stamp(at, false, false), ...t.lines);
    total += t.total;
    at = end;
  }
  if (skipped) lines.push('');
  return { lines, total };
}

// ---- Dynamic blocks --------------------------------------------------------

const BEGIN = /^([ \t]*)#\+BEGIN:[ \t]+(\S+)(?:[ \t]+(.*?))?[ \t]*$/i;
const END = /^[ \t]*#\+END:?[ \t]*$/i;

/** The dynamic block around a line. */
export function dynamicBlockAt(lines: readonly string[], line: number): { start: number; end: number; name: string; params: string } | undefined {
  for (let i = line; i >= 0; i--) {
    const m = BEGIN.exec(lines[i]);
    if (m) {
      for (let j = i + 1; j < lines.length; j++) {
        if (END.test(lines[j])) return j >= line ? { start: i, end: j, name: m[2].toLowerCase(), params: m[3] ?? '' } : undefined;
        if (BEGIN.test(lines[j]) || /^\*+ /.test(lines[j])) return undefined;
      }
      return undefined;
    }
    if ((i < line && END.test(lines[i])) || /^\*+ /.test(lines[i])) return undefined;
  }
  return undefined;
}

export function updateBlock(cx: Omit<TableContext, 'block'>, line: number): { edits: Edit[]; total: number } {
  const { lines } = cx.doc;
  const at = dynamicBlockAt(lines, line);
  if (!at) throw new OrgError('The cursor is not in a clock table');
  if (at.name !== 'clocktable') throw new OrgError(`Blocks of type "${at.name}" aren't supported yet`);
  const t = clockTable(readParams(at.params), { ...cx, block: { start: at.start } });
  const indent = indentOf(lines[at.start]);
  const b = new Buffer(lines);
  // Keep unchanged lines in place so the cursor and folds don't jump.
  const was = lines.slice(at.start + 1, at.end);
  const is = t.lines.map(l => (l ? indent + l : ''));
  const same = Math.min(was.length, is.length);
  for (let i = 0; i < same; i++) if (was[i] !== is[i]) b.set(at.start + 1 + i, is[i]);
  if (was.length > same) b.remove(at.start + 1 + same, was.length - same);
  if (is.length > same) b.insert(at.start + 1 + same, ...is.slice(same));
  return { edits: b.edits(), total: t.total };
}

/** Lines for a new, empty clock table. */
export const newClockTable = (params: string) => [`#+BEGIN: clocktable ${params}`.trimEnd(), '#+END:'];

