import * as vscode from 'vscode';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { Doc, Edit, OrgError, Pos } from '../../core/src';
import { expand, Settings } from './settings';

export const isOrg = (d: vscode.TextDocument | undefined): d is vscode.TextDocument => d?.languageId === 'org';
export interface OrgFile { path: string; doc: Doc; open?: vscode.TextDocument }

/** Parsed org files, from the editor when they are open and from disk when they aren't. */
export class Files {
  private readonly open = new WeakMap<vscode.TextDocument, { version: number; config: unknown; doc: Doc }>();
  private readonly disk = new Map<string, { stamp: string; config: unknown; doc: Doc }>();

  constructor(private readonly settings: Settings) {}

  parse(d: vscode.TextDocument): Doc {
    const was = this.open.get(d);
    if (was && was.version === d.version && was.config === this.settings.config) return was.doc;
    const doc = new Doc(d.getText().split(/\r?\n/), this.settings.config);
    this.open.set(d, { version: d.version, config: this.settings.config, doc });
    return doc;
  }

  async read(file: string): Promise<OrgFile | undefined> {
    const open = vscode.workspace.textDocuments.find(d => !d.isClosed && d.uri.scheme === 'file' && d.uri.fsPath === file);
    if (open) return { path: file, doc: this.parse(open), open };
    let s;
    try { s = await fs.stat(file); } catch { return undefined; }
    {
      const stamp = `${s.mtimeMs}:${s.size}`;
      const was = this.disk.get(file);
      if (was && was.stamp === stamp && was.config === this.settings.config) return { path: file, doc: was.doc };
      const doc = new Doc((await fs.readFile(file, 'utf8')).split(/\r?\n/), this.settings.config);
      this.disk.set(file, { stamp, config: this.settings.config, doc });
      return { path: file, doc };
    }
  }

  /** Paths of the agenda files. Folders stand for the .org files directly inside them. */
  async agendaPaths(): Promise<string[]> {
    const out: string[] = [];
    for (const entry of this.settings.config.agendaFiles) {
      const p = expand(entry);
      try {
        if ((await fs.stat(p)).isDirectory()) {
          for (const f of (await fs.readdir(p)).sort()) if (/^[^.#].*\.org$/.test(f)) out.push(path.join(p, f));
        } else out.push(p);
      } catch { /* a file that isn't on this machine */ }
    }
    return [...new Set(out)];
  }
  async agenda(): Promise<OrgFile[]> {
    return (await Promise.all((await this.agendaPaths()).map(p => this.read(p)))).filter(f => f !== undefined);
  }
}

/** Set when a key was pressed in Vim's insert mode: the command must leave Vim there. */
export const vimState = { inserting: false };

const range = (e: Edit) => new vscode.Range(e.start.line, e.start.ch, e.end.line, e.end.ch);

/** Apply edits as one undo step, and optionally move the cursor. The document must not have changed since they were worked out. */
/** `vimKey` null: press nothing, for changes that arrive later, such as the output of a block, while the user may be typing. */
export async function apply(d: vscode.TextDocument, version: number, edits: Edit[], to?: Pos, vimKey: string | null = '<Esc>'): Promise<void> {
  if (!edits.length) return;
  if (d.version !== version) throw new OrgError('The file changed while the command was running. Try again');
  const editor = vscode.window.visibleTextEditors.find(e => e.document === d);
  let ok: boolean;
  if (editor) {
    ok = await editor.edit(b => { for (const e of edits) b.replace(range(e), e.text); });
  } else {
    const w = new vscode.WorkspaceEdit();
    for (const e of edits) w.replace(d.uri, range(e), e.text);
    ok = await vscode.workspace.applyEdit(w);
  }
  if (!ok) throw new OrgError("VS Code didn't accept the change");
  if (editor && to) {
    const at = new vscode.Position(to.line, to.ch);
    if (!editor.selection.active.isEqual(at) || !editor.selection.isEmpty) {
      // Vim learns of a moved cursor from this event, so wait for it before pressing Vim keys.
      const moved = new Promise<void>(done => {
        const sub = vscode.window.onDidChangeTextEditorSelection(e => { if (e.textEditor === editor) { sub.dispose(); setTimeout(done, 0); } });
        setTimeout(() => { sub.dispose(); done(); }, 250);
      });
      editor.selection = new vscode.Selection(at, at);
      editor.revealRange(editor.selection);
      await moved;
    }
  }
  // VSCodeVim bundles changes it didn't make into one undo step until its next key, so u would
  // undo several org commands together. Esc in normal mode does nothing but close the step.
  if (vimKey !== null && !vimState.inserting && editor === vscode.window.activeTextEditor && (await hasVim())) await vscode.commands.executeCommand('vim.remap', { after: [vimKey] });
}

let vim: boolean | undefined;
export async function hasVim(): Promise<boolean> {
  if (!vim) vim = (await vscode.commands.getCommands(true)).includes('vim.remap');
  return vim;
}
