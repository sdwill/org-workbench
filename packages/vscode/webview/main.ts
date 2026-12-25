import { EditorState, Text, Transaction } from '@codemirror/state';
import { drawSelection, EditorView, keymap } from '@codemirror/view';
import { defaultKeymap, history, isolateHistory } from '@codemirror/commands';
import { search, searchKeymap } from '@codemirror/search';
import { getCM, vim, Vim } from '@replit/codemirror-vim';
import type { OrgConfig } from '../../core/src';
import { $, app, attempt, HostSettings, say, watchTheme } from './app';
import { cursorLine, folded, redraw, rendered, reread } from './notes';
import * as keys from './keys';
import { forget, receive } from './code';
import { Sync, Wire } from './sync';
import { setFile, status } from './status';
import { answer, pythonTools } from './python';
import { gitState, gutterFor, room, setBase } from './gutter';

declare function acquireVsCodeApi(): { postMessage(m: unknown): void; getState(): unknown; setState(s: unknown): void };
const host = acquireVsCodeApi();
app.post = m => host.postMessage(m);
app.focus = () => app.view.focus();
let sync: Sync;

interface Kept { line: number; folds: number[]; lines: number; session?: string }
let keeping: ReturnType<typeof setTimeout> | undefined, session = '';
/** The cursor comes back when VS Code restores the page. The folds come back only within one VS Code session (a page moved to another group); a new session folds as startupFolded says. */
const keep = () => { clearTimeout(keeping); if (app.capture) { keeping = setTimeout(tellCursor, 300); return; } keeping = setTimeout(() => { if (app.view) host.setState({ line: cursorLine(), folds: folded().map(f => f.start), lines: app.view.state.doc.lines, session } satisfies Kept); }, 400); };

const sheet = (id: string, css: string) => { const e = document.getElementById(id)!; if (e.textContent !== css) e.textContent = css; };
function look(s: HostSettings) {
  app.settings = s; sheet('s-size', `:root{${s.fontFamily ? `--text:${s.fontFamily.replace(/[;{}<]/g, '')};` : ''}--size:${s.fontSize}px;--lh:${s.lineHeight};--wide:${s.width}px}`);
  keys.bindAll();
  app.view?.dispatch({ effects: room.reconfigure(gutterFor(s)) });
}

/** Vim places the cursor between the parts of one command, as after the deletion in cw. Only moves made by the person split an undo step. */
const quiet = EditorState.transactionExtender.of(tr => tr.selection && !tr.docChanged && !tr.isUserEvent('select') ? { annotations: Transaction.addToHistory.of(false) } : null);
function open(m: { text: string; seq: number; config: OrgConfig; settings: HostSettings; line?: number; readonly: boolean; session?: string; name?: string; dirty?: boolean; capture?: { at: { line: number; ch: number; normal?: boolean } } }) {
  app.capture = !!m.capture; idle(false);
  setFile({ name: m.name ?? '', dirty: !!m.dirty, readonly: m.readonly });
  app.config = m.config; session = m.session ?? ''; look(m.settings); const text = Text.of(m.text.split(/\r\n?|\n/)); sync = new Sync(text, m.seq); keys.whenSettled(() => sync.settled);
  const joined = { newGroupDelay: 1e10, joinToEvent: () => keys.inInsert() }; // u takes back one command or one stretch of typing, as in Vim
  if (app.view) { keys.setPending([]); app.view.destroy(); }
  app.view = new EditorView({ parent: $('ed'), state: EditorState.create({ doc: text, extensions: [
    room.of(gutterFor(m.settings)), gitState, rendered, pythonTools, keys.orgKeys, keys.skipFolds, status, vim(), drawSelection(), history(joined), quiet, EditorView.lineWrapping, search(), EditorState.readOnly.of(m.readonly), EditorState.tabSize.of(2),
    keymap.of([...searchKeymap, ...defaultKeymap]),
    EditorView.contentAttributes.of({ 'aria-label': 'Org notes', spellcheck: 'false', autocorrect: 'off', autocapitalize: 'off' }),
    EditorView.updateListener.of(u => {
      for (const tr of u.transactions) { if (tr.docChanged) keys.followEdits(p => tr.changes.mapPos(p)); sync.local(tr); }
      if (u.docChanged || u.selectionSet || u.transactions.length) { keys.corner(); keep(); }
    }),
  ] }) });
  if (!ready) { ready = true; keys.userKeys(); }
  // A finished normal-mode command ends its undo step.
  const cm = getCM(app.view) as unknown as { on(e: string, f: (x: unknown) => void): void };
  const cut = () => queueMicrotask(() => { if (!keys.inInsert()) app.view.dispatch({ annotations: isolateHistory.of('full') }); });
  cm.on('vim-command-done', cut); cm.on('vim-mode-change', () => { cut(); keep(); keys.corner(); app.inserting = keys.inInsert(); queueMicrotask(() => app.view.dispatch({ effects: redraw.of(null) })); });
  app.inserting = false;
  const was = host.getState() as Kept | undefined;
  const same = was?.lines === app.view.state.doc.lines;
  if (m.capture) { capture(m.capture.at); return; }
  if (same && m.line === undefined && session && was!.session === session) { keys.restoreFolds(was!.folds); keys.reveal(was!.line); }
  else { keys.startup(); const line = m.line ?? (same ? was!.line : undefined); if (line) keys.reveal(line); }
  if (document.hasFocus()) app.view.focus();
}
let ready = false;
/** A capture's cursor goes into its draft, so that a resumed capture starts where it was left. */
function tellCursor() { if (!app.view || !app.capture) return; const head = app.view.state.selection.main.head, l = app.view.state.doc.lineAt(head); app.post({ type: 'cursor', at: { line: l.number - 1, ch: head - l.from, ...(keys.inInsert() ? {} : { normal: true }) } }); }

/** A capture starts with everything shown, the cursor where the template puts it, and Vim in insert mode, as in Emacs.
 *  A resumed draft goes back to where its cursor was, in the mode it was in. */
function capture(at: { line: number; ch: number; normal?: boolean }) {
  const doc = app.view.state.doc, l = doc.line(Math.min(at.line + 1, doc.lines)), ch = Math.min(at.ch, l.length);
  app.view.dispatch({ selection: { anchor: l.from + ch }, scrollIntoView: true });
  app.view.focus();
  const cm = getCM(app.view); if (cm && !at.normal) Vim.handleKey(cm, ch >= l.length ? 'A' : 'i', 'user');
}
/** The capture view while nothing is being captured: a line saying how to start one, and no editor. */
function idle(on: boolean) {
  const e = document.getElementById('idle'); if (e) e.hidden = !on;
  if (on && app.view) { keys.setPending([]); keys.closeAsk(); app.view.destroy(); app.view = undefined as unknown as EditorView; app.capture = false; }
}

window.addEventListener('message', ({ data: m }) => {
  if (m.type === 'style') { sheet('s-theme', m.theme); sheet('s-user', m.user); forget(); app.view?.requestMeasure(); tellTheme(); return; }
  if (m.type === 'open') return open(m);
  if (m.type === 'idle') return idle(true);
  if (!app.view) return;
  switch (m.type) {
    case 'ack': sync.ack(m.seq); keys.sendWaiting(); break;
    case 'retry': sync.retry(); break;
    case 'change': sync.receive(m.seq, m.changes as Wire[], m.undoable); keys.sendWaiting(); break;
    case 'reset': sync.reset(m.seq, m.text); say(m.why); keys.sendWaiting(); break;
    case 'settings': app.config = m.config; look(m.settings); app.view.dispatch({ effects: reread.of(null) }); break;
    case 'run': attempt(() => keys.run[m.id]?.(m.arg)); break;
    case 'reveal': keys.reveal(m.line); break;
    case 'headlines': keys.pickHeadline(m.items); break;
    case 'clipboard': keys.clipboard(m.text); break;
    case 'code': receive(m.id, m.tokens); break;
    case 'python': answer(m.id, m.answer); break;
    case 'say': say(m.text); break;
    case 'base': setBase(m.text); break;
    case 'dirty': setFile({ dirty: m.dirty }); break;
    case 'flush': keys.toHost(() => app.post({ type: 'flushed', id: m.id })); break;
  }
});
// Keys dealt with here must not reach VS Code's own shortcuts as well. Neither do plain letters, which are only text.
window.addEventListener('keydown', e => { if (e.defaultPrevented || (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey)) e.stopImmediatePropagation(); });
document.addEventListener('keydown', e => { if (e.defaultPrevented || (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey)) e.stopPropagation(); });
window.addEventListener('focus', () => { app.post({ type: 'focus' }); if (app.view && $('ask').hidden && !document.activeElement?.closest('.cm-panels')) app.view.focus(); });
(globalThis as unknown as { orgTest: unknown }).orgTest = { app, keys, line: cursorLine };
const tellTheme = watchTheme();
app.post({ type: 'ready' });
