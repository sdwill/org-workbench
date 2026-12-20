import * as path from 'node:path';
import * as vscode from 'vscode';
import { Doc, Heading, plainTitle } from '../../core/src';
import { Files, isOrg } from './files';

const name = (h: Heading) => plainTitle(h).replace(/\[\[([^\]]*)\](?:\[([^\]]*)\])?\]/g, (_m, to, text) => text ?? to) || '(no title)';

/** Headlines for VS Code's own pickers: Go to Symbol in Editor and in Workspace. The Outline view and breadcrumbs use them too. */
export class Headlines implements vscode.DocumentSymbolProvider, vscode.WorkspaceSymbolProvider, vscode.Disposable {
  private readonly subs: vscode.Disposable[];
  constructor(private readonly files: Files) {
    this.subs = [vscode.languages.registerDocumentSymbolProvider({ language: 'org' }, this, { label: 'Org' }), vscode.languages.registerWorkspaceSymbolProvider(this)];
  }
  dispose() { this.subs.forEach(s => s.dispose()); }

  provideDocumentSymbols(d: vscode.TextDocument): vscode.DocumentSymbol[] {
    const doc = this.files.parse(d), top: vscode.DocumentSymbol[] = [], open: { level: number; symbol: vscode.DocumentSymbol }[] = [];
    for (const h of doc.headings) {
      const last = Math.max(h.line, h.treeEnd - 1);
      const s = new vscode.DocumentSymbol(name(h), [h.todo?.name, h.tags.length ? `:${h.tags.join(':')}:` : ''].filter(Boolean).join(' '), vscode.SymbolKind.String,
        new vscode.Range(h.line, 0, last, doc.lines[last].length), new vscode.Range(h.line, 0, h.line, doc.lines[h.line].length));
      while (open.length && open[open.length - 1].level >= h.level) open.pop();
      (open[open.length - 1]?.symbol.children ?? top).push(s);
      open.push({ level: h.level, symbol: s });
    }
    return top;
  }

  async provideWorkspaceSymbols(query: string, cancel: vscode.CancellationToken): Promise<vscode.SymbolInformation[]> {
    // Every word must occur, its letters in order. VS Code ranks what is left.
    const words = query.toLowerCase().split(/\s+/).filter(Boolean);
    const fits = (s: string) => words.every(w => { let at = -1; for (const c of w) if ((at = s.indexOf(c, at + 1)) < 0) return false; return true; });
    const out: vscode.SymbolInformation[] = [];
    for (const uri of await this.where()) {
      if (cancel.isCancellationRequested) return [];
      let doc: Doc | undefined;
      try { doc = (await this.files.read(uri.fsPath))?.doc; } catch { continue; } // unreadable: leave it out
      const open: Heading[] = [];
      for (const h of doc?.headings ?? []) {
        while (open.length && open[open.length - 1].level >= h.level) open.pop();
        if (fits(name(h).toLowerCase())) out.push(new vscode.SymbolInformation(name(h), vscode.SymbolKind.String, [path.basename(uri.fsPath), ...open.map(name)].join(' › '), new vscode.Location(uri, new vscode.Position(h.line, 0))));
        open.push(h);
      }
    }
    return out;
  }
  /** Every headline, with the file and the headings above it. */
  async all(): Promise<{ label: string; more: string; path: string; line: number }[]> {
    const out: { label: string; more: string; path: string; line: number }[] = [];
    for (const uri of await this.where()) {
      let doc: Doc | undefined;
      try { doc = (await this.files.read(uri.fsPath))?.doc; } catch { continue; }
      for (const h of doc?.headings ?? []) { const up: string[] = []; for (let p = h.parent; p; p = p.parent) up.unshift(name(p)); out.push({ label: name(h), more: [path.basename(uri.fsPath), ...up].join(' › '), path: uri.fsPath, line: h.line }); }
    }
    return out;
  }
  /** The org files in the open folders or, with no folder open, next to the files being edited. */
  private async where(): Promise<vscode.Uri[]> {
    const open = vscode.workspace.textDocuments.filter(d => isOrg(d) && d.uri.scheme === 'file' && !d.isClosed).map(d => d.uri);
    const found = vscode.workspace.workspaceFolders?.length ? await vscode.workspace.findFiles('**/*.org')
      : (await Promise.all([...new Set(open.map(u => path.dirname(u.fsPath)))].map(dir => vscode.workspace.findFiles(new vscode.RelativePattern(vscode.Uri.file(dir), '*.org'))))).flat();
    return [...new Map([...found, ...open].map(u => [u.fsPath, u])).values()];
  }
}
