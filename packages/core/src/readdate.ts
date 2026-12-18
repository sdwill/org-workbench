import { fromDate, Timestamp } from './time';

const WEEKDAYS: Record<string, number> = {
  sun: 0, mon: 1, tue: 2, wed: 3, thu: 4, fri: 5, sat: 6,
  sunday: 0, monday: 1, tuesday: 2, wednesday: 3, thursday: 4, friday: 5, saturday: 6,
};
const MONTHS: Record<string, number> = {};
['january', 'february', 'march', 'april', 'may', 'june', 'july', 'august', 'september', 'october', 'november', 'december']
  .forEach((m, i) => { MONTHS[m] = i + 1; MONTHS[m.slice(0, 3)] = i + 1; });

const RELATIVE = new RegExp(String.raw`^\s*([-+]{0,2})(\d+)?([hdwmy]|(${Object.keys(WEEKDAYS).sort((a, b) => b.length - a.length).join('|')}))?(?:\s+|$)`, 'i');

const longYear = (y: number, now: Date) => {
  if (y >= 100) return y;
  const century = Math.floor(now.getFullYear() / 100) * 100;
  const guess = century + y;
  return guess > now.getFullYear() + 30 ? guess - 100 : guess;
};

/**
 * Understand a date typed at the prompt, the way org-read-date does:
 * "fri", "+3d", "++1w" (from the existing date), "12-24", "9/15", "w4 tue",
 * "14:00", "sep 3 9:30-10:15", "2pm", "." for today. Returns undefined when
 * part of the input can't be understood.
 */
export function readDate(input: string, now: Date, current?: Timestamp): Timestamp | undefined {
  let s = input.trim();
  const base = current ? new Date(current.year, current.month - 1, current.day) : new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const defaults = {
    hour: current?.hour, minute: current?.minute, endHour: current?.endHour, endMinute: current?.endMinute,
  };
  if (s === '.') s = '+0';

  let delta: { n: number; unit: string; fromCurrent: boolean } | undefined;
  const rel = RELATIVE.exec(s);
  if (rel && (rel[1] || rel[4])) {
    const back = rel[1].endsWith('-');
    const fromCurrent = rel[1].length === 2;
    const n = rel[2] ? Number(rel[2]) : 1;
    const day = rel[4] ? WEEKDAYS[rel[4].toLowerCase()] : undefined;
    if (day !== undefined) {
      const today = (fromCurrent ? base : now).getDay();
      let d = (7 + day - today) % 7 || 7;
      if (back) d = d - 7 || -7;
      if (n > 1) d += (n - 1) * (back ? -7 : 7);
      delta = { n: d, unit: 'd', fromCurrent };
    } else {
      delta = { n: back ? -n : n, unit: (rel[3] ?? 'd').toLowerCase(), fromCurrent };
    }
    s = s.slice(rel[0].length);
  }

  let year: number | undefined, month: number | undefined, day: number | undefined, weekday: number | undefined;
  let iso: { year?: number; week: number; day?: number } | undefined;
  let hour: number | undefined, minute: number | undefined, endHour: number | undefined, endMinute: number | undefined;
  let yearKnown = false;
  const take = (re: RegExp, f: (m: RegExpExecArray) => void) => {
    const m = re.exec(s);
    if (m) { f(m); s = (s.slice(0, m.index) + ' ' + s.slice(m.index + m[0].length)).trim(); }
    return !!m;
  };

  // Times: 14:00, 14:00-15:30, 14:00+1:30, 2pm, 2pm-4pm, 14h30
  const T = String.raw`(\d{1,2})(?::(\d\d))?\s?(am|pm)|(\d{1,2}):(\d\d)|(\d{1,2})h(\d\d)?`;
  const time = (m: RegExpExecArray, i: number): [number, number] | undefined => {
    if (m[i + 2]) {
      const h = Number(m[i]);
      const pm = m[i + 2].toLowerCase() === 'pm';
      return [h === 12 ? (pm ? 12 : 0) : pm ? h + 12 : h, Number(m[i + 1] ?? 0)];
    }
    if (m[i + 3] !== undefined) return [Number(m[i + 3]), Number(m[i + 4])];
    if (m[i + 5] !== undefined) return [Number(m[i + 5]), Number(m[i + 6] ?? 0)];
    return undefined;
  };
  take(new RegExp(String.raw`(?:^|\s)(?:${T})(?:(?:--?)(?:${T})|\+(\d{1,2})(?::(\d\d))?)?(?=\s|$)`, 'i'), m => {
    [hour, minute] = time(m, 1)!;
    const e = time(m, 8);
    if (e) [endHour, endMinute] = e;
    else if (m[15] !== undefined) {
      const total = hour! * 60 + minute! + Number(m[15]) * 60 + Number(m[16] ?? 0);
      endHour = Math.floor(total / 60); endMinute = total % 60;
    }
  });

  take(/(?:^|\s)(?:(\d+)-)?w(\d{1,2})(?:-([0-6]))?(?=\s|$)/i, m => {
    iso = { year: m[1] ? longYear(Number(m[1]), now) : undefined, week: Number(m[2]), day: m[3] ? Number(m[3]) : undefined };
  });
  if (!iso) {
    take(/(?:^|\s)(?:(\d+)-)?([01]?\d)-([0-3]?\d)(?=\s|$)/, m => {
      if (m[1]) { year = longYear(Number(m[1]), now); yearKnown = true; }
      month = Number(m[2]); day = Number(m[3]);
    }) || take(/(?:^|\s)(3[01]|0?[1-9]|[12]\d)\. ?(0?[1-9]|1[012])\.(?: ?([1-9]\d{3}))?(?=\s|$)/, m => {
      day = Number(m[1]); month = Number(m[2]);
      if (m[3]) { year = Number(m[3]); yearKnown = true; }
    }) || take(/(?:^|\s)(0?[1-9]|1[012])\/(0?[1-9]|[12]\d|3[01])(?:\/(\d+))?(?=\s|$)/, m => {
      month = Number(m[1]); day = Number(m[2]);
      if (m[3]) { year = longYear(Number(m[3]), now); yearKnown = true; }
    });
  }
  for (const word of s.split(/\s+/).filter(Boolean)) {
    const w = word.toLowerCase().replace(/[,.]$/, '');
    if (w in WEEKDAYS && weekday === undefined) weekday = WEEKDAYS[w];
    else if (w in MONTHS && month === undefined) month = MONTHS[w];
    else if (/^\d{4}$/.test(w) && year === undefined) { year = Number(w); yearKnown = true; }
    else if (/^\d{1,2}$/.test(w) && Number(w) >= 1 && Number(w) <= 31 && day === undefined) day = Number(w);
    else return undefined;
  }
  const past = (v: number | undefined, max: number) => v !== undefined && v > max;
  if (past(hour, 24) || past(minute, 59) || past(endHour, 47) || past(endMinute, 59) || past(month, 12) || month === 0 || day === 0) return undefined;

  const today = { y: now.getFullYear(), m: now.getMonth() + 1, d: now.getDate() };
  const gaveDay = day !== undefined, gaveMonth = month !== undefined;
  let d = day ?? base.getDate();
  let mo: number, y: number;
  if (gaveMonth) {
    mo = month!;
    y = yearKnown ? year! : mo > today.m ? today.y : mo < today.m ? today.y + 1 : d < today.d ? today.y + 1 : today.y;
  } else if (gaveDay) {
    mo = d < today.d ? today.m + 1 : today.m;
    y = yearKnown ? year! : today.y;
  } else {
    mo = base.getMonth() + 1;
    y = yearKnown ? year! : base.getFullYear();
  }
  let result: Date;
  if (iso) {
    const jan4 = new Date(iso.year ?? y, 0, 4);
    const monday = 4 - ((jan4.getDay() + 6) % 7);
    const dow = iso.day ?? weekday ?? 1;
    result = new Date(iso.year ?? y, 0, monday + (iso.week - 1) * 7 + ((dow + 6) % 7));
  } else if (delta) {
    const from = delta.fromCurrent ? base : new Date(today.y, today.m - 1, today.d);
    if (delta.unit === 'h') {
      const at = new Date(from.getFullYear(), from.getMonth(), from.getDate(),
        (hour ?? (delta.fromCurrent && current?.hour !== undefined ? current.hour : now.getHours())) + delta.n,
        minute ?? (delta.fromCurrent && current?.minute !== undefined ? current.minute : now.getMinutes()));
      return { ...fromDate(at, true, true) };
    }
    const k = delta.n;
    result = new Date(from.getFullYear() + (delta.unit === 'y' ? k : 0), from.getMonth() + (delta.unit === 'm' ? k : 0),
      from.getDate() + (delta.unit === 'd' ? k : delta.unit === 'w' ? 7 * k : 0));
  } else {
    result = new Date(y, mo - 1, d);
    if (weekday !== undefined && !gaveDay) {
      d += (weekday - result.getDay() + 7) % 7;
      result = new Date(y, mo - 1, d);
    }
  }
  const t = fromDate(result, true, false);
  if (hour !== undefined) { t.hour = hour; t.minute = minute; t.endHour = endHour; t.endMinute = endMinute; }
  else if (input.trim() === '' || input.trim() === '.') Object.assign(t, input.trim() === '' ? defaults : {});
  return t;
}
