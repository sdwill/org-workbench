export type Unit = 'h' | 'd' | 'w' | 'm' | 'y';
export type Part = 'year' | 'month' | 'day' | 'hour' | 'minute' | 'endHour' | 'endMinute' | 'bracket';

export interface Timestamp {
  active: boolean;
  year: number; month: number; day: number;
  hour?: number; minute?: number;
  endHour?: number; endMinute?: number;
  /** Everything after the time: repeaters and warning delays, without leading space. */
  cookies: string;
}

const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const z = (n: number, w = 2) => String(n).padStart(w, '0');

const BODY = String.raw`(\d{4})-(\d\d)-(\d\d)(?: +[^\]+0-9>\r\n -]+)?(?: +(\d{1,2}):(\d\d)(?:-(\d{1,2}):(\d\d))?)?((?: +[.+]?[-+]{1,2}\d+[hdwmy](?:\/\d+[hdwmy])?)*) *`;
export const TIMESTAMP = `(?:<${BODY}>|\\[${BODY}\\])`;
const ONE = new RegExp(`^${TIMESTAMP}$`);

export function parseTimestamp(s: string): Timestamp | undefined {
  const m = ONE.exec(s);
  if (!m) return undefined;
  const o = m[1] !== undefined ? 1 : 9;
  const num = (i: number) => (m[o + i] === undefined ? undefined : Number(m[o + i]));
  return {
    active: o === 1, year: num(0)!, month: num(1)!, day: num(2)!,
    hour: num(3), minute: num(4), endHour: num(5), endMinute: num(6),
    cookies: (m[o + 7] ?? '').trim(),
  };
}

export function formatTimestamp(t: Timestamp): string {
  const d = new Date(t.year, t.month - 1, t.day);
  let s = `${z(d.getFullYear(), 4)}-${z(d.getMonth() + 1)}-${z(d.getDate())} ${DAYS[d.getDay()]}`;
  if (t.hour !== undefined) s += ` ${z(t.hour)}:${z(t.minute ?? 0)}`;
  if (t.endHour !== undefined) s += `-${z(t.endHour)}:${z(t.endMinute ?? 0)}`;
  if (t.cookies) s += ' ' + t.cookies;
  return t.active ? `<${s}>` : `[${s}]`;
}

export function fromDate(d: Date, active: boolean, withTime: boolean): Timestamp {
  return {
    active, year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(),
    ...(withTime ? { hour: d.getHours(), minute: d.getMinutes() } : {}), cookies: '',
  };
}

export const stamp = (d: Date, active: boolean, withTime: boolean) => formatTimestamp(fromDate(d, active, withTime));

/** Local time. A timestamp without a time is midnight. */
export function toDate(t: Timestamp): Date {
  return new Date(t.year, t.month - 1, t.day, t.hour ?? 0, t.minute ?? 0);
}

/** Minutes between two moments, which may differ from the clock face across a DST change. */
export const minutesBetween = (a: Date, b: Date) => Math.floor((b.getTime() - a.getTime()) / 60000);

/** 90 → "1:30". Org's h:mm format, with no days. */
export function duration(minutes: number): string {
  const m = Math.floor(Math.abs(minutes));
  return `${minutes < 0 ? '-' : ''}${Math.floor(m / 60)}:${z(m % 60)}`;
}

/** The " =>  1:30" that ends a closed clock line. */
export function clockSum(start: Date, end: Date): string {
  const m = minutesBetween(start, end);
  const a = Math.abs(m);
  return m < 0 ? ` => -${Math.floor(a / 60)}:${z(a % 60)}` : ` => ${String(Math.floor(a / 60)).padStart(2)}:${z(a % 60)}`;
}

/** Move a timestamp. Overflow is normalised the way the calendar does (Jan 31 + 1 month = Mar 3). */
export function shift(t: Timestamp, n: number, unit: 'minute' | 'hour' | 'day' | 'month' | 'year'): Timestamp {
  const d = new Date(
    t.year + (unit === 'year' ? n : 0), t.month - 1 + (unit === 'month' ? n : 0), t.day + (unit === 'day' ? n : 0),
    (t.hour ?? 0) + (unit === 'hour' ? n : 0), (t.minute ?? 0) + (unit === 'minute' ? n : 0));
  return {
    ...t, year: d.getFullYear(), month: d.getMonth() + 1, day: d.getDate(),
    ...(t.hour !== undefined ? { hour: d.getHours(), minute: d.getMinutes() } : {}),
  };
}

export interface Repeater { kind: '+' | '++' | '.+'; n: number; unit: Unit }
export function repeaterOf(t: Timestamp): Repeater | undefined {
  const m = /(?:^| )(\+\+|\.\+|\+)(\d+)([hdwmy])/.exec(t.cookies);
  return m && Number(m[2]) > 0 ? { kind: m[1] as Repeater['kind'], n: Number(m[2]), unit: m[3] as Unit } : undefined;
}

const UNIT = { h: 'hour', d: 'day', m: 'month', y: 'year' } as const;

/** The next date of a repeating timestamp once its task is done: a .+ repeater counts from `done`, when it was finished; ++ goes past now. */
export function repeat(t: Timestamp, now: Date, done = now): Timestamp {
  const r = repeaterOf(t);
  if (!r) return t;
  const unit = r.unit === 'w' ? 'day' : UNIT[r.unit];
  const n = r.unit === 'w' ? r.n * 7 : r.n;
  if (unit === 'hour' && t.hour === undefined) return t;
  const clean = { ...t, cookies: t.cookies.replace(/(^| )--\d+[hdwmy]/g, '').trim() };
  if (r.kind === '+') return shift(clean, n, unit);
  if (r.kind === '.+') {
    if (unit === 'hour') {
      return shift(shift(clean, minutesBetween(toDate(t), done), 'minute'), n, 'hour');
    }
    return shift({ ...clean, year: done.getFullYear(), month: done.getMonth() + 1, day: done.getDate() }, n, unit);
  }
  let next = shift(clean, n, unit);
  while (toDate(next) <= now) next = shift(next, n, unit);
  return next;
}

export interface Found { start: number; end: number; stamp: Timestamp }
export function timestampsIn(line: string): Found[] {
  const out: Found[] = [];
  if (!line.includes('<') && !line.includes('[')) return out;
  for (const m of line.matchAll(new RegExp(TIMESTAMP, 'g'))) {
    out.push({ start: m.index!, end: m.index! + m[0].length, stamp: parseTimestamp(m[0])! });
  }
  return out;
}

/** Which part of the timestamp the cursor is on. */
export function partAt(f: Found, line: string, ch: number): Part | undefined {
  if (ch < f.start || ch >= f.end) return undefined;
  const c = ch - f.start;
  if (c === 0 || ch === f.end - 1) return 'bracket';
  if (c <= 5) return 'year';
  if (c <= 8) return 'month';
  if (f.stamp.hour === undefined) return 'day';
  const text = line.slice(f.start, f.end);
  const m = /(\d{1,2}):(\d\d)(?:-(\d{1,2}):(\d\d))?/.exec(text)!;
  const at = m.index;
  if (c < at) return 'day';
  if (c <= at + m[1].length) return 'hour'; // the colon belongs to the hour, as in Emacs
  if (c <= at + m[1].length + 2) return 'minute';
  if (m[3] === undefined) return 'day';
  const e = at + m[1].length + 4;
  if (c <= e + m[3].length - 1) return 'endHour';
  if (c <= e + m[3].length + 2) return 'endMinute';
  return 'day';
}

/** S-up / S-down on part of a timestamp. Minutes move in steps of five, as in Emacs. */
export function nudge(t: Timestamp, part: Part, up: boolean): Timestamp {
  const n = up ? 1 : -1;
  const round = (m: number) => (m % 5 ? m + (up ? -(m % 5) : 5 - (m % 5)) : m) + 5 * n;
  const end = (dh: number, dm: number): Partial<Timestamp> => {
    if (t.endHour === undefined) return {};
    const total = (((t.endHour + dh) * 60 + (t.endMinute ?? 0) + dm) % 1440 + 1440) % 1440;
    return { endHour: Math.floor(total / 60), endMinute: total % 60 };
  };
  switch (part) {
    case 'bracket': return { ...t, active: !t.active };
    case 'hour': return { ...shift(t, n, 'hour'), ...end(n, 0) };
    case 'minute': return { ...shift(t, round(t.minute!) - t.minute!, 'minute'), ...end(0, round(t.endMinute ?? 0) - (t.endMinute ?? 0)) };
    case 'endHour': return { ...t, ...end(n, 0) };
    case 'endMinute': return { ...t, ...end(0, round(t.endMinute!) - t.endMinute!) };
    default: return shift(t, n, part);
  }
}

/**
 * S-up / S-down with the cursor at `ch`: changes the part of the timestamp, repeater
 * or warning period under it. Returns the new line, or undefined off a timestamp.
 */
export function nudgeLine(line: string, ch: number, up: boolean): string | undefined {
  const f = timestampsIn(line).find(x => ch >= x.start && ch < x.end);
  const part = f && partAt(f, line, ch);
  if (!f || !part) return undefined;
  const put = (t: Timestamp) => line.slice(0, f.start) + formatTimestamp(t) + line.slice(f.end);
  if (part !== 'bracket' && f.stamp.cookies) {
    const at = line.lastIndexOf(f.stamp.cookies, f.end);
    for (const m of f.stamp.cookies.matchAll(/([.+-]?[-+])(\d+)([hdwmy])/g)) {
      const from = at + m.index!, digits = from + m[1].length, unit = digits + m[2].length;
      if (ch >= from && ch < digits) return line;
      if (ch < digits || ch > unit) continue;
      const least = m[1].startsWith('-') ? 0 : 1;
      const units = 'dwmy';
      const is = ch < unit ? `${m[1]}${Math.max(least, Number(m[2]) + (up ? 1 : -1))}${m[3]}`
        : `${m[1]}${m[2]}${units[(units.indexOf(m[3]) + (up ? 1 : 3)) % 4]}`;
      return line.slice(0, from) + is + line.slice(unit + 1);
    }
  }
  return put(nudge(f.stamp, part, up));
}
