import type { EditorView } from '@codemirror/view';
import { defaultConfig, Doc, duration, Heading, OrgConfig, OrgError, plainTitle, Timestamp, toDate } from '../../core/src';

export interface HostSettings { leader: boolean; systemClipboard: boolean; vimKeys: { before: string[]; after: string[]; mode: 'insert' | 'normal' | 'visual'; recursive: boolean }[]; fontFamily: string; fontSize: number; lineHeight: number; width: number; mac: boolean; lineNumbers: 'on' | 'relative' | 'off'; gitGutter: boolean; /** Enter takes the marked suggestion. */ acceptOnEnter?: boolean; /** Show a call's arguments while it is typed. */ parameterHints?: boolean }
/** What the parts of the rendered editor share. */
export const app = {
  view: undefined as unknown as EditorView,
  config: defaultConfig as OrgConfig,
  settings: { leader: true, systemClipboard: false, vimKeys: [], fontFamily: '', fontSize: 14, lineHeight: 1.5, width: 860, mac: false, lineNumbers: 'off', gitGutter: false } as HostSettings,
  post: (_message: unknown) => {},
  /** Give the keyboard back to the page after a question. */
  focus: () => {},
  /** Letters typed now go into the text. */
  inserting: false,
  /** The page is the capture view in VS Code's panel: ZZ and C-c C-c file the entry, ZQ and C-c C-k drop it. */
  capture: false,
};

const LOOK = ['editor.background', 'editor.foreground', 'editorCursor.foreground', 'editorLineNumber.foreground', 'sideBar.background', 'activityBar.background', 'statusBar.background', 'statusBar.foreground', 'textLink.foreground', 'list.activeSelectionBackground', 'terminal.ansiRed', 'terminal.ansiGreen', 'terminal.ansiBlue', 'button.background'];
/** Tell VS Code which theme the page is drawn in, now and whenever it changes. VS Code writes it on the page itself. */
export function watchTheme() {
  const tell = () => { const id = document.body?.dataset.vscodeThemeId ?? document.body?.dataset.vscodeThemeName; if (!id) return; const s = getComputedStyle(document.documentElement);
    app.post({ type: 'theme', id, look: Object.fromEntries(LOOK.map(k => [k, s.getPropertyValue(`--vscode-${k.replace('.', '-')}`).trim()])) }); };
  new MutationObserver(tell).observe(document.body, { attributes: true, attributeFilter: ['data-vscode-theme-id', 'data-vscode-theme-name'] }); tell(); return tell;
}
export const $ = (id: string) => document.getElementById(id)!;
export const esc = (s: unknown) => String(s).replace(/[&<>"']/g, c => `&#${c.charCodeAt(0)};`);
const DAY = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
export const hours = duration;
export const midnight = (d: Date) => new Date(d.getFullYear(), d.getMonth(), d.getDate());
const hm = (h: number, m: number) => `${h}:${String(m).padStart(2, '0')}`;
/** A date as it is drawn in the page: Sun 12/20/26, 20:54. */
export function niceStamp(t: Timestamp): string {
  const d = toDate(t);
  return `${DAY[d.getDay()]} ${d.getMonth() + 1}/${d.getDate()}/${String(d.getFullYear() % 100).padStart(2, '0')}${t.hour !== undefined ? `, ${hm(t.hour, t.minute ?? 0)}` : ''}${t.endHour !== undefined ? ` to ${hm(t.endHour, t.endMinute ?? 0)}` : ''}${t.cookies ? ` ${t.cookies}` : ''}`;
}
export const name = (h: Heading) => plainTitle(h).replace(/\[\[([^\]]+)\](?:\[([^\]]+)\])?\]/g, (_, a, d) => d ?? a).replace(/\s*\[\d*(?:%|\/\d*)\]/g, '').trim() || '(no title)';

let hush: ReturnType<typeof setTimeout> | undefined;
export function say(text: string) { const t = $('toast'); t.textContent = text; t.hidden = !text; clearTimeout(hush); hush = setTimeout(() => { t.hidden = true; }, 3500); }
export function attempt<T>(f: () => T): T | undefined { try { return f(); } catch (e) { if (!(e instanceof OrgError)) console.error(e); say((e as Error).message); return undefined; } }
export type { Doc };
