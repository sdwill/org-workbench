// Keys and commands. The list of keys is the one package.json is made from, so the two views can't drift apart.
import { EditorSelection, EditorState, Prec } from '@codemirror/state';
import { EditorView } from '@codemirror/view';
import { foldEffect, foldedRanges, unfoldEffect } from '@codemirror/language';
import { indentLess, indentMore, isolateHistory, redo, undo } from '@codemirror/commands';
import { getCM, Vim } from '@replit/codemirror-vim';
import * as org from '../../core/src';
import { commands, general, letters, NO_CHAR, pickers, windowKeys } from '../keys.mjs';
import { $, app, attempt, esc, name, say } from './app';
import { ask, askDate, askWhen, closeAsk, Item } from './ask';
import { closeTips, definition, hoverHere, nextPython, onPython, suggesting, suggestKey } from './python';
import { order, pretty, strokeOf } from './stroke';
import { apply, closedAt, closing, cursorLine, doc, folded, foldOf, foldsOf, lastLine, lineAt, linkAt, opening, pieces, Shut } from './notes';

// The Vim emulator has no useful types for its insides.
/* eslint-disable @typescript-eslint/no-explicit-any */
const vim = Vim as any;
const cm = () => getCM(app.view) as any;
export const vimNow = () => cm()?.state.vim;
export const inInsert = (): boolean => !!vimNow()?.insertMode;

// ---- Talking to VS Code ----
const waiting: { pos: number; send: (line: number, ch: number) => void }[] = [];
let settled = () => true;
/** Run something in VS Code once it has every edit made here, with the line the cursor was on when it was asked for. */
export function toHost(send: (line: number, ch: number) => void, pos = app.view.state.selection.main.head) { waiting.push({ pos, send }); sendWaiting(); }
export function sendWaiting() { if (waiting.length && settled()) for (const w of waiting.splice(0)) { const at = Math.min(w.pos, app.view.state.doc.length), l = app.view.state.doc.lineAt(at); w.send(l.number - 1, at - l.from); } }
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
// gj and gk by rows on screen, as Vim has them. A folded heading's row ends after its …, where the text hidden under it
// ends, so a move that lands there (or anywhere in the hidden text) stays on the heading, at its last character.
const onScreen = (pos: any, Pos: any, visual: boolean) => {
  const f = folded().find(f => pos.line > f.start && pos.line <= f.end); if (!f) return new Pos(pos.line, pos.ch);
  const n = lineAt(f.start).length; return new Pos(f.start, Math.max(0, visual ? n : n - 1));
};
/**
 * A drawn piece (a drawer, a table, a clock table) is one row on screen, so a row move would pass over it. Stop on it instead:
 * on a drawer or a table, where Tab or RET opens it; on a clock table's first line going down or its last going up, which opens it.
 */
const intoPiece = (from: any, to: any, Pos: any) => {
  const f = app.view.state.field(pieces), down = to.line > from.line;
  const p = f.all.find(p => p.from !== f.open && (down ? from.line < p.start && to.line >= p.start : from.line > p.end && to.line <= p.end));
  return p && new Pos(p.kind === 'clock' && !down ? p.end : p.start, 0);
};
vim.defineMotion('moveByDisplayLines', function (this: any, c: any, head: any, args: any, v: any) {
  if (![this.moveByDisplayLines, this.moveByScroll, this.moveByLines, this.moveToColumn, this.moveToEol].includes(v.lastMotion)) v.lastHSPos = c.charCoords(head, 'div').left;
  let cur = onScreen(head, head.constructor, v.visualMode);
  for (let i = Math.round(args.repeat); i > 0; i--) { const r = c.findPosV(cur, args.forward ? 1 : -1, 'line', v.lastHSPos); if (r.hitSide) break; const k = intoPiece(cur, r, head.constructor); if (k) { cur = k; break; } cur = onScreen(r, head.constructor, v.visualMode); }
  if (cur.line !== head.line || cur.ch !== head.ch) v.lastHPos = cur.ch;
  return cur;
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

/** Headlines of every org file in the folder, found by VS Code. */
export const pickHeadline = (items: Item[]) => ask({ title: 'Jump to a headline in any file', items }, (i: Item) => app.post({ type: 'open', path: i.path, line: i.line }));

// ---- Commands ----
const here = () => { const line = cursorLine(); return { d: doc(), line, ch: app.view.state.selection.main.head - lineAt(line).from }; };
const cursorTo = (line: number, ch = 0, more = {}) => { const l = lineAt(Math.min(line, lastLine())); app.view.dispatch({ selection: { anchor: Math.min(l.from + ch, l.to) }, scrollIntoView: true, ...more }); };
const setLine = (line: number, text: string) => { const l = lineAt(line); if (l.text === text) return; const at = app.view.state.selection.main.head - l.from; app.view.dispatch({ changes: { from: l.from, to: l.to, insert: text }, annotations: isolateHistory.of('full'), selection: at >= 0 && at <= l.length ? { anchor: l.from + Math.min(at, text.length) } : undefined }); };
const startTyping = () => { if (!inInsert()) Vim.handleKey(cm(), 'A', 'user'); };
const insertText = (text: string) => { const { line, ch } = here(), l = lineAt(line), normal = !inInsert(), at = l.from + (normal && l.length && ch === l.length - 1 ? l.length : ch); app.view.dispatch({ changes: { from: at, insert: text }, selection: { anchor: at + text.length - (normal ? 1 : 0) }, scrollIntoView: true }); };
/** Open whatever hides a line and put the cursor on it. */
export function reveal(line: number, ch?: number) {
  line = Math.max(0, Math.min(line, lastLine()));
  app.view.dispatch({ effects: folded().filter(f => f.start < line && f.end >= line).map(f => unfoldEffect.of({ from: f.from, to: f.to })) });
  const l = lineAt(line); app.view.dispatch({ selection: { anchor: l.from + Math.min(ch ?? /^\*+[ \t]+/.exec(l.text)?.[0].length ?? 0, l.length) }, effects: EditorView.scrollIntoView(l.from, { y: 'center' }) });
  if ($('ask').hidden && document.hasFocus()) app.view.focus();
}

function setState(line: number, to?: string) {
  let when: Date | undefined;
  const finish = (note?: string) => {
    const r = org.setTodo(doc(), line, to, new Date(), note, when); apply(r.edits);
    if (r.clockedOut) say(`${to}. Clock stopped`);
    else if (r.repeated) { const p = doc().planning(doc().headingAt(line)!), next = p.SCHEDULED ?? p.DEADLINE; say(`Done for now${next ? `. Next: ${org.formatTimestamp(next)}` : ''}`); }
  };
  const noted = () => { if (org.wantsNote(doc(), line, to)) ask({ title: `Note for ${to}`, hint: 'Leave empty for none' }, finish); else finish(); };
  const back = org.backdate(doc(), line, to, new Date());
  if (back) askWhen(to!, back, at => { when = at; noted(); }); else noted();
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
/**
 * Tab and S-Tab, > and < in visual mode: every heading the selection touches, as org does with a region; the selection stays.
 * With no heading there, the key does what it does without org. On headings a count is dropped, as evil-org does.
 */
const shiftSelected = (n: 1 | -1, otherwise: () => void) => () => {
  const s = app.view.state, r = s.selection.main, from = s.doc.lineAt(r.from).number - 1, end = s.doc.lineAt(r.to), last = end.number - 1 > from && r.to === end.from ? end.number - 2 : end.number - 1;
  const edits = org.shiftHeadings(doc(), from, hiddenTo(last) ?? last, n);
  if (!edits) return otherwise();
  const st = vimNow()?.inputState; if (st) { st.keyBuffer = []; st.prefixRepeat = []; st.motionRepeat = []; } // the count
  const at = (p: org.Pos) => s.doc.line(p.line + 1).from + p.ch, changes = s.changes(edits.map(e => ({ from: at(e.start), to: at(e.end), insert: e.text })));
  app.view.dispatch({ changes, selection: EditorSelection.range(changes.mapPos(r.anchor, -1), changes.mapPos(r.head, -1)), annotations: isolateHistory.of('full') });
};
/** Vim's own > or <, with the count it holds. */
const vimShift = (key: string) => () => { Vim.handleKey(cm(), key, 'user'); };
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
  const { d, line } = here(), v = app.view, p = v.state.field(pieces).all.find(p => p.kind !== 'clock' && p.start === line);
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
/** S-Tab, as org-global-cycle: overview, then contents and everything while it is pressed again. Any other key starts over. */
const globalCycle = () => { showAs(again ? ({ showall: 'overview', overview: 'content', content: 'showall' } as const)[whole] : 'overview'); say({ overview: 'Overview', content: 'Contents', showall: 'Show all' }[whole]); };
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
const block = (what: 'here' | 'cell' | 'cells' | 'cellsAbove' | 'cellsSubtree' | 'tangle' | 'run' | 'all' | 'subtree' | 'clear' | 'pick') => () => toHost(line => app.post({ type: 'block', what, line }));
const refile = (how: 'pick' | 'file' | 'clock' | 'last') => () => toHost(line => app.post({ type: 'refile', how, line }));
export const run: Record<string, (arg?: any) => void> = {
  'org.clockIn': clock('org.clockIn'), 'org.clockOut': clock('org.clockOut'), 'org.clockCancel': clock('org.clockCancel'), 'org.clockGoto': clock('org.clockGoto'), 'org.clockInLast': clock('org.clockInLast'), 'org.clockToggleLast': clock('org.clockToggleLast'),
  'org.clockTable': () => table(org.dynamicBlockAt(doc().lines, cursorLine()) ? 'update' : 'insert')(), 'org.updateTables': table('all'),
  'org.ctrlCCtrlC': () => {
    const { d, line } = here(), t = d.lines[line]; if (org.dynamicBlockAt(d.lines, line)) return table('update')();
    if (org.srcBlockAt(d, line)) return block('here')();
    if (/^[ \t]*CLOCK:/.test(t)) return setLine(line, org.resumLine(t));
    if (org.isCheckbox(t)) return apply(org.toggleCheckbox(d, line));
    if (org.isTable(t)) return apply(org.alignTable(d.lines, line));
    if (d.headingAt(line)?.line === line) return setTags(line);
    throw new org.OrgError('Nothing to update here');
  },
  'org.runCell': block('cell'), 'org.runCells': block('cells'), 'org.runCellsAbove': block('cellsAbove'), 'org.runCellsSubtree': block('cellsSubtree'), 'org.tangle': block('tangle'),
  'org.runCellNext': () => { const next = nextPython(doc(), cursorLine()); block('cell')(); if (next !== undefined) reveal(next); },
  'org.runBlock': block('run'), 'org.runAllBlocks': block('all'), 'org.runSubtreeBlocks': block('subtree'), 'org.clearResults': block('clear'), 'org.pickInterpreter': block('pick'), 'org.stopBlocks': () => vscode('org.stopBlocks'),
  'org.todo': () => { const { d, line } = here(); ask({ title: name(d.needHeading(line)), hint: 'Press a key, or Space for no state', instant: true, items: [...states().map(k => ({ label: k.name, more: k.key, key: k.key, to: k.name })), { label: 'No state', more: 'Space', key: ' ' }] }, (i: Item) => setState(line, i.to)); },
  'org.todoKey': (key: string) => { const { line } = here(); if (key === ' ') return setState(line, undefined); const k = states().find(x => x.key === key); if (!k) throw new org.OrgError(`No TODO state uses the key "${key}"`); setState(line, k.name); },
  'org.tags': () => setTags(cursorLine()), 'org.schedule': plan('SCHEDULED', 'Schedule'), 'org.deadline': plan('DEADLINE', 'Deadline'),
  'org.timestamp': stampAt(true), 'org.timestampInactive': stampAt(false), 'org.timestampNow': () => insertText(org.stamp(new Date(), false, true)),
  'org.toggleCheckbox': () => { const { d, line } = here(); apply(org.toggleCheckbox(d, line)); },
  'org.spaceHeadings': () => { const r = org.spaceHeadings(doc()); apply(r.edits); say(r.count ? `${r.count === 1 ? '1 blank line' : `${r.count} blank lines`} added before headings` : 'Every heading has a blank line before it already'); },
  'org.promoteSubtree': shiftBy(-1, true), 'org.demoteSubtree': shiftBy(1, true), 'org.promote': shiftBy(-1, false), 'org.demote': shiftBy(1, false), 'org.shiftRight': shiftBy(1), 'org.shiftLeft': shiftBy(-1), 'org.demoteHeadings': shiftSelected(1, () => { if (facts['org.onFold'](snapshot())) cycle(); }), 'org.promoteHeadings': shiftSelected(-1, () => globalCycle()),
  'org.demoteHeadingsOrIndent': shiftSelected(1, vimShift('>')), 'org.promoteHeadingsOrOutdent': shiftSelected(-1, vimShift('<')),
  'org.moveSubtreeDown': move(1), 'org.moveSubtreeUp': move(-1), 'org.insertHeadingBelow': insertNew(false), 'org.insertHeadingAbove': insertNew(true),
  'org.enter': () => { const { d, line } = here(); apply(org.clearItem(d, line)); cursorTo(line); },
  'org.halfPageDown': halfPage(true), 'org.halfPageUp': halfPage(false), 'org.right': byDay(1), 'org.left': byDay(-1),
  'org.up': () => void nudge((t, ch) => org.nudgeLine(t, ch, true)), 'org.down': () => void nudge((t, ch) => org.nudgeLine(t, ch, false)),
  'org.cycle': () => cycle(), 'org.globalCycle': globalCycle,
  'org.toggleRendered': () => toHost(line => app.post({ type: 'text', line })),
  'org.toggleLineNumbers': () => vscode('org.toggleLineNumbers'), 'org.toggleGitGutter': () => vscode('org.toggleGitGutter'),
  'org.agenda': () => vscode('org.agenda'), 'org.capture': () => vscode('org.capture'),
  'org.captureFinish': () => vscode('org.captureFinish'), 'org.captureAbort': () => vscode('org.captureAbort'),
  'org.refile': refile('pick'), 'org.refileInFile': refile('file'), 'org.refileToClock': refile('clock'), 'org.refileToLast': refile('last'),
  'org.showKeys': () => ask({ title: 'Org keys', hint: 'Type to search; Enter runs the command', items: commands.filter(([id, , spc, more]) => run[id] && (spc || more)).map(([id, title, spc, more]) => ({ label: title, more: [spc && `space ${spc}`, ...(more ?? []).filter(m => m[2] !== 'mac' || app.settings.mac).map(m => m[0])].filter(x => !!x).map(k => pretty(k as string)).join('   '), id })) }, (i: Item) => run[i.id!]()),
  'workbench.action.gotoSymbol': () => ask({ title: 'Jump to a headline', items: doc().headings.map(h => ({ label: name(h), more: h.todo?.name ?? '', deep: h.level - 1, line: h.line })) }, (i: Item) => reveal(i.line!)),
  'workbench.action.showAllSymbols': () => toHost(() => app.post({ type: 'headlines' })),
  'vim.remap': () => vim.handleEx(cm(), 'nohlsearch'),
  'workbench.action.files.save': () => { if (app.capture) say('C-c C-c or ZZ files the capture; C-c C-k or ZQ drops it'); else vscode('workbench.action.files.save'); },
};

// ---- Vim commands that VS Code or org has a say in ----
// Undo puts back the selection from before the change, which after a change made in visual mode would start visual mode
// again. Vim's u ends in normal mode, at the start of what changed.
const toNormal = () => { const r = app.view.state.selection.main; if (!r.empty) app.view.dispatch({ selection: { anchor: r.from } }); };
vim.defineAction('undo', (_c: any, a: any) => { for (let i = 0; i < (a?.repeat ?? 1); i++) if (!undo(app.view)) { if (!i) say('Nothing more to undo'); break; } toNormal(); });
vim.defineAction('redo', (_c: any, a: any) => { for (let i = 0; i < (a?.repeat ?? 1); i++) if (!redo(app.view)) { if (!i) say('Nothing more to redo'); break; } toNormal(); });
const act = (keys: string, id: string, f: () => void) => { vim.defineAction(id, () => { attempt(f); }); vim.mapCommand(keys, 'action', id, {}, { context: 'normal' }); };
act('za', 'orgFold', () => cycle()); act('zo', 'orgOpen', () => cycle('open')); act('zc', 'orgClose', () => cycle('close')); act('zR', 'orgOpenAll', () => showAs('showall')); act('zM', 'orgCloseAll', () => showAs('overview'));
act('gx', 'orgLink', () => { const { line, ch } = here(); openLink(linkAt(lineAt(line).text, ch)); });
act('gd', 'orgDefinition', definition); act('K', 'orgHover', hoverHere); act('gh', 'orgHoverToo', hoverHere);
act('gt', 'nextTab', () => vscode('workbench.action.nextEditorInGroup')); act('gT', 'previousTab', () => vscode('workbench.action.previousEditorInGroup'));
const SAVE = 'workbench.action.files.save', CLOSE = 'workbench.action.closeActiveEditor';
// In the capture view, :wq and :x file the capture and :q drops it, as ZZ and ZQ do.
const saveClose = () => { if (app.capture) return run['org.captureFinish'](); vscode(SAVE); vscode(CLOSE); };
vim.defineEx('write', 'w', () => run[SAVE]()); vim.defineEx('quit', 'q', () => (app.capture ? run['org.captureAbort']() : vscode(CLOSE))); vim.defineEx('wq', 'wq', saveClose); vim.defineEx('xit', 'x', saveClose);
vim.defineEx('edit', 'e', () => vscode('workbench.action.quickOpen')); vim.defineEx('vsplit', 'vs', () => vscode('workbench.action.splitEditorRight')); vim.defineEx('split', 'sp', () => vscode('workbench.action.splitEditorDown'));
act('ZZ', 'saveClose', saveClose);
/** The person's own key changes from the VSCodeVim settings. */
export function userKeys() {
  for (const k of app.settings.vimKeys) try { (k.recursive ? vim.map : vim.noremap).call(vim, k.before.join(''), k.after.join(''), k.mode); } catch (e) { console.error(e); }
}

// ---- From keys to commands ----
interface Now { line: number; text: string; ch: number; mode: string; idle: boolean; ready: boolean }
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
  for (const [k, title, id, args] of windowKeys) bind(`ctrl+w ${k}`, NORMAL, () => vscode(id, args), title);
  const cmd = mac ? 'cmd' : 'ctrl';
  bind(`${cmd}+s`, null, run[SAVE], 'Save'); bind(`${cmd}+z`, null, () => { if (!undo(app.view)) say('Nothing more to undo'); }, 'Undo'); bind(`${cmd}+shift+z`, null, () => { if (!redo(app.view)) say('Nothing more to redo'); }, 'Redo');
}

const modeOf = (v: any) => !v ? 'Normal' : v.insertMode ? 'Insert' : v.visualMode ? (v.visualLine ? 'VisualLine' : v.visualBlock ? 'VisualBlock' : 'Visual') : 'Normal';
/** Not in the middle of a command, though perhaps holding a count. */
const ready = (v: any) => !v || (v.inputState.keyBuffer.every((k: string) => /^\d$/.test(k)) && !v.inputState.operator && !v.expectLiteralNext); // a count waits in keyBuffer
const idle = (v: any) => !v || (!v.inputState.keyBuffer.length && !v.inputState.operator && !v.inputState.registerName && !v.inputState.prefixRepeat.length && !v.expectLiteralNext);
const facts: Record<string, (n: Now) => boolean> = { // the names the key list uses
  'org.onHeading': ({ text }) => /^\*+[ \t]/.test(text), 'org.onFold': ({ text, line }) => /^\*+[ \t]|^[ \t]*:[\w-]+:[ \t]*$|^[ \t]*#\+begin/i.test(text) || !!closedAt(app.view.state, line), 'org.onCheckbox': ({ text }) => org.isCheckbox(text),
  'org.onEmptyItem': ({ text }) => org.isEmptyItem(text), 'org.onTimestamp': ({ text, ch }) => org.timestampsIn(text).some(f => ch >= f.start && ch < f.end), suggestWidgetVisible: () => suggesting(), 'org.onPython': ({ line }) => onPython(doc(), line), inSnippetMode: () => false, 'org.capturing': () => app.capture,
};
function holds(term: string, now: Now): boolean {
  let m; if (term === NO_CHAR) return now.ready; if (/^!\(vim\.command/.test(term)) return now.idle;
  if ((m = /^\((.*)\)$/.exec(term))) return m[1].split(' || ').some(t => holds(t, now));
  if ((m = /^vim\.mode (==|!=) '(\w+)'$/.exec(term))) return (now.mode === m[2]) === (m[1] === '==');
  if (term[0] === '!') return !holds(term.slice(1), now);
  if (!facts[term]) throw new Error(`Unknown condition ${term}`); return facts[term](now);
}
const snapshot = (): Now => { const line = cursorLine(), l = lineAt(line), v = vimNow(); return { line, text: l.text, ch: app.view.state.selection.main.head - l.from, mode: modeOf(v), idle: idle(v), ready: ready(v) }; };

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
const GROUP: Record<string, string> = { m: 'org', 'm c': 'clock', 'm t': 'state', 'm d': 'dates', 'm r': 'refile', 'm s': 'subtree', 'm j': 'python', f: 'file', b: 'buffer', w: 'window', t: 'toggle' };
const TIP: Record<string, string> = { table: 'Enter opens the text of the table', drawer: 'Tab opens the drawer' };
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
/** The command run by the last key, and whether this key runs it again. */
let last: (() => void) | undefined, again = false;
/** Set while Vim handles a key, so that skipFolds knows a cursor move is one of its motions. */
let byVim = false;
/** Motions that open folds in Vim too: searches and marks. */
const REVEALS = new Set(['findNext', 'findAndSelectNextInclusive', 'goToMark', 'jumpToMark']);
/**
 * Vim's motions step over folded text as if it weren't there: one that would land in it goes on to the next line on
 * screen, or back to the heading. CodeMirror would otherwise open any fold the cursor lands in.
 */
export const skipFolds = EditorState.transactionFilter.of(tr => {
  if (!byVim || tr.docChanged || !tr.selection || inInsert() || REVEALS.has(vimNow()?.lastMotion?.name)) return tr;
  const was = tr.startState.selection.main.head, sel = tr.selection.main, head = sel.head, s = tr.startState;
  let fold: { from: number; to: number } | undefined;
  foldedRanges(s).between(head, head, (from, to) => { if (from < head && head <= to && (!fold || from < fold.from)) fold = { from, to }; }); // the outermost one
  if (!fold) return tr;
  const after = fold.to < s.doc.length ? fold.to + 1 : undefined, heading = s.doc.lineAt(fold.from), end = vimNow()?.visualMode ? fold.from : Math.max(heading.from, fold.from - 1);
  const to = head > was && after !== undefined ? after : end;
  return [tr, { selection: sel.empty ? EditorSelection.cursor(to) : EditorSelection.range(sel.anchor, to), sequential: true }];
});

/** Tab while typing, as VS Code does it with spaces: to the next tab stop, or every selected line one step in. */
const indent = (v: EditorView) => {
  const s = v.state, size = org.pythonAt(doc(), cursorLine()) ? 4 : s.tabSize; if (s.selection.ranges.some(r => !r.empty)) return indentMore(v);
  v.dispatch(s.changeByRange(r => { const l = s.doc.lineAt(r.head), col = r.head - l.from, add = ' '.repeat(size - (col % size)); return { changes: { from: r.head, insert: add }, range: EditorSelection.cursor(r.head + add.length) }; }), { scrollIntoView: true, userEvent: 'input' });
  return true;
};
/** Runs before Vim sees the key. Every key is looked up at once, so fast typing never gets ahead of it. */
function keydown(e: KeyboardEvent): boolean {
  if (e.isComposing || (e.target as Element | null)?.closest?.('.cm-panels')) return false;
  const k = strokeOf(e); if (!k) return false;
  if (inInsert() && suggestKey(k)) return true;
  if (k === 'escape') closeTips();
  if (pending.length && (k === 'escape' || k === 'ctrl+g')) { setPending([]); return true; }
  const now = snapshot(); if (!pending.length && onHidden(k, now)) return true;
  const seq = [...pending, k], match = bindings.filter(b => b.keys.length >= seq.length && seq.every((x, i) => b.keys[i] === x) && b.when.every(t => holds(t, now)));
  if (match.some(b => b.keys.length > seq.length)) { setPending(seq); return true; }
  const b = match[match.length - 1], was = pending.length; if (was) setPending([]);
  again = !!b && b.f === last; last = b?.f;
  if (b) { attempt(b.f); return true; }
  if (was) { say(`Nothing on ${pretty(seq.join(' '))}`); return true; }
  if (k === 'tab' || k === 'shift+tab') { if (now.mode === 'Insert' && !app.view.state.readOnly) (k === 'tab' ? indent : indentLess)(app.view); return true; } // never the browser's Tab, which takes the focus out of the page
  byVim = true; queueMicrotask(() => { byVim = false; }); // Vim handles the key straight after this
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
export { closeAsk };
export const cursorAt = (line: number) => EditorSelection.cursor(lineAt(Math.min(line, lastLine())).from);
