// The status line at the foot of the page, in the manner of vim-airline: the mode in its own colour on the left,
// the file next to it, and the place in the file on the right. Its colours come from the VS Code theme (see style.css).
import { EditorView, Panel, showPanel } from '@codemirror/view';
import { getCM, Vim } from '@replit/codemirror-vim';
import { $, app } from './app';

/* eslint-disable @typescript-eslint/no-explicit-any */
const file = { name: '', dirty: false, readonly: false };
let redraw = () => {};
/** What the host says about the file: its name, whether it has unsaved changes. */
export function setFile(f: Partial<typeof file>) { Object.assign(file, f); redraw(); }

/** The mode as airline names it, and the class that colours it. */
function mode(cm: any): [string, string] {
  const v = cm?.state.vim;
  if (!v) return ['NORMAL', 'normal'];
  if (v.insertMode) return cm.state.overwrite ? ['REPLACE', 'replace'] : ['INSERT', 'insert'];
  if (v.visualMode) return [v.visualLine ? 'V-LINE' : v.visualBlock ? 'V-BLOCK' : 'VISUAL', 'visual'];
  return ['NORMAL', 'normal'];
}

const span = (cls: string, parent: HTMLElement) => { const e = document.createElement('span'); e.className = cls; parent.appendChild(e); return e; };

function statusLine(view: EditorView): Panel {
  const dom = document.createElement('div'); dom.className = 'o-status'; dom.setAttribute('role', 'status');
  const m = span('o-sl-mode', dom), f = span('o-sl-file', dom), mid = span('o-sl-mid', dom), cmd = span('o-sl-cmd', mid), type = span('o-sl-type', dom), pos = span('o-sl-pos', dom);
  mid.appendChild($('keys')); // the keys pressed so far, or a tip for the piece under the cursor
  type.title = 'Org file; how far down the file the cursor is';
  m.onclick = () => { const cm = getCM(view); if (cm) Vim.handleKey(cm, '<Esc>', 'user'); view.focus(); }; // as clicking Vim's own mode does
  let hooked = false;
  const draw = () => {
    const cm = getCM(view) as any;
    if (cm && !hooked) { hooked = true; for (const e of ['vim-mode-change', 'vim-keypress', 'vim-command-done', 'dialog']) cm.on(e, () => queueMicrotask(draw)); }
    const [text, cls] = mode(cm);
    dom.dataset.mode = cls; m.textContent = text;
    f.textContent = `${file.name}${file.readonly ? ' [RO]' : ''}${file.dirty ? ' [+]' : ''}`;
    const s = view.state, head = s.selection.main.head, line = s.doc.lineAt(head), lines = s.doc.lines;
    cmd.textContent = cm?.state.vim?.insertMode || cm?.state.dialog ? '' : cm?.state.vim?.status ?? ''; // the keys of a command not yet finished, as Vim's showcmd
    type.textContent = `≡ org | ${Math.floor((line.number * 100) / lines)}%`;
    pos.textContent = `${line.number}:${head - line.from + 1}`;
  };
  redraw = () => { if (app.view === view) draw(); };
  draw();
  return { dom, update: u => { if (u.docChanged || u.selectionSet) draw(); }, destroy: () => { if (app.view === view) redraw = () => {}; document.body.appendChild($('keys')); } };
}
export const status = showPanel.of(statusLine);
