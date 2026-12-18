import { Buffer, Edit, OrgError } from './buffer';
import { OrgConfig } from './config';
import { dropEmptyDrawer, metaIndent, openDrawer, reparse } from './log';
import { CLOCK_LINE, Clock, Doc, Heading } from './parse';
import { clockSum, minutesBetween, parseTimestamp, stamp, toDate } from './time';

/** Start a clock under the heading at `line`. Returns no edits if one is already open there. */
export function clockIn(doc: Doc, line: number, now: Date): { edits: Edit[]; heading: Heading; resumed: boolean } {
  const h = doc.needHeading(line);
  const clocks = doc.clocks(h);
  if (clocks.some(c => !c.end)) return { edits: [], heading: h, resumed: true };
  const b = new Buffer(doc.lines);
  const entry = `CLOCK: ${stamp(now, false, true)}`;
  const inDrawer = doc.drawers(h).some(d => d.name.toLowerCase() === doc.config.logDrawer.toLowerCase());
  if (clocks.length && !inDrawer) {
    // Entries written without a drawer: gather them into one, newest first.
    const at = doc.afterMeta(h);
    const moved: string[] = [];
    const indent = metaIndent(doc, h);
    for (const c of [...clocks].reverse()) {
      let from = c.line;
      while (from > at && !doc.lines[from - 1].trim()) from--;
      b.remove(from, c.line - from + 1);
      moved.push(indent + doc.lines[c.line].trim());
    }
    b.insert(at, `${indent}:${doc.config.logDrawer}:`, indent + entry, ...moved, `${indent}:END:`);
  } else {
    const { line: at, indent } = openDrawer(b, doc.config, h.line);
    b.insert(at, indent + entry);
  }
  return { edits: b.edits(), heading: h, resumed: false };
}

export function closeInBuffer(b: Buffer, config: OrgConfig, line: number, now: Date): { minutes: number; removed: boolean } {
  const m = CLOCK_LINE.exec(b.line(line));
  if (!m) throw new OrgError('There is no clock on that line');
  const start = toDate(parseTimestamp(m[2])!);
  const end = new Date(now.getFullYear(), now.getMonth(), now.getDate(), now.getHours(), now.getMinutes());
  const minutes = minutesBetween(start, end);
  if (minutes < 0) throw new OrgError(`This clock starts in the future, at ${m[2]}. Correct its start time first`);
  const heading = reparse(b, config).headingAt(line)!.line;
  if (minutes === 0 && config.clock.removeZero) {
    b.remove(line);
    dropEmptyDrawer(b, config, heading);
    return { minutes, removed: true };
  }
  b.set(line, `${m[1]}CLOCK: ${m[2]}--${stamp(end, false, true)}${clockSum(start, end)}`);
  return { minutes, removed: false };
}

export function clockOut(doc: Doc, clock: Clock, now: Date): { edits: Edit[]; minutes: number; removed: boolean } {
  const b = new Buffer(doc.lines);
  const r = closeInBuffer(b, doc.config, clock.line, now);
  return { edits: b.edits(), ...r };
}

export function clockCancel(doc: Doc, clock: Clock): Edit[] {
  const b = new Buffer(doc.lines);
  const h = doc.headingAt(clock.line)!;
  b.remove(clock.line);
  dropEmptyDrawer(b, doc.config, h.line);
  return b.edits();
}

/** Recompute "=> H:MM" after a timestamp on the line was changed by hand. */
export function resumLine(text: string): string {
  const m = /^([ \t]*CLOCK: *)(\[[^\]]*\])-+(\[[^\]]*\])/.exec(text);
  const a = m && parseTimestamp(m[2]), z = m && parseTimestamp(m[3]);
  return a && z ? `${m[1]}${m[2]}--${m[3]}${clockSum(toDate(a), toDate(z))}` : text;
}

/** The heading whose clock ended most recently, for "clock into the last task". */
export function lastClocked(doc: Doc): { heading: Heading; at: Date } | undefined {
  let best: { heading: Heading; at: Date } | undefined;
  for (const heading of doc.headings) for (const c of doc.clocks(heading)) {
    const at = c.end ?? c.start;
    if (!best || at > best.at) best = { heading, at };
  }
  return best;
}
