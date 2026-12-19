import * as vscode from 'vscode';
import { Doc, Fold, folds, Heading } from '../../core/src';
import { Files, isOrg } from './files';
import { Settings } from './settings';

const run = (command: string, args?: unknown) => vscode.commands.executeCommand(command, args);
const pause = (ms: number) => new Promise(r => setTimeout(r, ms));
const fold = (lines: number[]) => (lines.length ? run('editor.fold', { selectionLines: lines, levels: 1, direction: 'down' }) : undefined);
const unfold = (lines: number[], levels = 1) => (lines.length ? run('editor.unfold', { selectionLines: lines, levels, direction: 'down' }) : undefined);

export class Folding implements vscode.FoldingRangeProvider, vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChangeFoldingRanges = this.changed.event;
  private readonly seen = new Set<string>();
  private readonly globalState = new WeakMap<vscode.TextDocument, 'overview' | 'content' | 'showall'>();
  private readonly subs: vscode.Disposable[];

  constructor(private readonly files: Files, private readonly settings: Settings) {
    this.subs = [vscode.languages.registerFoldingRangeProvider({ language: 'org' }, this),
      vscode.window.onDidChangeActiveTextEditor(e => void this.startup(e)),
      vscode.workspace.onDidCloseTextDocument(d => this.seen.delete(d.uri.toString())),
      settings.onDidChange(() => this.changed.fire())];
    void this.startup(vscode.window.activeTextEditor);
  }
  dispose() { this.subs.forEach(s => s.dispose()); this.changed.dispose(); }

  provideFoldingRanges(d: vscode.TextDocument): vscode.FoldingRange[] {
    return folds(this.files.parse(d)).map(f => new vscode.FoldingRange(f.start, f.end));
  }

  /** Fold a file when it is first opened, as org-startup-folded does. */
  private async startup(e: vscode.TextEditor | undefined) {
    if (!e || !isOrg(e.document) || this.seen.has(e.document.uri.toString())) return;
    this.seen.add(e.document.uri.toString());
    const s = this.files.parse(e.document).settings.startup;
    const own = s.has('showall') || s.has('showeverything') || s.has('nofold') ? 'showall' : s.has('content') ? 'content' : s.has('overview') || s.has('fold') ? 'overview' : undefined;
    const want = own ?? this.settings.config.startupFolded;
    const at = e.selection.active.line;
    const first = folds(this.files.parse(e.document)).find(f => f.kind === 'heading' && f.start !== at);
    // VS Code asks for folding ranges in its own time, later still just after start-up, so check that it worked.
    for (const wait of [30, 100, 250, 600, 1200]) {
      await pause(wait);
      if (vscode.window.activeTextEditor !== e) { this.seen.delete(e.document.uri.toString()); return; }
      if (e.selection.active.line !== at) return; // already in use; don't fold under the cursor
      await this.show(e, want);
      await pause(60);
      if (want === 'showall' || !first || this.folded(e, first.start) !== false) break;
    }
    if (at > 0) await run('editor.unfold', { selectionLines: [at], direction: 'up', levels: 20 });
  }

  private async show(e: vscode.TextEditor, what: 'overview' | 'content' | 'showall') {
    const doc = this.files.parse(e.document);
    this.globalState.set(e.document, what);
    if (what === 'overview') { await run('editor.foldAll'); return; }
    await run('editor.unfoldAll');
    const all = folds(doc);
    const leaf = new Set(doc.headings.filter(h => !h.children.length).map(h => h.line));
    await fold(all.filter(f => f.kind === 'drawer' || (what === 'content' && f.kind === 'heading' && leaf.has(f.start))).map(f => f.start));
  }

  /** S-Tab: overview, contents, everything. */
  async global(e: vscode.TextEditor) {
    const now = this.globalState.get(e.document) ?? 'showall';
    const next = now === 'overview' ? 'content' : now === 'content' ? 'showall' : 'overview';
    await this.show(e, next);
    vscode.window.setStatusBarMessage({ overview: 'Overview', content: 'Contents', showall: 'Show all' }[next], 1500);
  }

  /** Is the line after this one hidden? Undefined when the line is at the bottom of the window. */
  private folded(e: vscode.TextEditor, line: number): boolean | undefined {
    const v = e.visibleRanges;
    const i = v.findIndex(r => r.start.line <= line && line <= r.end.line);
    if (i < 0) return undefined;
    if (line < v[i].end.line) return false;
    return i < v.length - 1 ? true : undefined;
  }

  /** Last line hidden under this one, or undefined when nothing is. */
  async hiddenTo(e: vscode.TextEditor, line: number): Promise<number | undefined> {
    const here = folds(this.files.parse(e.document)).find(f => f.start === line);
    return here && (await this.closed(e, line, here.end)) ? here.end : undefined;
  }
  private async closed(e: vscode.TextEditor, line: number, end: number): Promise<boolean> {
    const now = this.folded(e, line);
    if (now !== undefined) return now;
    // At the edge of the window: scroll a little so the next line can be seen, if it is there to be seen.
    e.revealRange(new vscode.Range(line, 0, line, 0), vscode.TextEditorRevealType.InCenter);
    await pause(80);
    return this.folded(e, line) ?? end + 1 >= e.document.lineCount - 1;
  }

  /** May this line have something hidden under it? Quick, for the keys; hiddenTo() gives the real answer. */
  maybeClosed(e: vscode.TextEditor, line: number): boolean { return this.folded(e, line) !== false; }

  /** Ctrl+D and Ctrl+U by lines on screen, so a folded heading counts as one line and stays folded. */
  async halfPage(e: vscode.TextEditor, to: 'up' | 'down', select: boolean) {
    const rows = e.visibleRanges.reduce((n, r) => n + r.end.line - r.start.line + 1, 0);
    const value = Math.max(1, Math.floor(rows / 2));
    await run('editorScroll', { to, by: 'wrappedLine', value, revealCursor: false });
    await run('cursorMove', { to, by: 'wrappedLine', value, select });
  }

  async cycle(e: vscode.TextEditor) {
    const doc = this.files.parse(e.document);
    const line = e.selection.active.line;
    const all = folds(doc);
    const here = all.find(f => f.start === line);
    if (!here) return;
    const closed = await this.closed(e, line, here.end);
    if (here.kind !== 'heading') { await (closed ? unfold([line]) : fold([line])); return; }
    const h = doc.headings.find(x => x.line === line)!;
    if (closed) { await this.children(all, h); return; }
    if (this.settings.config.tab === 'cycle' && h.children.some(c => all.some(f => f.start === c.line && f.kind === 'heading') && this.folded(e, c.line))) {
      await unfold([line], 20);
      await fold(all.filter(f => f.kind === 'drawer' && f.start > line && f.end <= here.end).map(f => f.start));
      return;
    }
    await fold([line]);
  }

  /** Show a heading's text and its direct children, each of them folded. */
  private async children(all: Fold[], h: Heading) {
    const direct = new Set(h.children.map(c => c.line));
    await fold(all.filter(f => (f.kind === 'heading' ? direct.has(f.start) : f.kind === 'drawer' && f.start > h.line && f.start < h.end)).map(f => f.start));
    await unfold([h.line]);
  }
}
export type { Doc };
