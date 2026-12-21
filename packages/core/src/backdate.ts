// When a task is finished late, the time it really ended: the end of its last clock entry, or for a meeting the time it was
// scheduled to end (or start, when it was skipped). The state change, CLOSED, LAST_REPEAT and a .+ repeater all use it.
import { Buffer } from './buffer';
import { Doc, Heading, PLANNING } from './parse';
import { formatTimestamp, fromDate, stamp, Timestamp, timestampsIn, toDate } from './time';
import { readDate } from './readdate';

/** What a finished state goes back to: clocked time only, or else the scheduled end or start; "now" never goes back. */
export type BackdateTo = 'clock' | 'end' | 'start' | 'now';
export interface Backdate {
  at: Date;
  /** Where the time came from. */
  why: 'clock' | 'end' | 'start';
}

/** The time this occurrence of an entry is planned for: its SCHEDULED date, or else the first active timestamp in its own text. Only one with a time. */
function occurrence(doc: Doc, h: Heading): Timestamp | undefined {
  const s = doc.planning(h).SCHEDULED;
  if (s) return s.hour === undefined ? undefined : s;
  for (let i = h.line + 1; i < h.end; i++) {
    if (PLANNING.test(doc.lines[i])) continue;
    const t = timestampsIn(doc.lines[i]).find(f => f.stamp.active)?.stamp;
    if (t) return t.hour === undefined ? undefined : t;
  }
  return undefined;
}

/**
 * The time to record for moving this heading to `to`, if it is earlier than now; undefined means now.
 * Only for finishing an entry, and never while its clock is running. Clock entries count from its last repeat and, if it has
 * a planned time, from that time; without any, a planned time is used as `config.backdate` says for the state.
 */
export function backdate(doc: Doc, line: number, to: string | undefined, now: Date): Backdate | undefined {
  const rules = doc.config.backdate;
  if (rules === false || to === undefined) return undefined;
  const h = doc.needHeading(line), next = doc.settings.byName.get(to);
  if (!next?.done || h.todo?.done) return undefined;
  const how = rules[next.name] ?? 'clock';
  if (how === 'now') return undefined;
  const clocks = doc.clocks(h);
  if (clocks.some(c => !c.end)) return undefined;
  const planned = occurrence(doc, h), start = planned && toDate(planned);
  const last = doc.property(h, 'LAST_REPEAT'), since = last ? readStamp(last) : undefined;
  let end: Date | undefined;
  for (const c of clocks) {
    if (!c.end || c.end > now || (since && c.start < since) || (start && c.end <= start)) continue;
    if (!end || c.end > end) end = c.end;
  }
  if (end) return end < now ? { at: end, why: 'clock' } : undefined;
  if (how === 'clock' || !planned) return undefined;
  const byEnd = how === 'end' && planned.endHour !== undefined;
  const at = byEnd ? new Date(planned.year, planned.month - 1, planned.day, planned.endHour!, planned.endMinute ?? 0) : start!;
  return at < now ? { at, why: byEnd ? 'end' : 'start' } : undefined;
}

const readStamp = (s: string) => { const t = timestampsIn(s)[0]?.stamp; return t && toDate(t); };

/** The proposed time as the prompt starts with it: 2026-12-21 Mon 11:00, which readWhen reads back as it is. */
export const whenText = (d: Date) => formatTimestamp(fromDate(d, true, true)).slice(1, -1);

/** Words for where a backdated time came from, for the prompt. */
export const backdateReason = (b: Backdate) => ({ clock: 'when its clock stopped', end: 'its scheduled end', start: 'its scheduled time' })[b.why];

/**
 * Read the answer to the prompt for a backdated time: empty keeps `proposed`, "now" is now, and anything else is read as
 * org reads a date, from the proposed day ("14:30", "-1d 9:00", "fri 10am"). A date without a time keeps the proposed time.
 */
export function readWhen(input: string, now: Date, proposed: Date): Date | undefined {
  const s = input.trim().replace(/^[<[](.*)[>\]]$/, '$1').trim();
  if (!s) return proposed;
  if (/^now$/i.test(s)) return now;
  const t = readDate(s, now, fromDate(proposed, true, true));
  if (!t) return undefined;
  return toDate(t.hour === undefined ? { ...t, hour: proposed.getHours(), minute: proposed.getMinutes() } : t);
}

/** A log line written from a template (logHeadings), with %t as any inactive timestamp: "%t State %s from %S". */
const logLine = (template: string) => new RegExp(`^\\s*-\\s+${template.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&').replace(/%-?\d*([tsS])/g, (_, k: string) => (k === 't' ? '\\[[^\\]]+\\]' : '(?:"[^"]*")?')).replace(/ +/g, '\\s*')}`);

/**
 * A clock entry of heading `h` that ended at `was` now ends at `now`. What was backdated to that end goes with it: the state
 * changes in the log, CLOSED and LAST_REPEAT, where they show the same minute. Only the heading's own text, not the clock lines.
 */
export function followClockEnd(doc: Doc, b: Buffer, h: Heading, was: Date, now: Date): void {
  const minute = (d: Date) => Math.floor(+d / 60000), templates = [doc.config.logHeadings.state, doc.config.logHeadings.done].map(logLine), lines = b.lines();
  for (let i = h.line + 1; i < h.end; i++) {
    const line = lines[i], planning = PLANNING.test(line), repeat = /^\s*:LAST_REPEAT:/i.test(line);
    if (doc.clockAt(i) || !(planning || repeat || templates.some(t => t.test(line)))) continue;
    let out = line;
    for (const f of timestampsIn(line).reverse()) {
      if (f.stamp.active || f.stamp.hour === undefined || minute(toDate(f.stamp)) !== minute(was)) continue;
      if (planning && !/CLOSED:\s*$/.test(line.slice(0, f.start))) continue;
      out = out.slice(0, f.start) + stamp(now, false, true) + out.slice(f.end);
    }
    if (out !== line) b.set(i, out);
  }
}
