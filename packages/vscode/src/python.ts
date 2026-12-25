import * as vscode from 'vscode';
import * as path from 'node:path';
import { randomUUID } from 'node:crypto';
import * as core from '../../core/src';
import { say } from './clock';
import { Files } from './files';
import { expand } from './settings';

const JUPYTER = 'ms-toolsai.jupyter';
/**
 * The scheme of the hidden Python copies. Python's language server only answers for schemes on a list of its own, and this
 * is the one for text that is only in memory: no file on disk, no tab, and nothing in the Problems panel. The other schemes on
 * the list are for real files and notebooks. Nothing breaks if it is ever taken off; the answers just stop.
 */
const MEMORY = 'vscode-chat-code-block';
/** The document that Jupyter takes an Interactive Window to belong to. Always empty; only its name and folder matter. */
const OWNER = 'org-python';

export interface Place { line: number; ch: number }
export interface Item { label: string; kind: string; detail?: string; insert: string; from: Place; to: Place; sort: string }
export interface Signature { label: string; active?: [number, number]; doc: string }
type Mirror = { doc: vscode.TextDocument; cut: number[] };

/** Python source blocks: run in Jupyter's Interactive Window, tangled into a script, and answered for by Python's language server. */
export class Python implements vscode.Disposable {
  private readonly texts = new Map<string, string>();
  private readonly changed = new vscode.EventEmitter<vscode.Uri>();
  private readonly windows = new Map<string, vscode.NotebookDocument>();
  private queue: Promise<unknown> = Promise.resolve();
  private readonly subs: vscode.Disposable[];

  constructor(private readonly files: Files) {
    this.subs = [
      this.changed,
      vscode.workspace.registerTextDocumentContentProvider(MEMORY, { onDidChange: this.changed.event, provideTextDocumentContent: u => this.texts.get(u.toString()) }),
      vscode.workspace.registerTextDocumentContentProvider(OWNER, { provideTextDocumentContent: () => '' }),
      vscode.workspace.onDidCloseTextDocument(d => { if (d.uri.scheme === MEMORY) this.texts.delete(d.uri.toString()); }),
      vscode.languages.registerCompletionItemProvider({ language: 'org', scheme: 'file' }, { provideCompletionItems: (d, p, _t, c) => this.items(d, p, c.triggerCharacter), resolveCompletionItem: i => this.explain(i) }, '.', '[', '"', "'"),
      vscode.languages.registerHoverProvider({ language: 'org', scheme: 'file' }, { provideHover: async (d, p) => (await this.hovers(d, at(p)))?.[0] }),
      vscode.languages.registerDefinitionProvider({ language: 'org', scheme: 'file' }, { provideDefinition: (d, p) => this.definitions(d, at(p)) }),
      vscode.languages.registerSignatureHelpProvider({ language: 'org', scheme: 'file' }, { provideSignatureHelp: (d, p, _t, c) => this.help(d, at(p), c.triggerCharacter) }, '(', ','),
    ];
  }
  dispose() { this.subs.forEach(s => s.dispose()); }

  // ---- Running ----------------------------------------------------------------
  static get jupyter() { return !!vscode.extensions.getExtension(JUPYTER); }

  /** Send blocks to the file's Interactive Window, in order. What comes back is shown there, not in the notes. */
  run(d: vscode.TextDocument, blocks: core.SrcBlock[]): Promise<void> {
    if (!Python.jupyter) throw new core.OrgError('Install the Jupyter extension (ms-toolsai.jupyter) to run blocks in a kernel');
    if (!vscode.workspace.isTrusted) throw new core.OrgError('Code blocks only run in a trusted workspace');
    // One send at a time: the first has to start the window that the next will use. A send ends when its cells are in the window, not when they have run.
    const sent = this.queue.then(() => this.send(d, blocks));
    this.queue = sent.catch(() => {});
    return sent;
  }
  private async send(d: vscode.TextDocument, blocks: core.SrcBlock[]) {
    const n = await this.window(d), start = n.cellCount, w = new vscode.WorkspaceEdit();
    w.set(n.uri, [vscode.NotebookEdit.insertCells(start, blocks.map(b => {
      const c = new vscode.NotebookCellData(vscode.NotebookCellKind.Code, b.code.replace(/^\n+|\s+$/g, ''), 'python'), marker = `# %%${b.name ? ` ${b.name}` : ''}`, skipped = /^\n*/.exec(b.code)![0].length;
      // As Jupyter marks its own cells, so that its "Go to Code" leads to the notes (as text: it can't open a page). The block's #+begin_src line stands where a script has its # %%.
      c.metadata = { interactiveWindowCellMarker: marker, interactive: { uristring: d.uri.toString(), lineIndex: b.start + skipped, originalSource: `${marker}\n${c.value}` }, id: randomUUID() };
      return c;
    }))]);
    if (!(await vscode.workspace.applyEdit(w))) throw new core.OrgError("The Interactive Window didn't take the code");
    void vscode.commands.executeCommand('notebook.cell.execute', { ranges: [{ start, end: start + blocks.length }], document: n.uri }).then(undefined, e => say(`$(info) ${(e as Error).message}`));
  }
  /** The file's Interactive Window, started by Jupyter if need be: it picks the kernel and the folder, and follows its own settings, as for a Python file. */
  private async window(d: vscode.TextDocument): Promise<vscode.NotebookDocument> {
    const key = d.uri.toString(), all = () => vscode.workspace.notebookDocuments.filter(n => n.notebookType === 'interactive' && !n.isClosed), was = this.windows.get(key);
    if (was && all().includes(was)) {
      // Behind another tab: bring it forward. VS Code counts it among the visible notebooks even then, so its tab is what tells. This command numbers the groups from 0.
      for (const g of vscode.window.tabGroups.all) for (const t of g.tabs) {
        if ((t.input as { uri?: vscode.Uri } | undefined)?.uri?.toString() === was.uri.toString() && !t.isActive) await vscode.commands.executeCommand('interactive.open', { preserveFocus: true, viewColumn: g.viewColumn - 1 }, was.uri);
      }
      return was;
    }
    await vscode.extensions.getExtension(JUPYTER)!.activate();
    const before = new Set(all()), owner = vscode.Uri.from({ scheme: OWNER, path: `${d.uri.path}.py` });
    await vscode.workspace.openTextDocument(owner);
    await vscode.commands.executeCommand('jupyter.runFileInteractive', owner); // the owner is empty, so this only opens the window
    const now = all(), mine = (n: vscode.NotebookDocument) => n.getCells().some(c => c.metadata.interactive?.uristring === key);
    const n = now.find(x => !before.has(x)) ?? now.find(mine) ?? now[now.length - 1]; // the last: Jupyter keeps one window for every file, if its settings say so
    if (!n) throw new core.OrgError("Jupyter didn't open an Interactive Window");
    this.windows.set(key, n); return n;
  }

  // ---- Tangling ---------------------------------------------------------------
  async tangle(d: vscode.TextDocument): Promise<void> {
    if (d.uri.scheme !== 'file') throw new core.OrgError('Save the notes to a file first');
    const here = path.dirname(d.uri.fsPath), stem = d.uri.fsPath.replace(/\.org(_archive)?$/i, ''), out = core.tangle(this.files.parse(d), path.basename(d.uri.fsPath));
    if (!out.length) throw new core.OrgError('No Python blocks to tangle');
    const done: string[] = [], fs = vscode.workspace.fs;
    for (const f of out) {
      const file = f.target ? path.resolve(here, expand(f.target)) : `${stem}.py`, uri = vscode.Uri.file(file), name = path.relative(here, file);
      if (file === d.uri.fsPath) throw new core.OrgError('A block would be tangled over the notes themselves');
      const was = await fs.readFile(uri).then(b => Buffer.from(b).toString('utf8'), () => undefined);
      if (was !== undefined && was.trim() && was !== f.text && !core.TANGLED.test(was)) {
        const yes = await vscode.window.showWarningMessage(`${name} wasn't written by tangling. Replace it?`, { modal: true, detail: file }, 'Replace');
        if (yes !== 'Replace') continue;
      }
      if (was !== f.text) { await fs.createDirectory(vscode.Uri.file(path.dirname(file))); await fs.writeFile(uri, Buffer.from(f.text)); }
      done.push(`${f.blocks} ${f.blocks === 1 ? 'block' : 'blocks'} to ${name}`);
    }
    say(done.length ? `Tangled ${done.join(', ')}` : 'Nothing tangled');
  }

  // ---- The language server, by way of a Python copy with the same lines -------------
  /** The copy, brought up to date, or undefined when the place isn't in Python code. */
  private async mirror(d: vscode.TextDocument, line: number): Promise<Mirror | undefined> {
    const doc = this.files.parse(d);
    if (!core.pythonAt(doc, line)) return undefined;
    const s = core.shadow(doc);
    return { doc: await this.put(vscode.Uri.from({ scheme: MEMORY, path: `${d.uri.path}.py` }), s.text), cut: s.cut };
  }
  private async put(uri: vscode.Uri, text: string): Promise<vscode.TextDocument> {
    const key = uri.toString(), fresh = this.texts.get(key) !== text;
    this.texts.set(key, text);
    let doc = await vscode.workspace.openTextDocument(uri);
    if (doc.languageId !== 'python') doc = await vscode.languages.setTextDocumentLanguage(doc, 'python');
    const same = () => doc.getText().replace(/\r\n/g, '\n') === text;
    if (fresh && !same()) {
      // VS Code asks for the text again when told that it changed, and passes it on to the language server.
      await new Promise<void>(done => {
        const end = () => { clearTimeout(t); sub.dispose(); done(); }, t = setTimeout(end, 1000), sub = vscode.workspace.onDidChangeTextDocument(e => { if (e.document === doc && same()) end(); });
        this.changed.fire(uri);
      });
    }
    return doc;
  }
  private ask<T>(command: string, m: Mirror, p: Place, ...more: unknown[]): Thenable<T | undefined> {
    return vscode.commands.executeCommand<T>(command, m.doc.uri, new vscode.Position(p.line, Math.max(0, p.ch - m.cut[p.line])), ...more);
  }

  private async list(d: vscode.TextDocument, p: Place, trigger?: string): Promise<{ list: vscode.CompletionList; m: Mirror } | undefined> {
    const m = await this.mirror(d, p.line);
    // Only a dot is worth passing on as a trigger. Python's server gives keys and paths inside quotes without one.
    const list = m && await this.ask<vscode.CompletionList>('vscode.executeCompletionItemProvider', m, p, trigger === '.' ? trigger : undefined);
    if (!m || !list) return undefined;
    // Words from open files are no answer, and an import that would have to be added above can't be here.
    list.items = list.items.filter(i => i.kind !== vscode.CompletionItemKind.Text && !/^Auto-import/i.test(i.detail ?? '') && !i.additionalTextEdits?.length);
    return { list, m };
  }
  async complete(d: vscode.TextDocument, p: Place, trigger?: string): Promise<{ items: Item[]; incomplete: boolean } | undefined> {
    const r = await this.list(d, p, trigger); if (!r) return undefined;
    const cut = r.m.cut[p.line];
    return { incomplete: !!r.list.isIncomplete, items: r.list.items.map(i => {
      const { label, range } = parts(i, p, cut);
      return { label, kind: vscode.CompletionItemKind[i.kind ?? 0]?.toLowerCase() ?? 'text', detail: typeof i.label === 'string' ? undefined : i.label.description, insert: plain(i.insertText ?? label), from: at(range.start), to: at(range.end), sort: i.sortText ?? label };
    }) };
  }
  private readonly of = new WeakMap<vscode.CompletionItem, { d: vscode.TextDocument; p: Place }>();
  private async items(d: vscode.TextDocument, at_: vscode.Position, trigger?: string): Promise<vscode.CompletionList | undefined> {
    const p = at(at_), r = await this.list(d, p, trigger); if (!r) return undefined;
    const cut = r.m.cut[p.line];
    return new vscode.CompletionList(r.list.items.map(i => {
      const n = new vscode.CompletionItem(i.label, i.kind), { range } = parts(i, p, cut);
      Object.assign(n, { insertText: i.insertText, sortText: i.sortText, filterText: i.filterText, detail: i.detail, preselect: i.preselect, tags: i.tags, range });
      this.of.set(n, { d, p }); return n;
    }), r.list.isIncomplete);
  }
  private async explain(i: vscode.CompletionItem) {
    const w = this.of.get(i), r = i.range as vscode.Range;
    if (w) { const t = await this.describe(w.d, at(r.start), at(r.end), typeof i.label === 'string' ? i.label : i.label.label); if (t) i.documentation = new vscode.MarkdownString(t); }
    return i;
  }
  /** What a suggestion is. VS Code can't be asked about one, so it is written into a second copy and looked at there, as if the mouse were on it. */
  async describe(d: vscode.TextDocument, from: Place, to: Place, label: string): Promise<string | undefined> {
    const doc = this.files.parse(d), s = core.shadow(doc), cut = s.cut[from.line]; if (cut < 0 || !/^[\p{L}_]/u.test(label)) return undefined;
    const lines = s.text.split('\n'), l = lines[from.line];
    lines[from.line] = l.slice(0, from.ch - cut) + label + l.slice(to.ch - cut);
    const copy = await this.put(vscode.Uri.from({ scheme: MEMORY, path: `${d.uri.path}.suggestion.py` }), lines.join('\n'));
    return words(await this.ask<vscode.Hover[]>('vscode.executeHoverProvider', { doc: copy, cut: s.cut }, { line: from.line, ch: from.ch + 1 }));
  }

  private async hovers(d: vscode.TextDocument, p: Place): Promise<vscode.Hover[] | undefined> {
    const m = await this.mirror(d, p.line); if (!m) return undefined;
    return (await this.ask<vscode.Hover[]>('vscode.executeHoverProvider', m, p))?.map(h => new vscode.Hover(h.contents, h.range && shift(h.range, m.cut[h.range.start.line])));
  }
  async hover(d: vscode.TextDocument, p: Place) { const h = await this.hovers(d, p), text = words(h), r = h?.[0]?.range; return text ? { text, from: r && at(r.start), to: r && at(r.end) } : undefined; }

  private async help(d: vscode.TextDocument, p: Place, trigger?: string): Promise<vscode.SignatureHelp | undefined> {
    const m = await this.mirror(d, p.line);
    return m && this.ask<vscode.SignatureHelp>('vscode.executeSignatureHelpProvider', m, p, trigger);
  }
  async signature(d: vscode.TextDocument, p: Place): Promise<Signature | undefined> {
    const h = await this.help(d, p), s = h?.signatures[h.activeSignature ?? 0]; if (!h || !s) return undefined;
    const one = s.parameters[s.activeParameter ?? h.activeParameter ?? -1], label = one?.label, start = typeof label === 'string' ? s.label.indexOf(label) : -1;
    return { label: s.label, active: Array.isArray(label) ? label : start >= 0 ? [start, start + (label as string).length] : undefined, doc: one?.documentation ? textOf(one.documentation) : '' };
  }

  /** Where a name is defined: in these notes, or another file. */
  async definitions(d: vscode.TextDocument, p: Place): Promise<vscode.Location[] | undefined> {
    const m = await this.mirror(d, p.line); if (!m) return undefined;
    const found = await this.ask<(vscode.Location | vscode.LocationLink)[]>('vscode.executeDefinitionProvider', m, p);
    return found?.map(f => 'targetUri' in f ? new vscode.Location(f.targetUri, f.targetSelectionRange ?? f.targetRange) : f)
      .map(l => l.uri.toString() === m.doc.uri.toString() ? new vscode.Location(d.uri, shift(l.range, Math.max(0, m.cut[l.range.start.line]))) : l);
  }
}

const at = (p: vscode.Position): Place => ({ line: p.line, ch: p.character });
const shift = (r: vscode.Range, by: number) => new vscode.Range(r.start.line, r.start.character + by, r.end.line, r.end.character + by);
/** An item's name, and what it replaces up to the cursor, in the notes' own columns. */
function parts(i: vscode.CompletionItem, p: Place, cut: number) {
  const r = i.range && ('inserting' in i.range ? i.range.inserting : i.range);
  return { label: typeof i.label === 'string' ? i.label : i.label.label, range: r ? shift(r, cut) : new vscode.Range(p.line, p.ch, p.line, p.ch) };
}
/** A snippet as the text it starts out as. */
const plain = (s: string | vscode.SnippetString) => typeof s === 'string' ? s : s.value.replace(/\$\{\d+:([^}]*)\}|\$\{\d+\|([^,|]*)[^}]*\}|\$\{?\d+\}?/g, (_, a, b) => a ?? b ?? '').replace(/\\([$}\\])/g, '$1');
const textOf = (c: string | vscode.MarkdownString | { language: string; value: string }) => typeof c === 'string' ? c : 'language' in c ? `\`\`\`${c.language}\n${c.value}\n\`\`\`` : c.value;
const words = (h?: vscode.Hover[]) => h?.flatMap(x => x.contents.map(textOf)).map(t => t.replace(/<!--[\s\S]*?-->/g, '').trim()).filter(Boolean).join('\n\n---\n\n') || undefined;
