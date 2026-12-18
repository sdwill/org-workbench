import * as vscode from 'vscode';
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

/** Stars shown as bullets. Only what is on screen is decorated, after a pause in typing. */
export class Bullets implements vscode.Disposable {
  private readonly hidden = vscode.window.createTextEditorDecorationType({ opacity: '0' });
  private readonly marks = ['◉', '○', '✸', '✿'].map(contentText => vscode.window.createTextEditorDecorationType({
    color: 'transparent', before: { contentText, color: new vscode.ThemeColor('textLink.foreground'), textDecoration: 'none; position: absolute;' },
  }));
  private timer?: NodeJS.Timeout;
  private readonly subs: vscode.Disposable[];
  constructor() {
    const soon = (ms: number) => { clearTimeout(this.timer); this.timer = setTimeout(() => vscode.window.visibleTextEditors.forEach(e => this.draw(e)), ms); };
    this.subs = [
      vscode.workspace.onDidChangeTextDocument(e => { if (isOrg(e.document)) soon(80); }),
      vscode.window.onDidChangeTextEditorVisibleRanges(e => { if (isOrg(e.textEditor.document)) soon(30); }),
      vscode.window.onDidChangeVisibleTextEditors(() => soon(10)),
      vscode.workspace.onDidChangeConfiguration(e => { if (e.affectsConfiguration('org.prettyBullets')) soon(10); }),
    ];
    soon(10);
  }
  private draw(e: vscode.TextEditor) {
    if (!isOrg(e.document)) return;
    const on = vscode.workspace.getConfiguration('org').get<boolean>('prettyBullets');
    const hide: vscode.Range[] = [];
    const marks: vscode.Range[][] = this.marks.map(() => []);
    if (on) for (const r of e.visibleRanges) for (let i = Math.max(0, r.start.line - 20); i <= Math.min(e.document.lineCount - 1, r.end.line + 20); i++) {
      const m = /^(\*+)[ \t]/.exec(e.document.lineAt(i).text);
      if (!m) continue;
      const n = m[1].length;
      if (n > 1) hide.push(new vscode.Range(i, 0, i, n - 1));
      marks[(n - 1) % marks.length].push(new vscode.Range(i, n - 1, i, n));
    }
    e.setDecorations(this.hidden, hide);
    this.marks.forEach((d, i) => e.setDecorations(d, marks[i]));
  }
  dispose() { clearTimeout(this.timer); this.subs.forEach(s => s.dispose()); this.hidden.dispose(); this.marks.forEach(m => m.dispose()); }
}
