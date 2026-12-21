import { Buffer, Edit, OrgError } from './buffer';
import { closeInBuffer } from './clock';
import { OrgConfig } from './config';
import { addLog, logHeading, reparse, setProperty } from './log';
import { Doc, Heading } from './parse';
import { planInBuffer } from './planning';
import { formatTimestamp, fromDate, parseTimestamp, repeat, repeaterOf, stamp, TIMESTAMP } from './time';

export interface TodoResult { edits: Edit[]; from?: string; to?: string; repeated: boolean; clockedOut: boolean }

const setKeyword = (b: Buffer, h: Heading, name: string | undefined) => {
  const text = b.line(h.line).slice(h.level);
  const rest = h.todo ? text.replace(/^[ \t]+/, '').slice(h.todo.name.length) : text;
  b.set(h.line, '*'.repeat(h.level) + (name ? ` ${name}` : '') + (/^[ \t]*$/.test(rest) ? ' ' : rest.replace(/^[ \t]+/, ' ')));
};

const firstOf = (doc: Doc, sequence: number) => doc.settings.keywords.find(k => k.sequence === sequence)?.name;

/** A task that must be finished first, if any. */
export function blocker(doc: Doc, h: Heading): Heading | undefined {
  const open = (x: Heading) => !!x.todo && !x.todo.done;
  const walk = (xs: Heading[]): Heading | undefined => {
    for (const x of xs) { if (open(x)) return x; const y = walk(x.children); if (y) return y; }
    return undefined;
  };
  const child = walk(h.children);
  if (child) return child;
  // ORDERED parents: everything before this task must be finished.
  for (let at: Heading | undefined = h; at?.parent; at = at.parent) {
    const p: Heading = at.parent;
    const ordered = doc.property(p, 'ORDERED');
    if (ordered && ordered !== 'nil') {
      const earlier = walk(p.children.slice(0, p.children.indexOf(at)));
      if (earlier) return earlier;
    }
    if (!open(p)) return undefined;
  }
  return undefined;
}

/** Does moving to this state ask for a note? */
export function wantsNote(doc: Doc, line: number, to: string | undefined): boolean {
  const from = doc.needHeading(line).todo;
  const next = to ? doc.settings.byName.get(to) : undefined;
  if (from?.name === to) return false;
  const log = next && (next.onEnter ?? from?.onLeave);
  return log === '@' || (!!next?.done && !from?.done && logDone(doc) === 'note' && !log);
}

function logDone(doc: Doc): OrgConfig['logDone'] {
  const s = doc.settings.startup;
  return s.has('nologdone') ? false : s.has('lognotedone') ? 'note' : s.has('logdone') ? 'time' : doc.config.logDone;
}

/** Change the state of a heading. `when` is the time to record, when it was really finished (see backdate); a running clock stops at `now`. */
export function setTodo(doc: Doc, line: number, to: string | undefined, now: Date, note?: string, when = now): TodoResult {
  const { config } = doc;
  const h = doc.needHeading(line);
  const from = h.todo;
  const next = to === undefined ? undefined : doc.settings.byName.get(to);
  if (to !== undefined && !next) throw new OrgError(`"${to}" isn't a TODO state in this file`);
  const finishing = !!next?.done && !from?.done;
  if (finishing && config.enforceTodoDependencies && !doc.property(h, 'NOBLOCKING')) {
    const b = blocker(doc, h);
    if (b) throw new OrgError(`Can't finish this yet: "${b.title}" is still ${b.todo!.name}`);
  }
  const b = new Buffer(doc.lines);
  const time = stamp(when, false, true);
  setKeyword(b, h, to);

  const closing = logDone(doc);
  const log = next && (next.onEnter ?? from?.onLeave);
  const logs = closing || doc.settings.keywords.some(k => k.onEnter || k.onLeave);
  if (logs && (!next || (!next.done && (!from || from.done)))) planInBuffer(b, config, h.line, undefined, ['CLOSED']);
  if (finishing && closing) planInBuffer(b, config, h.line, ['CLOSED', fromDate(when, false, true)], []);

  updateParentCookie(b, config, h.line);

  let clockedOut = false;
  if (next?.done && config.clock.outWhenDone) {
    const now2 = reparse(b, config);
    const open = now2.clocks(now2.headingAt(h.line)!).find(c => !c.end);
    if (open) { closeInBuffer(b, config, open.line, now); clockedOut = true; }
  }

  const repeated = finishing && repeats(doc, h);
  if (repeated) {
    const target = doc.property(h, 'REPEAT_TO_STATE');
    const back = target && doc.settings.byName.has(target) ? target : firstOf(doc, (from ?? next!).sequence);
    const d = reparse(b, config);
    setKeyword(b, d.headingAt(h.line)!, from ? back : undefined);
    updateParentCookie(b, config, h.line);
    planInBuffer(b, config, h.line, undefined, ['CLOSED']);
    const d2 = reparse(b, config);
    const at = d2.headingAt(h.line)!;
    if (config.logRepeat || d2.clocks(at).length) setProperty(b, config, h.line, 'LAST_REPEAT', time);
    const planned = d2.planning(at).SCHEDULED;
    if (planned && !repeaterOf(planned)) planInBuffer(b, config, h.line, undefined, ['SCHEDULED']);
    advance(b, config, h.line, now, when);
  }
  if (log || (repeated && config.logRepeat) || (finishing && closing === 'note')) {
    const state = log || repeated;
    addLog(b, config, h.line,
      logHeading(state ? config.logHeadings.state : config.logHeadings.done, { t: time, s: to ?? '', S: from?.name ?? '' }), note);
  }
  return { edits: b.edits(), from: from?.name, to, repeated, clockedOut };
}

const REPEATING = new RegExp(TIMESTAMP, 'g');
function repeats(doc: Doc, h: Heading): boolean {
  for (let i = h.line; i < h.end; i++) {
    for (const m of doc.lines[i].matchAll(REPEATING)) {
      const t = parseTimestamp(m[0])!;
      if (t.active && repeaterOf(t)) return true;
    }
  }
  return false;
}
function advance(b: Buffer, config: OrgConfig, line: number, now: Date, done: Date): void {
  const h = reparse(b, config).headingAt(line)!;
  for (let i = h.line; i < h.end; i++) {
    const was = b.line(i);
    const is = was.replace(REPEATING, s => {
      const t = parseTimestamp(s)!;
      return t.active && repeaterOf(t) ? formatTimestamp(repeat(t, now, done)) : s;
    });
    if (is !== was) b.set(i, is);
  }
}

/** Keep the parent's [2/5] or [40%] in step with its children. */
export function updateParentCookie(b: Buffer, config: OrgConfig, line: number): void {
  const doc = reparse(b, config);
  const parent = doc.headingAt(line)?.parent;
  if (parent && !/\bcheckbox\b/i.test(doc.property(parent, 'COOKIE_DATA') ?? '')) setCookie(b, doc, parent, countChildren(parent));
}
export function countChildren(h: Heading): [number, number] {
  const tasks = h.children.filter(c => c.todo);
  return [tasks.filter(c => c.todo!.done).length, tasks.length];
}
const COOKIE = /\[(?:\d*%|\d*\/\d*)\]/g;
export function cookieText(old: string, [done, all]: [number, number]): string {
  return old.includes('%') ? `[${Math.floor((100 * done) / Math.max(1, all))}%]` : `[${done}/${all}]`;
}
export function setCookie(b: Buffer, _doc: Doc, h: Heading, count: [number, number]): void {
  const was = b.line(h.line);
  const is = was.replace(COOKIE, c => cookieText(c, count));
  if (is !== was) b.set(h.line, is);
}

/** S-right / S-left: the neighbouring state in the whole list, then no state. */
export function neighbour(doc: Doc, line: number, step: 1 | -1): string | undefined {
  const names = [...doc.settings.byName.keys()];
  const at = doc.needHeading(line).todo;
  if (!at) return step > 0 ? names[0] : names[names.length - 1];
  return names[names.indexOf(at.name) + step];
}
