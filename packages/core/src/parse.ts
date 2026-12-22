import { Keyword, keywordsOf, OrgConfig } from './config';
import { OrgError } from './buffer';
import { parseTimestamp, Timestamp, TIMESTAMP, toDate } from './time';

export interface Heading {
  line: number;
  level: number;
  todo?: Keyword;
  priority?: string;
  title: string;
  tags: string[];
  /** Line of the next heading, or the end of the text. */
  end: number;
  /** End of the last descendant. */
  treeEnd: number;
  parent?: Heading;
  children: Heading[];
}

export interface Clock { line: number; start: Date; end?: Date; stamp: Timestamp }

export interface Block { start: number; end: number; name: string }
export interface Drawer { start: number; end: number; name: string }

export const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const TAGS = String.raw`[ \t]+(:[\p{L}\p{N}_@#%:]+:)`;

export const PLANNING = /^[ \t]*(?:CLOSED|DEADLINE|SCHEDULED):/;
export const PLANNING_ITEM = new RegExp(String.raw`(CLOSED|DEADLINE|SCHEDULED):[ \t]*(${TIMESTAMP})`, 'g');
const DRAWER = /^[ \t]*:([\p{L}\p{N}_-]+):[ \t]*$/u;
const DRAWER_END = /^[ \t]*:END:[ \t]*$/i;
const BLOCK = /^[ \t]*#\+begin_(\S+)/i;
const DYNAMIC = /^[ \t]*#\+begin:[ \t]+(\S+)/i;
export const CLOCK_LINE = new RegExp(String.raw`^([ \t]*)CLOCK: (${TIMESTAMP.replace(/\(\?:<.*>\|/, '(?:')})(?:--(${TIMESTAMP.replace(/\(\?:<.*>\|/, '(?:')})[ \t]+=>[ \t]+-?\d+:\d\d)?[ \t]*$`);

/** The same line as Emacs itself writes it, which can be read much faster. */
const USUAL_CLOCK = /^[ \t]*CLOCK: \[(\d{4})-(\d\d)-(\d\d) [A-Z][a-z]{2} (\d\d):(\d\d)\](?:--\[(\d{4})-(\d\d)-(\d\d) [A-Z][a-z]{2} (\d\d):(\d\d)\] => +\d+:\d\d)?$/;

export interface Settings { keywords: Keyword[]; byName: Map<string, Keyword>; heading: RegExp; startup: Set<string> }

const cache = new Map<string, Settings>();

/** Keywords from the config, unless the file has its own #+TODO lines. */
export function settingsFor(lines: readonly string[], config: OrgConfig): Settings {
  const own: string[][] = [];
  const startup: string[] = [];
  for (const l of lines) {
    if (l.charCodeAt(0) !== 35 || l.charCodeAt(1) !== 43) continue;
    const m = /^#\+(TODO|SEQ_TODO|TYP_TODO|STARTUP):[ \t]*(.*?)[ \t]*$/i.exec(l);
    if (!m) continue;
    if (m[1].toUpperCase() === 'STARTUP') startup.push(...m[2].toLowerCase().split(/\s+/));
    else if (m[2]) own.push(m[2].split(/\s+/));
  }
  const sequences = own.length ? own : config.todoKeywords;
  const key = JSON.stringify([sequences, startup]);
  let s = cache.get(key);
  if (!s) {
    const keywords = keywordsOf(sequences);
    const byName = new Map<string, Keyword>();
    for (const k of keywords) if (!byName.has(k.name)) byName.set(k.name, k);
    const names = [...byName.keys()].sort((a, b) => b.length - a.length).map(escape).join('|');
    s = {
      keywords, byName, startup: new Set(startup),
      heading: new RegExp(String.raw`^(\*+)(?:[ \t]+(${names})(?=[ \t]|$))?(?:[ \t]+\[#([A-Z0-9])\])?(?:[ \t]+(.*?))??(?:${TAGS})?[ \t]*$`, 'u'),
    };
    if (cache.size > 50) cache.clear();
    cache.set(key, s);
  }
  return s;
}

export class Doc {
  readonly settings: Settings;
  readonly headings: Heading[] = [];
  /** Text ends here; a final empty line doesn't count. */
  readonly end: number;
  private clockCache?: Map<Heading, Clock[]>;
  private blockCache?: Block[];

  constructor(readonly lines: readonly string[], readonly config: OrgConfig) {
    this.settings = settingsFor(lines, config);
    const n = lines.length;
    this.end = n > 0 && lines[n - 1] === '' ? n - 1 : n;
    const open: Heading[] = [];
    let last: Heading | undefined;
    for (let i = 0; i < n; i++) {
      const l = lines[i];
      if (l.charCodeAt(0) !== 42) continue;
      let stars = 1;
      while (l.charCodeAt(stars) === 42) stars++;
      if (l[stars] !== ' ' && l[stars] !== '\t') continue;
      const m = this.settings.heading.exec(l)!;
      const h: Heading = {
        line: i, level: stars, todo: m[2] ? this.settings.byName.get(m[2]) : undefined, priority: m[3],
        title: m[4] ?? '', tags: m[5] ? m[5].split(':').filter(Boolean) : [], end: this.end, treeEnd: this.end, children: [],
      };
      if (last) last.end = i;
      while (open.length && open[open.length - 1].level >= stars) open.pop()!.treeEnd = i;
      h.parent = open[open.length - 1];
      h.parent?.children.push(h);
      open.push(h);
      this.headings.push(h);
      last = h;
    }
  }

  /** The heading a line belongs to. */
  headingAt(line: number): Heading | undefined {
    let lo = 0, hi = this.headings.length - 1, found = -1;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (this.headings[mid].line <= line) { found = mid; lo = mid + 1; } else hi = mid - 1;
    }
    return this.headings[found];
  }
  needHeading(line: number): Heading {
    const h = this.headingAt(line);
    if (!h) throw new OrgError('The cursor is before the first heading');
    return h;
  }

  planningLine(h: Heading): number | undefined {
    const i = h.line + 1;
    return i < h.end && PLANNING.test(this.lines[i]) ? i : undefined;
  }
  planning(h: Heading): Partial<Record<'CLOSED' | 'DEADLINE' | 'SCHEDULED', Timestamp>> {
    const i = this.planningLine(h);
    const out: ReturnType<Doc['planning']> = {};
    if (i !== undefined) for (const m of this.lines[i].matchAll(PLANNING_ITEM)) out[m[1] as 'CLOSED'] ??= parseTimestamp(m[2]);
    return out;
  }

  /** The property drawer, as [first line, :END: line]. */
  propertyDrawer(h: Heading): [number, number] | undefined {
    const i = (this.planningLine(h) ?? h.line) + 1;
    if (i >= h.end || !/^[ \t]*:PROPERTIES:[ \t]*$/i.test(this.lines[i])) return undefined;
    for (let j = i + 1; j < h.end; j++) {
      if (DRAWER_END.test(this.lines[j])) return [i, j];
      if (!/^[ \t]*:\S+:(?: .*)?[ \t]*$/.test(this.lines[j])) return undefined;
    }
    return undefined;
  }
  property(h: Heading, name: string): string | undefined {
    const d = this.propertyDrawer(h);
    if (!d) return undefined;
    const re = new RegExp(`^[ \\t]*:${escape(name)}:[ \\t]+(.*?)[ \\t]*$`, 'i');
    for (let i = d[0] + 1; i < d[1]; i++) { const m = re.exec(this.lines[i]); if (m) return m[1]; }
    return undefined;
  }
  /** First line after the planning line and property drawer. */
  afterMeta(h: Heading): number {
    const d = this.propertyDrawer(h);
    return d ? d[1] + 1 : (this.planningLine(h) ?? h.line) + 1;
  }

  /** #+begin_… blocks. Clocks and drawers inside them are only text. */
  blocks(): Block[] {
    if (this.blockCache) return this.blockCache;
    const out: Block[] = [];
    for (let i = 0; i < this.end; i++) {
      const l = this.lines[i];
      if (!l.includes('#+')) continue;
      const m = BLOCK.exec(l);
      const d = m ? null : DYNAMIC.exec(l);
      if (!m && !d) continue;
      const close = m ? new RegExp(`^[ \\t]*#\\+end_${escape(m[1])}[ \\t]*$`, 'i') : /^[ \t]*#\+end:?[ \t]*$/i;
      for (let j = i + 1; j < this.end; j++) {
        const t = this.lines[j];
        if (/^\*+[ \t]/.test(t)) break;
        if (close.test(t)) { out.push({ start: i, end: j, name: (m ?? d)![1].toLowerCase() }); i = m ? j : i; break; }
      }
    }
    return (this.blockCache = out);
  }
  /** Inside an example, source or comment block, where org markup is only text. */
  verbatim(line: number): boolean {
    return this.blocks().some(b => /^(src|example|export|comment)$/.test(b.name) && line > b.start && line < b.end);
  }

  drawers(h: Heading): Drawer[] {
    const out: Drawer[] = [];
    for (let i = h.line + 1; i < h.end; i++) {
      if (!this.lines[i].includes(':')) continue;
      const m = DRAWER.exec(this.lines[i]);
      if (!m || /^end$/i.test(m[1]) || this.verbatim(i)) continue;
      for (let j = i + 1; j < h.end; j++) {
        if (DRAWER_END.test(this.lines[j])) { out.push({ start: i, end: j, name: m[1] }); i = j; break; }
      }
    }
    return out;
  }

  /** Clock entries directly under a heading, top to bottom. */
  clocks(h: Heading): Clock[] {
    if (!this.clockCache) {
      this.clockCache = new Map();
      for (let i = 0; i < this.end; i++) {
        if (!this.lines[i].includes('CLOCK: [')) continue;
        const c = this.clockAt(i);
        const owner = c && this.headingAt(i);
        if (!owner) continue;
        const list = this.clockCache.get(owner);
        if (list) list.push(c); else this.clockCache.set(owner, [c]);
      }
    }
    return this.clockCache.get(h) ?? [];
  }
  clockAt(line: number): Clock | undefined {
    const q = USUAL_CLOCK.exec(this.lines[line] ?? '');
    if (q) {
      if (this.verbatim(line)) return undefined;
      const stamp: Timestamp = { active: false, year: +q[1], month: +q[2], day: +q[3], hour: +q[4], minute: +q[5], cookies: '' };
      return { line, start: new Date(+q[1], +q[2] - 1, +q[3], +q[4], +q[5]), end: q[6] ? new Date(+q[6], +q[7] - 1, +q[8], +q[9], +q[10]) : undefined, stamp };
    }
    const m = CLOCK_LINE.exec(this.lines[line] ?? '');
    if (!m || this.verbatim(line)) return undefined;
    const stamp = parseTimestamp(m[2])!;
    const endAt = m[0].indexOf(']--[');
    const end = endAt < 0 ? undefined : parseTimestamp(m[0].slice(endAt + 3, m[0].indexOf(']', endAt + 4) + 1));
    return { line, start: toDate(stamp), end: end && toDate(end), stamp };
  }
  /** Every clock without an end, newest first. */
  openClocks(): { heading: Heading; clock: Clock }[] {
    const out: { heading: Heading; clock: Clock }[] = [];
    for (const heading of this.headings) for (const clock of this.clocks(heading)) if (!clock.end) out.push({ heading, clock });
    return out.sort((a, b) => b.clock.start.getTime() - a.clock.start.getTime());
  }
}

export const indentOf = (line: string) => /^[ \t]*/.exec(line)![0];
/** Headline text with keyword, priority, tags and COMMENT removed. */
export const plainTitle = (h: Heading) => h.title.replace(/^COMMENT(?:[ \t]+|$)/, '');
