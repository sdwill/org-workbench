import * as vscode from 'vscode';
import { BULLETS } from '../bullets';
import { folds as foldsOf, layoutAt } from '../../core/src';
import { Files, isOrg } from './files';
import { Settings } from './settings';

const legend = new vscode.SemanticTokensLegend(['orgTodo', 'orgDone', 'orgDoneTitle', 'orgPriority']);

/** Colors for the TODO states from the settings file, which a fixed grammar can't know. */
export class Tokens implements vscode.DocumentSemanticTokensProvider, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeSemanticTokens = this.changed.event;
  private readonly subs: vscode.Disposable[];
  constructor(private readonly files: Files, settings: Settings) {
    this.subs = [vscode.languages.registerDocumentSemanticTokensProvider({ language: 'org' }, this, legend), settings.onDidChange(() => this.changed.fire())];
  }
  dispose() { this.subs.forEach(s => s.dispose()); this.changed.dispose(); }

  provideDocumentSemanticTokens(d: vscode.TextDocument): vscode.SemanticTokens {
    const b = new vscode.SemanticTokensBuilder(legend);
    const doc = this.files.parse(d);
    for (const h of doc.headings) {
      const l = doc.lines[h.line];
      let at = h.level;
      const token = (text: string, type: number) => { const i = l.indexOf(text, at); if (i >= 0) { b.push(h.line, i, text.length, type); at = i + text.length; } };
      if (h.todo) token(h.todo.name, h.todo.done ? 1 : 0);
      if (h.priority) token(`[#${h.priority}]`, 3);
      if (h.todo?.done && h.title) token(h.title, 2);
    }
    return b.build();
  }
}

/** slide: move a whole line. pull: draw its bullet back. tail: make room after it. blank: a line without text. */
type Shift = 'slide' | 'pull' | 'tail' | 'blank';
/** Past the end of any line. VS Code cuts it to the line as it is when the message arrives, letters typed meanwhile included. */
const END = 1e6;

/** Stars shown as bullets, and text indented to match its heading. The file itself doesn't change. Only what is on screen is decorated, after a pause in typing. */
export class Bullets implements vscode.Disposable {
  private readonly hidden = vscode.window.createTextEditorDecorationType({ opacity: '0' });
  private readonly marks = BULLETS.map(contentText => vscode.window.createTextEditorDecorationType({
    color: 'transparent', before: { contentText, color: new vscode.ThemeColor('textLink.foreground'), textDecoration: 'none; position: absolute;' },
  }));
  // letterSpacing makes VS Code measure where the characters really are, so the cursor lands on them.
  // Every row of a wrapped line is slid over as one. A bullet is pulled back by its own width (a margin acts on
  // the first row only), so the text after it and all the rows below start in the same column.
  private readonly shifts = new Map<string, vscode.TextEditorDecorationType>();
  private shift(kind: Shift, columns: number) {
    const key = `${kind}${columns}`;
    let d = this.shifts.get(key);
    if (!d) this.shifts.set(key, d = vscode.window.createTextEditorDecorationType({
      ...(kind === 'blank' ? { before: { contentText: '\u00a0'.repeat(columns) } } : {
        letterSpacing: '0px', textDecoration: 'none; ' + { slide: `position: relative; left: ${columns}ch`, pull: `margin-left: -${columns}ch`, tail: `margin-right: ${columns}ch` }[kind] }),
    }));
    return d;
  }
  /** What each editor shows now. Typing within a line changes nothing here, since VS Code stretches the decorations itself. */
  private readonly shown = new WeakMap<vscode.TextEditor, string>();
  private timer?: NodeJS.Timeout;
  private readonly subs: vscode.Disposable[];
  constructor(private readonly files: Files) {
    const soon = (ms: number) => { clearTimeout(this.timer); this.timer = setTimeout(() => vscode.window.visibleTextEditors.forEach(e => this.draw(e)), ms); };
    this.subs = [
      vscode.workspace.onDidChangeTextDocument(e => {
        if (!isOrg(e.document) || !e.contentChanges.length) return;
        // Anything but plain typing may have moved or removed decorations, so send them all again.
        const typing = e.contentChanges.every(c => c.range.isSingleLine && !c.text.includes('\n') && (c.range.isEmpty || !c.text));
        if (!typing) for (const x of vscode.window.visibleTextEditors) if (x.document === e.document) this.shown.delete(x);
        // A line that has just begun is drawn at once, or its first letters would jump.
        soon(e.contentChanges.some(c => c.text.includes('\n') || c.range.start.character < 4) ? 0 : 80);
      }),
      vscode.window.onDidChangeTextEditorVisibleRanges(e => { if (isOrg(e.textEditor.document)) soon(30); }),
      vscode.window.onDidChangeVisibleTextEditors(() => soon(10)),
      vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('org.prettyBullets') || e.affectsConfiguration('org.indent') || e.affectsConfiguration('editor.experimentalGpuAcceleration')) soon(10); }),
    ];
    soon(10);
  }
  private draw(e: vscode.TextEditor) {
    if (!isOrg(e.document)) return;
    const c = vscode.workspace.getConfiguration('org', e.document);
    // The GPU renderer would hide the stars and not draw the bullets. Off is our default for org files; respect a change, but keep the stars.
    const gpu = vscode.workspace.getConfiguration('editor', e.document).get<string>('experimentalGpuAcceleration', 'off') !== 'off';
    const on = c.get<boolean>('prettyBullets') && !gpu;
    const hide: vscode.Range[] = [];
    const marks: vscode.Range[][] = this.marks.map(() => []);
    if (on) for (const r of e.visibleRanges) for (let i = Math.max(0, r.start.line - 20); i <= Math.min(e.document.lineCount - 1, r.end.line + 20); i++) {
      const m = /^(\*+)[ \t]/.exec(e.document.lineAt(i).text);
      if (!m) continue;
      const n = m[1].length;
      if (n > 1) hide.push(new vscode.Range(i, 0, i, n - 1));
      marks[(n - 1) % marks.length].push(new vscode.Range(i, n - 1, i, n));
    }
    const shifted = new Map<vscode.TextEditorDecorationType, vscode.Range[]>(), layout: unknown[] = [];
    if (c.get<boolean>('indent') && !gpu) {
      const doc = this.files.parse(e.document), folds = new Set(foldsOf(doc).map(f => f.start));
      for (const r of e.visibleRanges) for (let i = Math.max(0, r.start.line - 20); i <= Math.min(e.document.lineCount - 1, r.end.line + 20); i++) {
        const { shift, hang, at } = layoutAt(doc, i), n = doc.lines[i].length;
        const put = (kind: Shift, columns: number, from: number, to: number) => {
          if (!columns) return;
          const d = this.shift(kind, columns);
          if (!shifted.has(d)) shifted.set(d, []);
          shifted.get(d)!.push(new vscode.Range(i, from, i, to));
        };
        layout.push(i, shift, hang, at, !n, folds.has(i));
        if (!n) { put('blank', shift, 0, 0); continue; } // so the cursor waits where the text will be
        put('slide', shift + hang, 0, END);
        put('pull', hang, at, at + 1);
        // VS Code puts its mark for folded text after the line, where sliding doesn't reach.
        if (folds.has(i)) put('tail', shift + hang, n - 1, END);
      }
    }
    const now = JSON.stringify([layout, hide, marks]);
    if (this.shown.get(e) === now) return;
    this.shown.set(e, now);
    for (const d of this.shifts.values()) e.setDecorations(d, shifted.get(d) ?? []);
    e.setDecorations(this.hidden, hide);
    this.marks.forEach((d, i) => e.setDecorations(d, marks[i]));
  }
  dispose() { clearTimeout(this.timer); this.subs.forEach(s => s.dispose()); this.hidden.dispose(); this.marks.forEach(m => m.dispose()); this.shifts.forEach(d => d.dispose()); }
}
