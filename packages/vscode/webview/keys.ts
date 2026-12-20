// Keys and commands. The list of keys is the one package.json is made from, so the two views can't drift apart.
import { EditorSelection, Prec } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { foldEffect, unfoldEffect } from '@codemirror/language';
import { isolateHistory, redo, undo } from '@codemirror/commands';
import { getCM, Vim } from '@replit/codemirror-vim';
import * as org from '../../core/src';
import { commands, general, letters, pickers } from '../keys.mjs';
import { $, app, attempt, esc, name, say } from './app';
import { apply, closedAt, closing, cursorLine, doc, folded, foldOf, foldsOf, lastLine, lineAt, linkAt, opening, pieces, Shut } from './notes';

// The Vim emulator has no useful types for its insides.
/* eslint-disable @typescript-eslint/no-explicit-any */
const vim = Vim as any;
const cm = () => getCM(app.view) as any;
export const vimNow = () => cm()?.state.vim;
export const inInsert = (): boolean => !!vimNow()?.insertMode;

// ---- Talking to VS Code ----
const waiting: { pos: number; send: (line: number) => void }[] = [];
let settled = () => true;
/** Run something in VS Code once it has every edit made here, with the line the cursor was on when it was asked for. */
export function toHost(send: (line: number) => void) { waiting.push({ pos: app.view.state.selection.main.head, send }); sendWaiting(); }
export function sendWaiting() { if (waiting.length && settled()) for (const w of waiting.splice(0)) w.send(app.view.state.doc.lineAt(Math.min(w.pos, app.view.state.doc.length)).number - 1); }
export const followEdits = (map: (pos: number) => number) => { for (const w of waiting) w.pos = map(w.pos); };
export const whenSettled = (f: () => boolean) => { settled = f; };
export const vscode = (command: string, args?: unknown) => toHost(() => app.post({ type: 'command', command, args }));

// ---- Lines on screen: folded text and closed pieces count as one line ----
/** Last line hidden under this one, or undefined. */
export function hiddenTo(n: number): number | undefined {
  const p = closedAt(app.view.state, n); if (p) return p.end > n ? p.end : undefined;
  const f = folded().filter(f => f.start === n && f.end > n); return f.length ? Math.max(...f.map(f => f.end)) : undefined;
}
function below(n: number) { const next = (hiddenTo(n) ?? n) + 1; return next > lastLine() ? undefined : next; }
function above(line: number, shut: Shut[]) {
  let n = line - 1; if (n < 0) return undefined;
  const p = closedAt(app.view.state, n); if (p) n = p.start;
  for (;;) { const f = shut.filter(f => f.start < n && f.end >= n); if (!f.length) return n; n = Math.min(...f.map(f => f.start)); }
}

// Vim's line motions and yy, dd, 3yy, dj… by lines on screen.
vim.defineMotion('moveByLines', function (this: any, c: any, head: any, args: any, v: any) {
  const keep = [this.moveByLines, this.moveByDisplayLines, this.moveByScroll, this.moveToColumn, this.moveToEol].includes(v.lastMotion);
  if (!keep) v.lastHPos = head.ch;
  const shut = args.forward ? [] : folded();
  let n = head.line; for (let i = args.repeat + (args.repeatOffset || 0); i > 0; i--) { const to = args.forward ? below(n) : above(n, shut); if (to === undefined) break; n = to; }
  if (n === head.line) return undefined;
  if (v.inputState.operator && args.forward) n = hiddenTo(n) ?? n;
  if (args.toFirstChar) v.lastHPos = /^\s*/.exec(c.getLine(n))![0].length;
  return new head.constructor(n, v.lastHPos);
});
vim.defineMotion('expandToLine', function (_c: any, head: any, args: any, v: any, input: any) {
  const op = input?.operator ?? v.inputState.operator; let n = head.line;
  if (op !== 'yank' && op !== 'delete') return new head.constructor(Math.min(n + args.repeat - 1, lastLine()), Infinity);
  for (let i = 1; i < args.repeat; i++) n = below(n) ?? n;
  return new head.constructor(hiddenTo(n) ?? n, Infinity);
});

// ---- Clipboard, as vim.useSystemClipboard says ----
const registers = vim.getRegisterController();
let ours = '';
{
  const push = registers.pushText;
  registers.pushText = function (reg: string, op: string, text: string, linewise: boolean, ...rest: unknown[]) {
    if (app.settings.systemClipboard && (!reg || reg === '"')) { ours = linewise && !text.endsWith('\n') ? `${text}\n` : text; app.post({ type: 'clipboard', text: ours }); }
    return push.call(this, reg, op, text, linewise, ...rest);
  };
}
/** What another app copied becomes what p puts. Sent whenever this editor gets the focus. */
export function clipboard(text: string) { if (!app.settings.systemClipboard || !text || text === ours) return; ours = text; registers.unnamedRegister.setText(text.replace(/\r\n?/g, '\n'), /\n$/.test(text)); }

// ---- A small box for questions and lists ----
interface Item { label: string; more?: string; key?: string; deep?: number; to?: string; line?: number; id?: string; path?: string }
export let closeAsk = () => {};
function ask<T extends Item>({ title, value = '', hint = '', check, items, instant }: { title: string; value?: string; hint?: string; check?: (s: string) => { ok: boolean; text: string }; items?: T[]; instant?: boolean }, done: (x: any) => void) {
  closeAsk(); const box = $('ask'), input = $('ask-in') as HTMLInputElement, list = $('ask-list'), note = $('ask-note'); let at = 0, shown: T[] = [];
  box.hidden = false; $('ask-title').textContent = title; input.value = value; input.placeholder = hint; input.select();
  const finish = (x: unknown) => { closeAsk = () => {}; box.hidden = true; input.oninput = input.onkeydown = input.onblur = null; app.view.focus(); if (x !== undefined) attempt(() => done(x)); };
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
function askDate(title: string, current: org.Timestamp | undefined, canRemove: boolean, done: (t: org.Timestamp | null) => void) {
  const none = (s: string) => canRemove && /^(none|-{2,}|x)$/i.test(s.trim()), read = (s: string) => org.readDate(s, new Date(), current);
  ask({ title, hint: 'fri, +3d, 12-24, sep 15, tue 14:00…', check: s => { if (none(s)) return { ok: true, text: 'Remove the date' }; const t = read(s); return t ? { ok: true, text: org.formatTimestamp({ ...t, active: true }) + (s ? '' : canRemove && current ? '   Type "none" to remove the date' : '') } : { ok: false, text: "Can't read that date yet" }; } }, (s: string) => done(none(s) ? null : read(s)!));
}
/** Headlines of every org file in the folder, found by VS Code. */
export const pickHeadline = (items: Item[]) => ask({ title: 'Jump to a headline in any file', items }, (i: Item) => app.post({ type: 'open', path: i.path, line: i.line }));

// ---- Commands ----
const here = () => { const line = cursorLine(); return { d: doc(), line, ch: app.view.state.selection.main.head - lineAt(line).from }; };
const cursorTo = (line: number, ch = 0, more = {}) => { const l = lineAt(Math.min(line, lastLine())); app.view.dispatch({ selection: { anchor: Math.min(l.from + ch, l.to) }, scrollIntoView: true, ...more }); };
const setLine = (line: number, text: string) => { const l = lineAt(line); if (l.text === text) return; const at = app.view.state.selection.main.head - l.from; app.view.dispatch({ changes: { from: l.from, to: l.to, insert: text }, annotations: isolateHistory.of('full'), selection: at >= 0 && at <= l.length ? { anchor: l.from + Math.min(at, text.length) } : undefined }); };
const startTyping = () => { if (!inInsert()) Vim.handleKey(cm(), 'A', 'user'); };
const insertText = (text: string) => { const { line, ch } = here(), l = lineAt(line), normal = !inInsert(), at = l.from + (normal && l.length && ch === l.length - 1 ? l.length : ch); app.view.dispatch({ changes: { from: at, insert: text }, selection: { anchor: at + text.length - (normal ? 1 : 0) }, scrollIntoView: true }); };
/** Open whatever hides a line and put the cursor on it. */
export function reveal(line: number) {
  line = Math.max(0, Math.min(line, lastLine()));
  app.view.dispatch({ effects: folded().filter(f => f.start < line && f.end >= line).map(f => unfoldEffect.of({ from: f.from, to: f.to })) });
  const l = lineAt(line); app.view.dispatch({ selection: { anchor: l.from + (/^\*+[ \t]+/.exec(l.text)?.[0].length ?? 0) }, effects: EditorView.scrollIntoView(l.from, { y: 'center' }) });
  if ($('ask').hidden && document.hasFocus()) app.view.focus();
}

function setState(line: number, to?: string) {
  const finish = (note?: string) => {
    const r = org.setTodo(doc(), line, to, new Date(), note); apply(r.edits);
    if (r.clockedOut) say(`${to}. Clock stopped`);
    else if (r.repeated) { const p = doc().planning(doc().headingAt(line)!), next = p.SCHEDULED ?? p.DEADLINE; say(`Done for now${next ? `. Next: ${org.formatTimestamp(next)}` : ''}`); }
  };
  if (org.wantsNote(doc(), line, to)) ask({ title: `Note for ${to}`, hint: 'Leave empty for none' }, finish); else finish();
}
const states = () => [...doc().settings.byName.values()];
const setTags = (line: number) => { const h = doc().needHeading(line); ask({ title: `Tags: ${name(h)}`, value: h.tags.join(' '), hint: 'Separate tags with spaces' }, (s: string) => apply(org.setTags(doc(), line, s.split(/[\s:]+/).filter(Boolean)))); };
const plan = (what: 'SCHEDULED' | 'DEADLINE', verb: string) => () => { const { d, line } = here(), h = d.needHeading(line), now = d.planning(h)[what]; askDate(`${verb}: ${name(h)}`, now, true, t => { apply(org.setPlanning(doc(), line, what, t ?? undefined)); say(t ? `${verb} ${org.formatTimestamp({ ...t, active: true })}` : now ? 'Date removed' : 'There was no date to remove'); }); };
const stampAt = (active: boolean) => () => {
  const { d, line, ch } = here(), text = d.lines[line], was = org.timestampsIn(text).find(f => ch >= f.start && ch < f.end);
  askDate(was ? 'Change timestamp' : active ? 'Timestamp' : 'Inactive timestamp', was?.stamp, false, t => { if (!t) return; if (was) setLine(line, org.resumLine(text.slice(0, was.start) + org.formatTimestamp({ ...t, active, cookies: was.stamp.cookies }) + text.slice(was.end))); else insertText(org.formatTimestamp({ ...t, active })); });
};
const nudge = (f: (text: string, ch: number) => string | undefined) => { const { d, line, ch } = here(), text = f(d.lines[line], ch); if (text === undefined) return false; setLine(line, org.resumLine(text)); return true; };
const byDay = (n: 1 | -1) => () => {
  if (nudge((t, ch) => { const f = org.timestampsIn(t).find(x => ch >= x.start && ch < x.end); return f && t.slice(0, f.start) + org.formatTimestamp(org.shift(f.stamp, n, 'day')) + t.slice(f.end); })) return;
  const { d, line } = here(); setState(line, org.neighbour(d, line, n));
};
const shiftBy = (n: 1 | -1, all?: boolean) => () => { const { d, line } = here(); apply(org.shiftSubtree(d, line, n, all ?? hiddenTo(line) !== undefined)); };
const move = (n: 1 | -1) => () => {
  const { d, line, ch } = here(), h = d.needHeading(line), from = h.line, shut = folded().filter(f => f.start >= from && f.start < h.treeEnd).map(f => f.start - from), r = org.moveSubtree(d, line, n);
  apply(r.edits); cursorTo(r.line + line - from, ch); foldLines(shut.map(x => x + r.line));
};
const insertNew = (over: boolean) => () => { const { d, line } = here(), r = org.insertItem(d, line, over) ?? org.insertHeading(d, line, over); apply(r.edits, { annotations: isolateHistory.of('before') }); cursorTo(r.line, r.ch); startTyping(); };

// Folding, as Doom's Tab does it: closed, or the text and the headings right below it.
function foldLines(lines: number[]) {
  const all = foldsOf(doc()), shut = new Set(folded().map(f => f.start)), list = lines.filter(n => all.has(n) && !shut.has(n)).map(n => foldOf(app.view.state, all.get(n)!));
  if (list.length) app.view.dispatch({ effects: list.map(f => foldEffect.of(f)) });
}
const unfoldLines = (which: (f: Shut) => boolean) => app.view.dispatch({ effects: folded().filter(which).map(f => unfoldEffect.of({ from: f.from, to: f.to })) });
export const restoreFolds = foldLines;
function cycle(want?: 'open' | 'close') {
  const { d, line } = here(), v = app.view, p = v.state.field(pieces).all.find(p => p.start === line);
  if (p) { const shut = !!closedAt(v.state, line); if (want === (shut ? 'close' : 'open')) return; v.dispatch({ effects: shut ? opening.of(p.from) : closing.of(null), selection: { anchor: p.from } }); return; }
  const h = d.headingAt(line), all = foldsOf(d), f = all.get(line);
  if (!f) { if (want === 'close' && h && all.has(h.line)) { cursorTo(h.line); foldLines([h.line]); } return; }
  const shut = folded().some(x => x.start === line);
  if (want === (shut ? 'close' : 'open')) return;
  if (shut) { unfoldLines(x => x.start === line); if (f.kind === 'heading') foldLines(h!.children.map(c => c.line)); return; }
  if (!want && app.config.tab === 'cycle' && h?.line === line && folded().some(x => x.start > line && x.end <= f.end)) { unfoldLines(x => x.start > line && x.end <= f.end); return; }
  foldLines([line]);
}
type Whole = 'showall' | 'overview' | 'content';
let whole: Whole = 'showall';
export function showAs(to: Whole) {
  whole = to; const d = doc(), { line } = here();
  unfoldLines(() => true); if (to === 'showall') return;
  let on = d.headingAt(line); if (to === 'overview') while (on?.parent) on = on.parent;
  if (on && on.line !== line) cursorTo(on.line);
  foldLines((to === 'overview' ? d.headings : d.headings.filter(h => !h.children.length)).map(h => h.line));
}
/** The state a file opens in: what #+STARTUP says, or else the settings. */
export function startup() { const s = doc().settings.startup, any = (...k: string[]) => k.some(x => s.has(x)); showAs(any('showall', 'showeverything', 'nofold') ? 'showall' : any('content') ? 'content' : any('overview', 'fold') ? 'overview' : app.config.startupFolded); }
const globalCycle = () => { showAs(({ showall: 'overview', overview: 'content', content: 'showall' } as const)[whole]); say({ overview: 'Overview', content: 'Contents', showall: 'Show all' }[whole]); };
const halfPage = (down: boolean) => () => { const v = app.view, box = v.scrollDOM, by = box.clientHeight / 2, r = v.moveVertically(v.state.selection.main, down, by); box.scrollTop += down ? by : -by; v.dispatch({ selection: { anchor: r.head } }); };
export function openLink(to: string | undefined) {
  if (!to) return say('No link here');
  const title = /^\*\s*(.*)$/.exec(to)?.[1] ?? (/^[\w+-]+:|[/\\]|\.\w+$/.test(to) ? undefined : to);
  if (title === undefined) { app.post({ type: 'link', to }); return; }
  const same = (s: string) => s.toLowerCase().replace(/\s+/g, ' ').trim(), h = doc().headings.find(h => same(name(h)) === same(title));
  if (h) { Vim.handleKey(cm(), 'm', 'user'); Vim.handleKey(cm(), "'", 'user'); reveal(h.line); } else say(`No headline is called "${title}"`);
}

const clock = (id: string) => () => toHost(line => app.post({ type: 'clock', id, line }));
const table = (what: 'insert' | 'update' | 'all') => () => toHost(line => app.post({ type: 'table', what, line }));
export const run: Record<string, (arg?: any) => void> = {
  'org.clockIn': clock('org.clockIn'), 'org.clockOut': clock('org.clockOut'), 'org.clockCancel': clock('org.clockCancel'), 'org.clockGoto': clock('org.clockGoto'), 'org.clockInLast': clock('org.clockInLast'), 'org.clockToggleLast': clock('org.clockToggleLast'),
  'org.clockTable': () => table(org.dynamicBlockAt(doc().lines, cursorLine()) ? 'update' : 'insert')(), 'org.updateTables': table('all'),
  'org.ctrlCCtrlC': () => {
    const { d, line } = here(), t = d.lines[line]; if (org.dynamicBlockAt(d.lines, line)) return table('update')();
    if (/^[ \t]*CLOCK:/.test(t)) return setLine(line, org.resumLine(t));
    if (org.isCheckbox(t)) return apply(org.toggleCheckbox(d, line));
    if (org.isTable(t)) return apply(org.alignTable(d.lines, line));
    if (d.headingAt(line)?.line === line) return setTags(line);
    throw new org.OrgError('Nothing to update here');
  },
  'org.todo': () => { const { d, line } = here(); ask({ title: name(d.needHeading(line)), hint: 'Press a key, or Space for no state', instant: true, items: [...states().map(k => ({ label: k.name, more: k.key, key: k.key, to: k.name })), { label: 'No state', more: 'Space', key: ' ' }] }, (i: Item) => setState(line, i.to)); },
  'org.todoKey': (key: string) => { const { line } = here(); if (key === ' ') return setState(line, undefined); const k = states().find(x => x.key === key); if (!k) throw new org.OrgError(`No TODO state uses the key "${key}"`); setState(line, k.name); },
  'org.tags': () => setTags(cursorLine()), 'org.schedule': plan('SCHEDULED', 'Schedule'), 'org.deadline': plan('DEADLINE', 'Deadline'),
  'org.timestamp': stampAt(true), 'org.timestampInactive': stampAt(false), 'org.timestampNow': () => insertText(org.stamp(new Date(), false, true)),
  'org.toggleCheckbox': () => { const { d, line } = here(); apply(org.toggleCheckbox(d, line)); },
  'org.promoteSubtree': shiftBy(-1, true), 'org.demoteSubtree': shiftBy(1, true), 'org.promote': shiftBy(-1, false), 'org.demote': shiftBy(1, false), 'org.shiftRight': shiftBy(1), 'org.shiftLeft': shiftBy(-1),
  'org.moveSubtreeDown': move(1), 'org.moveSubtreeUp': move(-1), 'org.insertHeadingBelow': insertNew(false), 'org.insertHeadingAbove': insertNew(true),
  'org.enter': () => { const { d, line } = here(); apply(org.clearItem(d, line)); cursorTo(line); },
  'org.halfPageDown': halfPage(true), 'org.halfPageUp': halfPage(false), 'org.right': byDay(1), 'org.left': byDay(-1),
  'org.up': () => void nudge((t, ch) => org.nudgeLine(t, ch, true)), 'org.down': () => void nudge((t, ch) => org.nudgeLine(t, ch, false)),
  'org.cycle': () => cycle(), 'org.globalCycle': globalCycle,
  'org.toggleRendered': () => toHost(line => app.post({ type: 'text', line })),
  'org.showKeys': () => ask({ title: 'Org keys', hint: 'Type to search; Enter runs the command', items: commands.filter(([id, , spc, more]) => run[id] && (spc || more)).map(([id, title, spc, more]) => ({ label: title, more: [spc && `space ${spc}`, ...(more ?? []).filter(m => m[2] !== 'mac' || app.settings.mac).map(m => m[0])].filter(x => !!x).map(k => pretty(k as string)).join('   '), id })) }, (i: Item) => run[i.id!]()),
  'workbench.action.gotoSymbol': () => ask({ title: 'Jump to a headline', items: doc().headings.map(h => ({ label: name(h), more: h.todo?.name ?? '', deep: h.level - 1, line: h.line })) }, (i: Item) => reveal(i.line!)),
  'workbench.action.showAllSymbols': () => toHost(() => app.post({ type: 'headlines' })),
  'vim.remap': () => vim.handleEx(cm(), 'nohlsearch'),
  'workbench.action.files.save': () => vscode('workbench.action.files.save'),
};
const pretty = (k: string) => k.replace(/shift\+([a-z])(?![a-z])/g, (_, c) => c.toUpperCase()).replace('shift+/', '?').replace('shift+. shift+.', '>>').replace('shift+, shift+,', '<<').replace(/ctrl\+/g, 'C-').replace(/alt\+/g, 'M-').replace(/cmd\+/g, 'Cmd-').replace(/shift\+/g, 'S-').replace(/enter/g, 'RET').replace('backspace', 'DEL').replace('space', 'SPC').replace('tab', 'TAB');

// ---- Vim commands that VS Code or org has a say in ----
vim.defineAction('undo', (_c: any, a: any) => { for (let i = 0; i < (a?.repeat ?? 1); i++) if (!undo(app.view)) { if (!i) say('Nothing more to undo'); break; } });
vim.defineAction('redo', (_c: any, a: any) => { for (let i = 0; i < (a?.repeat ?? 1); i++) if (!redo(app.view)) { if (!i) say('Nothing more to redo'); break; } });
const act = (keys: string, id: string, f: () => void) => { vim.defineAction(id, () => { attempt(f); }); vim.mapCommand(keys, 'action', id, {}, { context: 'normal' }); };
act('za', 'orgFold', () => cycle()); act('zo', 'orgOpen', () => cycle('open')); act('zc', 'orgClose', () => cycle('close')); act('zR', 'orgOpenAll', () => showAs('showall')); act('zM', 'orgCloseAll', () => showAs('overview'));
act('gx', 'orgLink', () => { const { line, ch } = here(); openLink(linkAt(lineAt(line).text, ch)); });
act('gt', 'nextTab', () => vscode('workbench.action.nextEditorInGroup')); act('gT', 'previousTab', () => vscode('workbench.action.previousEditorInGroup'));
const SAVE = 'workbench.action.files.save', CLOSE = 'workbench.action.closeActiveEditor';
vim.defineEx('write', 'w', () => vscode(SAVE)); vim.defineEx('quit', 'q', () => vscode(CLOSE)); vim.defineEx('wq', 'wq', () => { vscode(SAVE); vscode(CLOSE); }); vim.defineEx('xit', 'x', () => { vscode(SAVE); vscode(CLOSE); });
vim.defineEx('edit', 'e', () => vscode('workbench.action.quickOpen')); vim.defineEx('vsplit', 'vs', () => vscode('workbench.action.splitEditorRight')); vim.defineEx('split', 'sp', () => vscode('workbench.action.splitEditorDown'));
act('ZZ', 'saveClose', () => { vscode(SAVE); vscode(CLOSE); });
/** The person's own key changes from the VSCodeVim settings. */
export function userKeys() {
  for (const k of app.settings.vimKeys) try { (k.recursive ? vim.map : vim.noremap).call(vim, k.before.join(''), k.after.join(''), k.mode); } catch (e) { console.error(e); }
}

// ---- From keys to commands ----
const PUNCT: Record<string, string> = { Period: '.', Comma: ',', Slash: '/', Semicolon: ';', Quote: "'", BracketLeft: '[', BracketRight: ']', Backslash: '\\', Minus: '-', Equal: '=', Backquote: '`', Space: 'space', Enter: 'enter', NumpadEnter: 'enter', Tab: 'tab', Escape: 'escape', Backspace: 'backspace', ArrowUp: 'up', ArrowDown: 'down', ArrowLeft: 'left', ArrowRight: 'right' };
const order = (k: string) => { const p = k.split('+'), key = p.pop(); return [...['ctrl', 'shift', 'alt', 'cmd'].filter(m => p.includes(m)), key].join('+'); };
function strokeOf(e: KeyboardEvent): string | undefined {
  if (/^(Shift|Control|Alt|Meta|CapsLock)/.test(e.key) || (/^(Dead|Process|Unidentified)$/.test(e.key) && !e.altKey)) return undefined;
  // With Option held a Mac reports the accented letter, so go by the key itself there.
  const key = /^[a-z0-9]$/i.test(e.key) && !e.altKey ? e.key.toLowerCase() : PUNCT[e.code] ?? (/^(Key|Digit)/.test(e.code) ? e.code.slice(-1).toLowerCase() : e.key.toLowerCase());
  return order([e.ctrlKey && 'ctrl', e.shiftKey && 'shift', e.altKey && 'alt', e.metaKey && 'cmd', key].filter(Boolean).join('+'));
}
interface Now { line: number; text: string; ch: number; mode: string; idle: boolean }
interface Binding { keys: string[]; when: string[]; f: () => void; title: string }
const NORMAL = "vim.mode == 'Normal' && !(vim.command)", INSERT = "vim.mode == 'Insert'";
const bindings: Binding[] = [];
const bind = (keys: string, when: string | null | undefined, f: () => void, title: string) => bindings.push({ keys: keys.split(' ').map(order), when: when?.split(' && ') ?? [], f, title });
export function bindAll() {
  bindings.length = 0; const { leader, mac } = app.settings;
  if (leader) {
    for (const [id, title, spc] of commands) if (spc && run[id]) { bind(`space ${spc}`, NORMAL, run[id], title); bind(`alt+space ${spc}`, INSERT, run[id], title); }
    for (const [key, char] of letters) for (const [lead, when] of [['space', NORMAL], ['alt+space', INSERT]]) bind(`${lead} m t ${key}`, when, () => run['org.todoKey'](char), char);
    for (const [keys, title, id, args] of general) bind(`space ${keys}`, NORMAL, run[id] ?? (() => vscode(id, args)), title);
  }
  for (const [keys, title, id] of pickers) bind(mac ? keys : keys.replace('cmd', 'ctrl+alt'), null, run[id], title);
  for (const [id, title, , more] of commands) for (const [keys, when, os] of more ?? []) if (run[id] && (os !== 'mac' || mac)) bind(keys, when, run[id], title);
  for (const [keys, title, id, args] of [...general.filter(g => /^w [a-z]$/.test(g[0])), ['w q', 'Close window', 'workbench.action.closeGroup'], ['w c', 'Close editor', 'workbench.action.closeActiveEditor'], ['w w', 'Next window', 'workbench.action.focusNextGroup']] as typeof general) bind(`ctrl+${keys}`, NORMAL, () => vscode(id, args), title);
  const cmd = mac ? 'cmd' : 'ctrl';
  bind(`${cmd}+s`, null, run[SAVE], 'Save'); bind(`${cmd}+z`, null, () => { if (!undo(app.view)) say('Nothing more to undo'); }, 'Undo'); bind(`${cmd}+shift+z`, null, () => { if (!redo(app.view)) say('Nothing more to redo'); }, 'Redo');
}

const modeOf = (v: any) => !v ? 'Normal' : v.insertMode ? 'Insert' : v.visualMode ? (v.visualLine ? 'VisualLine' : v.visualBlock ? 'VisualBlock' : 'Visual') : 'Normal';
const idle = (v: any) => !v || (!v.inputState.keyBuffer.length && !v.inputState.operator && !v.inputState.registerName && !v.inputState.prefixRepeat.length && !v.expectLiteralNext);
const facts: Record<string, (n: Now) => boolean> = { // the names the key list uses
  'org.onHeading': ({ text }) => /^\*+[ \t]/.test(text), 'org.onFold': ({ text, line }) => /^\*+[ \t]|^[ \t]*:[\w-]+:[ \t]*$|^[ \t]*#\+begin/i.test(text) || !!closedAt(app.view.state, line), 'org.onCheckbox': ({ text }) => org.isCheckbox(text),
  'org.onEmptyItem': ({ text }) => org.isEmptyItem(text), 'org.onTimestamp': ({ text, ch }) => org.timestampsIn(text).some(f => ch >= f.start && ch < f.end), suggestWidgetVisible: () => false, inSnippetMode: () => false,
};
function holds(term: string, now: Now): boolean {
  let m; if (/^!\(vim\.command/.test(term)) return now.idle;
  if ((m = /^\((.*)\)$/.exec(term))) return m[1].split(' || ').some(t => holds(t, now));
  if ((m = /^vim\.mode (==|!=) '(\w+)'$/.exec(term))) return (now.mode === m[2]) === (m[1] === '==');
  if (term[0] === '!') return !holds(term.slice(1), now);
  if (!facts[term]) throw new Error(`Unknown condition ${term}`); return facts[term](now);
}
const snapshot = (): Now => { const line = cursorLine(), l = lineAt(line), v = vimNow(); return { line, text: l.text, ch: app.view.state.selection.main.head - l.from, mode: modeOf(v), idle: idle(v) }; };

/** Vim keys that need to know about hidden text. True when dealt with. */
function onHidden(k: string, now: Now): boolean {
  const view = app.view, p = closedAt(view.state, now.line);
  if (now.mode === 'VisualLine' && ['y', 'd', 'x'].includes(k) && !vimNow().inputState.keyBuffer.length) {
    const s = view.state.selection.main, a = view.state.doc.lineAt(s.from).number - 1, last = view.state.doc.lineAt(s.to).number - 1, z = hiddenTo(last); if (z === undefined) return false;
    const from = lineAt(a).from, to = lineAt(z).to, text = `${view.state.sliceDoc(from, to)}\n`, reg = vimNow().inputState.registerName; registers.pushText(reg, k === 'y' ? 'yank' : 'delete', text, true, false); vim.exitVisualMode(cm());
    if (k === 'y') view.dispatch({ selection: { anchor: from } }); else { const end = Math.min(to + 1, view.state.doc.length), start = to === view.state.doc.length ? Math.max(0, from - 1) : from; view.dispatch({ changes: { from: start, to: end }, selection: { anchor: start }, annotations: isolateHistory.of('full') }); }
    say(`${z - a + 1} lines ${k === 'y' ? 'copied' : 'deleted'}`); return true;
  }
  if (now.mode !== 'Normal' || !now.idle) return false;
  const end = hiddenTo(now.line);
  if (k === 'p' && end !== undefined) { const r = registers.getRegister('"'); if (!r.linewise) return false; const at = lineAt(end).to; view.dispatch({ changes: { from: at, insert: `\n${r.toString().replace(/\n$/, '')}` }, selection: { anchor: at + 1 }, scrollIntoView: true, annotations: isolateHistory.of('full') }); return true; }
  // Vim's O goes by way of the line above, which can't hold the cursor when it is part of a drawn piece.
  if (k === 'shift+o' && (p || (now.line > 0 && closedAt(view.state, now.line - 1)))) { const at = lineAt(p?.start ?? now.line).from; view.dispatch({ changes: { from: at, insert: '\n' }, selection: { anchor: at }, annotations: isolateHistory.of('before') }); Vim.handleKey(cm(), 'i', 'user'); return true; }
  if (!p) return false;
  if (k === 'o') { const at = lineAt(p.end).to; view.dispatch({ changes: { from: at, insert: '\n' }, selection: { anchor: at + 1 }, annotations: isolateHistory.of('before') }); Vim.handleKey(cm(), 'i', 'user'); return true; }
  if (['enter', 'i', 'shift+i', 'a', 'shift+a', 'c', 's', 'x', 'r', 'shift+c', 'shift+s', 'shift+x', 'shift+r', 'shift+d'].includes(k)) { view.dispatch({ effects: opening.of(p.from), selection: { anchor: p.from } }); return true; }
  return false;
}

let pending: string[] = [], hintTimer: ReturnType<typeof setTimeout> | undefined;
const GROUP: Record<string, string> = { m: 'org', 'm c': 'clock', 'm t': 'state', 'm d': 'dates', 'm s': 'subtree', f: 'file', b: 'buffer', w: 'window' };
const TIP = { clock: 'C-c C-c updates the table, Enter opens its text', table: 'Enter opens the text of the table', drawer: 'Tab opens the drawer' };
/** Bottom right: the keys pressed so far, or what can be done with the piece under the cursor. */
export function corner() { const p = closedAt(app.view.state, cursorLine()), e = $('keys'); e.className = pending.length ? '' : 'soft'; e.textContent = pending.length ? `${pretty(pending.join(' '))} …` : p && !inInsert() ? TIP[p.kind] : ''; }
export function setPending(keys: string[]) {
  pending = keys; clearTimeout(hintTimer); corner(); $('hint').hidden = true; if (!keys.length) return;
  hintTimer = setTimeout(() => {
    const now = snapshot(), n = keys.length, next = new Map<string, string>();
    for (const b of bindings) if (b.keys.length > n && keys.every((k, i) => b.keys[i] === k) && b.when.every(t => holds(t, now))) {
      const path = b.keys.slice(1, n + 1).join(' '), more = b.keys.length > n + 1;
      if (b.keys.slice(1, 3).join(' ') === 'm t' && b.title.length === 1 && n === 3) { const s = states().find(k => k.key === b.title); if (s) next.set(b.keys[n], s.name); else if (b.title === ' ') next.set(b.keys[n], 'no state'); continue; }
      next.set(b.keys[n], more ? `${GROUP[path] ?? 'more'}…` : b.title);
    }
    $('hint').innerHTML = [...next].map(([k, t]) => `<div><kbd>${esc(pretty(k))}</kbd>${esc(t)}</div>`).join(''); $('toast').hidden = true; $('hint').hidden = false;
  }, 450);
}
/** Runs before Vim sees the key. Every key is looked up at once, so fast typing never gets ahead of it. */
function keydown(e: KeyboardEvent): boolean {
  if (e.isComposing || (e.target as Element | null)?.closest?.('.cm-panels')) return false;
  const k = strokeOf(e); if (!k) return false;
  if (pending.length && (k === 'escape' || k === 'ctrl+g')) { setPending([]); return true; }
  const now = snapshot(); if (!pending.length && onHidden(k, now)) return true;
  const seq = [...pending, k], match = bindings.filter(b => b.keys.length >= seq.length && seq.every((x, i) => b.keys[i] === x) && b.when.every(t => holds(t, now)));
  if (match.some(b => b.keys.length > seq.length)) { setPending(seq); return true; }
  const b = match[match.length - 1], was = pending.length; if (was) setPending([]);
  if (b) { attempt(b.f); return true; }
  if (was) { say(`Nothing on ${pretty(seq.join(' '))}`); return true; }
  return false;
}
export const orgKeys = Prec.highest(EditorView.domEventHandlers({
  keydown, blur: () => { if (pending.length) setTimeout(() => { if (!app.view.hasFocus) setPending([]); }, 300); return false; }, // VS Code can take the focus and give it straight back
  copy: e => {
    const view = app.view, s = view.state.selection.main, last = view.state.doc.lineAt(s.to), z = s.empty || s.to === last.to ? hiddenTo(last.number - 1) : undefined; if (z === undefined || !e.clipboardData) return false;
    const from = s.empty ? last.from : s.from; e.clipboardData.setData('text/plain', `${view.state.sliceDoc(from, lineAt(z).to)}\n`); e.preventDefault(); say(`${z + 2 - view.state.doc.lineAt(from).number} lines copied`); return true;
  },
  mousedown: (e, v) => {
    const el = e.target as Element, kw = el.closest?.('.o-kw'), link = el.closest?.('.o-l');
    if (link && (e.metaKey || e.ctrlKey)) { e.preventDefault(); const pos = v.posAtDOM(link, 0), l = v.state.doc.lineAt(pos); openLink(linkAt(l.text, pos - l.from)); return true; }
    if (!kw || e.button || v.state.readOnly) return false;
    e.preventDefault(); const line = v.state.doc.lineAt(v.posAtDOM(kw)).number - 1; attempt(() => setState(line, org.neighbour(doc(), line, 1))); return true;
  },
}));
export const cursorAt = (line: number) => EditorSelection.cursor(lineAt(Math.min(line, lastLine())).from);
