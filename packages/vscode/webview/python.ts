// Writing Python in a source block: suggestions, what a name is, a function's arguments, and indentation. The answers come
// from the language server that VS Code uses for Python files; the page only asks and draws.
import { acceptCompletion, autocompletion, closeCompletion, Completion, CompletionContext, CompletionResult, completionStatus, moveCompletionSelection, startCompletion } from '@codemirror/autocomplete';
import { indentService } from '@codemirror/language';
import { EditorState, StateEffect, StateField } from '@codemirror/state';
import { EditorView, hoverTooltip, showTooltip, Tooltip } from '@codemirror/view';
import * as org from '../../core/src';
import { app, esc, say } from './app';
import { parsed } from './notes';
import { inInsert, reveal, toHost } from './keys';

interface Place { line: number; ch: number }
interface Item { label: string; kind: string; detail?: string; insert: string; from: Place; to: Place; sort: string }

// ---- Asking VS Code ----
const asked = new Map<number, (answer: any) => void>(); let count = 0;
/** Ask about a place, once VS Code has the text as it is here. No answer in time is no answer. */
function ask<T>(op: string, pos: number, more = {}): Promise<T | undefined> {
  return new Promise(done => {
    const id = ++count, end = (a?: T) => { clearTimeout(t); asked.delete(id); done(a); }, t = setTimeout(end, 10000);
    asked.set(id, end); toHost((line, ch) => app.post({ type: 'python', id, op, line, ch, ...more }), pos);
  });
}
export const answer = (id: number, a: unknown) => asked.get(id)?.(a);

const lineOf = (s: EditorState, pos: number) => s.doc.lineAt(pos).number - 1;
const inCode = (s: EditorState, pos: number) => !app.capture && !!org.pythonAt(s.field(parsed), lineOf(s, pos));
/** On a Python block, its first and last lines too. */
export function onPython(d: org.Doc, line: number) { const b = org.srcBlockAt(d, line); return !!b && line >= b.first && line <= b.end && org.isPython(b); }
/** The first line of code in the next Python block. */
export function nextPython(d: org.Doc, line: number) { const b = org.pythonBlocks(d, line + 1)[0]; return b && Math.min(b.start + 1, b.end); }

// ---- Suggestions ----
const TYPE: Record<string, string> = { method: 'method', function: 'function', constructor: 'class', field: 'property', variable: 'variable', class: 'class', interface: 'interface', module: 'namespace', property: 'property', enum: 'enum', keyword: 'keyword', constant: 'constant', enummember: 'constant', typeparameter: 'type' };
async function suggest(c: CompletionContext): Promise<CompletionResult | null> {
  if (!inInsert() || !inCode(c.state, c.pos)) return null;
  const before = c.state.sliceDoc(Math.max(0, c.pos - 1), c.pos), word = c.matchBefore(/[\p{L}_][\p{L}\p{N}_]*/u);
  if (!c.explicit && !word && !/[.["']/.test(before)) return null;
  const r = await ask<{ items: Item[]; incomplete: boolean }>('complete', c.pos, before === '.' ? { trigger: '.' } : {});
  if (c.aborted || !r?.items.length) return null;
  const l = c.state.doc.lineAt(c.pos), first = r.items[0].from.ch, from = l.from + first;
  const items = r.items.filter(i => i.from.ch === first).sort((a, b) => (a.sort < b.sort ? -1 : a.sort > b.sort ? 1 : 0));
  return {
    from, validFor: r.incomplete ? undefined : /^["']?[\p{L}\p{N}_]*$/u,
    options: items.map((i, n): Completion => ({ label: i.label, type: TYPE[i.kind] ?? 'text', detail: i.detail, apply: i.insert, sortText: String(n).padStart(6, '0'), boost: i.label.startsWith('__') ? -2 : i.label.startsWith('_') ? -1 : 0,
      info: async () => { const s = app.view.state, line = lineOf(s, from), t = await ask<string>('describe', from, { from: { line, ch: first }, to: { line, ch: s.selection.main.head - l.from }, label: i.label }); return t ? card(t) : null; } })),
  };
}
export const suggesting = () => completionStatus(app.view.state) === 'active';
/** Keys while typing that go to the list. True when dealt with. */
export function suggestKey(k: string): boolean {
  const v = app.view;
  if (k === 'ctrl+space') { if (inCode(v.state, v.state.selection.main.head)) startCompletion(v); return true; }
  if (!suggesting()) return false;
  switch (k) {
    case 'down': case 'ctrl+n': case 'ctrl+j': return moveCompletionSelection(true)(v);
    case 'up': case 'ctrl+p': case 'ctrl+k': return moveCompletionSelection(false)(v);
    case 'pagedown': return moveCompletionSelection(true, 'page')(v);
    case 'pageup': return moveCompletionSelection(false, 'page')(v);
    case 'tab': return acceptCompletion(v);
    case 'enter': if (app.settings.acceptOnEnter !== false && acceptCompletion(v)) return true; closeCompletion(v); return false;
    case 'ctrl+e': return closeCompletion(v);
    case 'escape': closeCompletion(v); return false; // and Vim leaves insert mode, as VSCodeVim does
  }
  return false;
}

// ---- What a name is, and a function's arguments ----
/** The little Markdown that language servers write: code between fences, `code`, **bold**, rules and paragraphs. Everything else is text. */
function card(text: string): HTMLElement {
  const e = document.createElement('div'); e.className = 'o-card';
  const inline = (s: string) => esc(s.replace(/&nbsp;/g, ' ').replace(/\\([\\`*_{}[\]()#+\-.!<>|~])/g, '$1')).replace(/`([^`]+)`/g, '<code>$1</code>').replace(/\*\*([^*]+)\*\*/g, '<b>$1</b>');
  e.innerHTML = text.split(/(```[\s\S]*?(?:```|$))/).map(p => {
    const code = /^```\w*\n?([\s\S]*?)\n?(?:```|$)$/.exec(p);
    return code ? `<pre>${esc(code[1])}</pre>` : p.split(/\n[ \t]*\n/).filter(x => x.trim()).map(x => (/^\s*-{3,}\s*$/.test(x) ? '<hr>' : `<p>${inline(x.trim()).replace(/ {2,}\n|\n/g, '<br>')}</p>`)).join('');
  }).join('');
  return e;
}
const show = StateEffect.define<{ kind: 'help' | 'hover'; tip: Tooltip } | null>();
/** One tooltip at the cursor: the arguments of the call being typed, or what K was pressed on. */
const tip = StateField.define<{ kind: 'help' | 'hover'; tip: Tooltip } | null>({
  create: () => null,
  update(v, tr) {
    for (const e of tr.effects) if (e.is(show)) return e.value;
    if (!v || (!tr.docChanged && !tr.selection)) return v;
    return v.kind === 'hover' ? null : { ...v, tip: { ...v.tip, pos: tr.changes.mapPos(v.tip.pos) } };
  },
  provide: f => showTooltip.from(f, v => v?.tip ?? null),
});
const shown = () => app.view.state.field(tip, false);
export function closeTips() { if (shown()) app.view.dispatch({ effects: show.of(null) }); }
const tooltip = (pos: number, dom: () => HTMLElement): Tooltip => ({ pos, above: true, create: () => ({ dom: dom() }) });

let asking = 0, soon: ReturnType<typeof setTimeout> | undefined;
/** Ask for the arguments again; the answer also says that the cursor has left the call. */
async function help() {
  const n = ++asking, pos = app.view.state.selection.main.head;
  const r = inInsert() && inCode(app.view.state, pos) ? await ask<{ label: string; active?: [number, number]; doc: string }>('signature', pos) : undefined;
  if (n !== asking || !inInsert() || shown()?.kind === 'hover') return;
  if (!r) return closeTips();
  const [a, z] = r.active ?? [0, 0], html = `<pre>${esc(r.label.slice(0, a))}<b>${esc(r.label.slice(a, z))}</b>${esc(r.label.slice(z))}</pre>`;
  app.view.dispatch({ effects: show.of({ kind: 'help', tip: tooltip(app.view.state.selection.main.head, () => { const e = r.doc ? card(r.doc) : document.createElement('div'); e.className = 'o-card'; e.insertAdjacentHTML('afterbegin', html); return e; }) }) });
}
const watch = EditorView.updateListener.of(u => {
  if (!u.docChanged && !u.selectionSet) return;
  let opened = false; if (u.docChanged) u.changes.iterChanges((_a, _b, _c, _d, text) => { if (/[(,]/.test(text.toString())) opened = true; });
  if (!(opened && app.settings.parameterHints !== false && u.transactions.some(t => t.isUserEvent('input'))) && shown()?.kind !== 'help') return;
  clearTimeout(soon); soon = setTimeout(() => void help(), 60);
});

type Hover = { text: string; from?: Place; to?: Place };
/** K and gh: what the name under the cursor is. */
export function hoverHere() {
  const pos = app.view.state.selection.main.head, was = app.view.state;
  if (!inCode(was, pos)) return say('No Python here');
  void ask<Hover>('hover', pos).then(r => {
    if (app.view.state.doc !== was.doc || app.view.state.selection.main.head !== pos) return;
    if (r) app.view.dispatch({ effects: show.of({ kind: 'hover', tip: tooltip(pos, () => card(r.text)) }) }); else say('Nothing is known about this');
  });
}
/** gd */
export function definition() {
  const pos = app.view.state.selection.main.head; if (!inCode(app.view.state, pos)) return say('No Python here');
  void ask<Partial<Place>>('definition', pos).then(r => { if (!r) say('No definition found'); else if (r.line !== undefined) reveal(r.line, r.ch); });
}
const underMouse = hoverTooltip(async (v, pos) => {
  if (!inCode(v.state, pos)) return null;
  const was = v.state.doc, r = await ask<Hover>('hover', pos); if (!r || v.state.doc !== was) return null;
  const at = (p?: Place) => p && v.state.doc.line(p.line + 1).from + p.ch;
  return { pos: at(r.from) ?? pos, end: at(r.to), above: true, create: () => ({ dom: card(r.text) }) };
}, { hoverTime: 450 });

// ---- Indentation ----
/** A new line in Python code: one step in after a colon, one step out after a line that ends its block. Lines that are there already stay as they are. */
const indentation = indentService.of((c, pos) => {
  const n = lineOf(c.state, pos), d = c.state.field(parsed), b = org.pythonAt(d, n);
  // Not asked about a new line, but about one that is there (==).
  if ((c as unknown as { options: { simulateBreak?: number } }).options.simulateBreak === undefined || !b) return undefined;
  const text = c.lineAt(pos, -1).text, now = org.indentOf(text).length, code = text.replace(/#.*$/, '').trimEnd();
  if (/[:([{]$/.test(code)) return now + 4;
  if (/^\s*(return|pass|break|continue|raise)\b/.test(code)) return Math.max(d.lines[n].length - b.code.split('\n')[n - b.start - 1].length, now - 4); // not out of the block's own indentation
  return now;
});

/** The first time the cursor is in Python code, the language server is asked something, so that it has started by the time it is needed. */
let warm = false;
const wake = EditorView.updateListener.of(u => { if (!warm && u.selectionSet && inCode(u.state, u.state.selection.main.head)) { warm = true; void ask('hover', u.state.selection.main.head); } });

export const pythonTools = [
  autocompletion({ override: [suggest], defaultKeymap: false, activateOnTypingDelay: 40, interactionDelay: 0, maxRenderedOptions: 100, icons: true, closeOnBlur: true }),
  tip, watch, underMouse, indentation, wake,
];
