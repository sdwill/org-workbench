import { Buffer, Edit, OrgError, Pos } from './buffer';
import { OrgConfig } from './config';
import { openDrawer, reparse } from './log';
import { Doc, Heading, plainTitle } from './parse';
import { clockSum, stamp } from './time';

/** One capture template, as org-capture-templates has it, for entries only. */
export interface CaptureTemplate {
  /** The key that picks it. */
  key: string;
  name: string;
  /** Org text with %-escapes. Without "file", the entry goes into capture.file. */
  template: string;
  file?: string;
  /** Put the entry under this headline (file+headline), made at the end of the file if missing. */
  headline?: string;
  /** Blank lines before and after the entry. */
  emptyLines?: number;
  /** Start the clock on the entry from the moment the capture began. */
  clockIn?: boolean;
  /** Leave that clock running once the capture is filed. */
  clockKeep?: boolean;
  /** Show the entry once it is filed. */
  jumpToCaptured?: boolean;
}

const KEYS = new Set(['key', 'name', 'template', 'file', 'headline', 'emptyLines', 'clockIn', 'clockKeep', 'jumpToCaptured']);

/** What is wrong with a template, if anything. */
export function templateProblem(t: unknown): string | undefined {
  if (typeof t !== 'object' || t === null || Array.isArray(t)) return 'Each capture template should be a group of settings in { }';
  const o = t as Record<string, unknown>;
  const name = typeof o.name === 'string' ? `Capture template "${o.name}"` : 'A capture template';
  const extra = Object.keys(o).find(k => !KEYS.has(k));
  if (extra) return `${name} has a setting it doesn't know: "${extra}"`;
  if (typeof o.key !== 'string' || [...o.key].length !== 1) return `${name} needs a "key" of one character`;
  if (typeof o.name !== 'string' || !o.name) return `${name} needs a "name"`;
  if (typeof o.template !== 'string') return `${name} needs a "template"`;
  if (!/^\*+[ \t]/.test(o.template)) return `${name}: the template should start with a heading, such as "* TODO %?"`;
  const odd = /%(\^|\[|\(|[aAlLcxfFkKnr]\b)/.exec(o.template.replace(/%<[^>\n]+>/g, ''));
  if (odd) return `${name} uses "${odd[0]}", which isn't supported. Use %? %U %u %T %t %<…> or %%`;
  for (const k of ['file', 'headline'] as const) if (o[k] !== undefined && typeof o[k] !== 'string') return `${name}: "${k}" should be text`;
  if (o.emptyLines !== undefined && !(typeof o.emptyLines === 'number' && o.emptyLines >= 0 && Number.isInteger(o.emptyLines))) return `${name}: "emptyLines" should be 0 or more`;
  for (const k of ['clockIn', 'clockKeep', 'jumpToCaptured'] as const) if (o[k] !== undefined && typeof o[k] !== 'boolean') return `${name}: "${k}" should be true or false`;
  return undefined;
}

const DAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
const z = (n: number, w = 2) => String(n).padStart(w, '0');

/** Emacs's format-time-string, for the parts that capture templates use. */
export function formatTime(format: string, d: Date): string {
  const h12 = d.getHours() % 12 || 12;
  const yearDay = Math.round((new Date(d.getFullYear(), d.getMonth(), d.getDate()).getTime() - new Date(d.getFullYear(), 0, 1).getTime()) / 864e5) + 1;
  const parts: Record<string, () => string> = {
    Y: () => z(d.getFullYear(), 4), y: () => z(d.getFullYear() % 100), C: () => z(Math.floor(d.getFullYear() / 100)),
    m: () => z(d.getMonth() + 1), d: () => z(d.getDate()), e: () => String(d.getDate()).padStart(2),
    a: () => DAYS[d.getDay()].slice(0, 3), A: () => DAYS[d.getDay()], b: () => MONTHS[d.getMonth()].slice(0, 3), h: () => MONTHS[d.getMonth()].slice(0, 3), B: () => MONTHS[d.getMonth()],
    H: () => z(d.getHours()), k: () => String(d.getHours()).padStart(2), I: () => z(h12), l: () => String(h12).padStart(2), M: () => z(d.getMinutes()), S: () => z(d.getSeconds()),
    p: () => (d.getHours() < 12 ? 'AM' : 'PM'), j: () => z(yearDay, 3), u: () => String(d.getDay() || 7), w: () => String(d.getDay()),
    F: () => `${parts.Y()}-${parts.m()}-${parts.d()}`, R: () => `${parts.H()}:${parts.M()}`, T: () => `${parts.H()}:${parts.M()}:${parts.S()}`, D: () => `${parts.m()}/${parts.d()}/${parts.y()}`,
    n: () => '\n', t: () => '\t', '%': () => '%',
  };
  return format.replace(/%([a-zA-Z%])/g, (all, c: string) => parts[c]?.() ?? all);
}

/** Fill in a template. `cursor` is where %? was, or the end of the first line. */
export function expandTemplate(template: string, now: Date): { text: string; cursor: Pos } {
  let out = '';
  let at: number | undefined;
  let last = 0;
  for (const m of template.matchAll(/%(<([^>\n]+)>|[?UuTt%])/g)) {
    out += template.slice(last, m.index);
    last = m.index! + m[0].length;
    switch (m[1][0]) {
      case '?': at ??= out.length; break;
      case 'U': out += stamp(now, false, true); break;
      case 'u': out += stamp(now, false, false); break;
      case 'T': out += stamp(now, true, true); break;
      case 't': out += stamp(now, true, false); break;
      case '%': out += '%'; break;
      case '<': out += formatTime(m[2], now); break;
    }
  }
  out += template.slice(last);
  if (at === undefined) at = out.indexOf('\n') < 0 ? out.length : out.indexOf('\n');
  const before = out.slice(0, at).split('\n');
  return { text: out, cursor: { line: before.length - 1, ch: before[before.length - 1].length } };
}

/** A template filled in with one line of text typed at %?, as the capture popup writes it. */
export function fillTemplate(template: string, now: Date, typed: string): string[] {
  const { text, cursor } = expandTemplate(template, now);
  const lines = text.split('\n');
  const at = lines[cursor.line];
  lines[cursor.line] = at.slice(0, cursor.ch) + typed.replace(/[\r\n]+/g, ' ') + at.slice(cursor.ch);
  return lines;
}

const blank = (s: string) => !s.trim();

/** Change the level of every heading in some org lines by `by`. */
function relevel(lines: readonly string[], config: OrgConfig, by: number): string[] {
  if (!by) return [...lines];
  const d = new Doc(lines, config);
  const out = [...lines];
  for (const h of d.headings) out[h.line] = by > 0 ? '*'.repeat(by) + out[h.line] : out[h.line].slice(Math.min(-by, h.level - 1));
  return out;
}

/** Org lines with their first heading at `level`, without blank lines around them. */
export function atLevel(lines: readonly string[], config: OrgConfig, level: number): string[] {
  let a = 0, z = lines.length;
  while (a < z && blank(lines[a])) a++;
  while (z > a && blank(lines[z - 1])) z--;
  const text = lines.slice(a, z);
  const first = /^(\*+)[ \t]/.exec(text[0] ?? '');
  if (!first) throw new OrgError('The entry should start with a heading');
  return relevel(text, config, level - first[1].length);
}

/** First line after a subtree, or the file, without the blank lines at its end. */
function endOf(b: Buffer, h: Heading | undefined, doc: Doc): number {
  let at = h ? h.treeEnd : doc.end;
  while (at > (h ? h.line + 1 : 0) && blank(b.line(at - 1))) at--;
  return at;
}

/** Put a subtree's lines at `at`, with exactly `gap` blank lines before it (unless it opens the file) and after it. */
function putAt(b: Buffer, doc: Doc, at: number, lines: string[], gap: number): number {
  let start = at;
  while (start > 0 && blank(b.line(start - 1))) start--;
  let end = at;
  while (end < doc.end && blank(b.line(end))) end++;
  const lastLine = end >= doc.end;
  b.remove(start, end - start);
  const before = start > 0 ? gap : 0;
  const after = lastLine ? (doc.end < doc.lines.length ? gap : 0) : gap;
  b.insert(start, ...Array<string>(before).fill(''), ...lines, ...Array<string>(after).fill(''));
  return start + before;
}

/** The headline a template names, matched as org-capture does: the whole title, without tags or state. */
export function findHeadline(doc: Doc, title: string): Heading | undefined {
  const want = title.trim();
  return doc.headings.find(h => plainTitle(h).trim() === want);
}

/**
 * File a captured entry: at the end of the file, or as the last child of `headline` or of the heading at line `under`.
 * With `clock`, the entry gets a clock from its start (and to its end, if given).
 */
export function placeEntry(doc: Doc, entry: readonly string[], opts: { headline?: string; under?: number; emptyLines: number; clock?: { start: Date; end?: Date } }): { edits: Edit[]; line: number } {
  const b = new Buffer(doc.lines);
  let now = doc;
  let parent = opts.under !== undefined && opts.under >= 0 ? doc.headingAt(opts.under) : opts.headline ? findHeadline(doc, opts.headline) : undefined;
  if (opts.under !== undefined && opts.under >= 0 && parent?.line !== opts.under) throw new OrgError('The place to file it has gone');
  if (opts.headline && !parent) {
    putAt(b, doc, endOf(b, undefined, doc), [`* ${opts.headline.trim()}`], doc.config.blankLineBeforeHeading ? 1 : 0);
    now = reparse(b, doc.config);
    parent = findHeadline(now, opts.headline)!;
  }
  const lines = atLevel(entry, doc.config, parent ? parent.level + 1 : 1);
  const line = putAt(b, now, endOf(b, parent, now), lines, opts.emptyLines);
  if (opts.clock) {
    const minute = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate(), d.getHours(), d.getMinutes());
    const start = minute(opts.clock.start), end = opts.clock.end && minute(opts.clock.end);
    const { line: at, indent } = openDrawer(b, doc.config, line);
    b.insert(at, `${indent}CLOCK: ${stamp(start, false, true)}${end ? `--${stamp(end, false, true)}${clockSum(start, end)}` : ''}`);
  }
  return { edits: b.edits(), line };
}
