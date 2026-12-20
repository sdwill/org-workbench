import type { EditorView } from '@codemirror/view';
import { defaultConfig, Doc, duration, Heading, OrgConfig, OrgError, plainTitle, Timestamp, toDate } from '../../core/src';

export interface HostSettings { leader: boolean; systemClipboard: boolean; vimKeys: { before: string[]; after: string[]; mode: 'insert' | 'normal' | 'visual'; recursive: boolean }[]; fontFamily: string; fontSize: number; lineHeight: number; width: number; mac: boolean }
/** What the parts of the rendered editor share. */
export const app = {
  view: undefined as unknown as EditorView,
  config: defaultConfig as OrgConfig,
  settings: { leader: true, systemClipboard: false, vimKeys: [], fontFamily: '', fontSize: 14, lineHeight: 1.5, width: 860, mac: false } as HostSettings,
  post: (_message: unknown) => {},
  /** Give the keyboard back to the page after a question. */
  focus: () => {},
};

export const $ = (id: string) => document.getElementById(id)!;
export const esc = (s: unknown) => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'], MON = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
export const hours = duration;
export const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const hm = (h: number, m: number) => `${h}:${String(m).padStart(2, '0')}`;
export function niceStamp(t: Timestamp): string {
  const d = toDate(t), year = d.getFullYear() === new Date().getFullYear() ? '' : ` ${d.getFullYear()}`;
  return `${DAY[d.getDay()]} ${d.getDate()} ${MON[d.getMonth()]}${year}${t.hour !== undefined ? `, ${hm(t.hour, t.minute ?? 0)}` : ''}${t.endHour !== undefined ? ` to ${hm(t.endHour, t.endMinute ?? 0)}` : ''}${t.cookies ? ` ${t.cookies}` : ''}`;
}
export const name = (h: Heading) => plainTitle(h).replace(/\[\[([^\]]+)\](?:\[([^\]]+)\])?\]/g, (_, a, d) => d ?? a).replace(/\s*\[\d*(?:%|\/\d*)\]/g, '').trim() || '(no title)';

let hush: ReturnType<typeof setTimeout> | undefined;
export function say(text: string) { const t = $('toast'); t.textContent = text; t.hidden = !text; clearTimeout(hush); hush = setTimeout(() => { t.hidden = true; }, 3500); }
export function attempt<T>(f: () => T): T | undefined { try { return f(); } catch (e) { if (!(e instanceof OrgError)) console.error(e); say((e as Error).message); return undefined; } }
export type { Doc };
