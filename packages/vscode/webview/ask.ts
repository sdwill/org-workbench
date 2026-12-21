import * as org from '../../core/src';
import { $, app, attempt, esc, niceStamp } from './app';

// ---- A small box for questions and lists ----
export interface Item { label: string; more?: string; key?: string; deep?: number; to?: string; line?: number; id?: string; path?: string }
export let closeAsk = () => {};
export function ask<T extends Item>({ title, value = '', hint = '', check, items, instant }: { title: string; value?: string; hint?: string; check?: (s: string) => { ok: boolean; text: string }; items?: T[]; instant?: boolean }, done: (x: any) => void) {
  closeAsk(); const box = $('ask'), input = $('ask-in') as HTMLInputElement, list = $('ask-list'), note = $('ask-note'); let at = 0, shown: T[] = [];
  box.hidden = false; $('ask-title').textContent = title; input.value = value; input.placeholder = hint; input.select();
  const finish = (x: unknown) => { closeAsk = () => {}; box.hidden = true; input.oninput = input.onkeydown = input.onblur = null; app.focus(); if (x !== undefined) attempt(() => done(x)); };
  closeAsk = () => finish(undefined);
  const fits = (s: string, q: string) => q.toLowerCase().split(/\s+/).every(w => s.toLowerCase().includes(w));
  const draw = () => {
    note.textContent = check ? check(input.value).text : ''; list.hidden = !items; if (!items) return;
    const q = input.value.trim(); shown = []; for (const i of items) { if (!q || fits(`${i.label} ${i.more ?? ''}`, q)) shown.push(i); if (shown.length === 200) break; }
    at = Math.max(0, Math.min(at, shown.length - 1));
    list.innerHTML = shown.map((i, n) => `<div role="option" id="ask-${n}" aria-selected="${n === at}"><span style="padding-left:${q ? 0 : (i.deep ?? 0) * 16}px">${esc(i.label)}</span><span class="soft">${esc(i.more ?? '')}</span></div>`).join('') || '<div class="soft">Nothing matches</div>';
    input.setAttribute('aria-activedescendant', `ask-${at}`); list.children[at]?.scrollIntoView({ block: 'nearest' });
    ([...list.children] as HTMLElement[]).forEach((e, n) => { e.onmousedown = ev => { ev.preventDefault(); if (shown[n]) finish(shown[n]); }; });
  };
  input.oninput = () => { const i = instant && items!.find(i => i.key === input.value); if (i) return finish(i); at = 0; draw(); };
  input.onkeydown = e => {
    const step = ({ ArrowDown: 1, ArrowUp: -1 } as Record<string, number>)[e.key] ?? (e.ctrlKey ? ({ n: 1, j: 1, p: -1, k: -1 } as Record<string, number>)[e.key] : undefined);
    if (!(e.metaKey || e.ctrlKey) || step || e.key === 'g') e.stopPropagation();
    if (e.isComposing) return;
    if (e.key === 'Escape' || (e.ctrlKey && e.key === 'g')) { e.preventDefault(); finish(undefined); }
    else if (step && items) { e.preventDefault(); at = (at + step + shown.length) % Math.max(1, shown.length); draw(); }
    else if (e.key === 'Enter') { e.preventDefault(); if (items) { if (shown[at]) finish(shown[at]); } else if (!check || check(input.value).ok) finish(input.value); }
  };
  input.onblur = () => setTimeout(() => { if (!box.hidden && document.hasFocus() && document.activeElement !== input) closeAsk(); }); draw(); input.focus();
}
export function askDate(title: string, current: org.Timestamp | undefined, canRemove: boolean, done: (t: org.Timestamp | null) => void) {
  const none = (s: string) => canRemove && /^(none|-{2,}|x)$/i.test(s.trim()), read = (s: string) => org.readDate(s, new Date(), current);
  ask({ title, hint: 'fri, +3d, 12-24, sep 15, tue 14:00…', check: s => { if (none(s)) return { ok: true, text: 'Remove the date' }; const t = read(s); return t ? { ok: true, text: org.formatTimestamp({ ...t, active: true }) + (s ? '' : canRemove && current ? '   Type "none" to remove the date' : '') } : { ok: false, text: "Can't read that date yet" }; } }, (s: string) => done(none(s) ? null : read(s)!));
}

/** When a state change was really made, for a task finished late: the backdated time is filled in, Enter keeps it, "now" is now. */
export function askWhen(to: string, back: { at: Date; why: org.Backdate['why'] }, done: (at: Date) => void) {
  const nice = (d: Date) => niceStamp(org.fromDate(d, true, true)), read = (s: string) => org.readWhen(s, new Date(), back.at);
  ask({ title: `${to} at ${nice(back.at)}, ${org.backdateReason(back)}?`, value: org.whenText(back.at), hint: 'now, 14:30, -1d 9:00…',
    check: s => { const t = read(s); return t ? { ok: true, text: `${to} at ${nice(t)}${s.trim() ? '' : '   Type "now" for the current time'}` } : { ok: false, text: "Can't read that time yet" }; } },
  (s: string) => done(read(s)!));
}
