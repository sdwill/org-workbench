import * as vscode from 'vscode';
import * as path from 'node:path';
import { randomBytes } from 'node:crypto';
import { OrgError } from '../../core/src';
import { say } from './clock';
import { Files, isOrg } from './files';
import { watchBase } from './git';
import { expand, Settings } from './settings';
import { Change, Cursor, Scratch } from './scratch';
import { Styles } from './styles';

export const VIEW = 'org.rendered';
type Numbers = 'on' | 'relative' | 'off';
const NEXT: Record<Numbers, Numbers> = { on: 'relative', relative: 'off', off: 'on' };
/** Line numbers in the page: its own setting, or else as the text editor has them (interval counts as on). */
function lineNumbers(d?: vscode.TextDocument): Numbers {
  const own = vscode.workspace.getConfiguration('org', d).get<string>('rendered.lineNumbers'), editor = vscode.workspace.getConfiguration('editor', d).get<string>('lineNumbers');
  const v = own && own !== 'editor' ? own : editor === 'interval' ? 'on' : editor;
  return v === 'relative' || v === 'off' ? v : 'on';
}
const unix = (s: string) => s.replace(/\r\n?/g, '\n');
/** VS Code may list the same changes in another order. */
const key = (c: readonly Change[]) => JSON.stringify(c.map(x => [x.start.line, x.start.ch, x.end.line, x.end.ch, x.text]).sort((a, b) => (a[0] as number) - (b[0] as number) || (a[1] as number) - (b[1] as number)));

/** What the page can ask for. Everything else it does to the text itself. */
export interface Actions {
  clock(id: string, d: vscode.TextDocument, line: number): Promise<void>;
  table(what: 'insert' | 'update' | 'all', d: vscode.TextDocument, line: number): Promise<number | undefined>;
  headlines(): Promise<{ label: string; more: string; path: string; line: number }[]>;
  block(what: string, d: vscode.TextDocument, line: number): Promise<void>;
  /** Ask Python's language server about a place in a Python block. */
  python(op: string, d: vscode.TextDocument, m: any): Promise<unknown>;
  refile(how: 'pick' | 'file' | 'clock' | 'last', d: vscode.TextDocument, line: number): Promise<void>;
}

/** Where a page is shown: an editor tab, or the capture view in VS Code's panel. */
export interface Surface {
  readonly webview: vscode.Webview;
  /** It has the keys (an editor tab that is the active one). */
  readonly active: boolean;
  readonly visible: boolean;
  /** Show it and give it the keys. */
  reveal(): void;
  readonly onDidChangeViewState: vscode.Event<unknown>;
}
const tab = (panel: vscode.WebviewPanel): Surface => ({
  webview: panel.webview, get active() { return panel.active; }, get visible() { return panel.visible; },
  reveal: () => panel.reveal(panel.viewColumn, false), onDidChangeViewState: panel.onDidChangeViewState,
});
type Page = vscode.TextDocument | Scratch;
const real = (d: Page) => (d instanceof Scratch ? undefined : d);

/** A capture being written in the page: the status line's name for it, and where the cursor starts, in insert mode. */
export interface Capturing { name: string; at: Cursor }

/** One rendered view of a file. The document in VS Code is the real one; the page has a copy and sends its edits here. */
export class View {
  private queue: Promise<void> = Promise.resolve();
  private expected?: string;
  private readonly flushes = new Map<number, () => void>();
  private nextFlush = 0;
  private live = false;
  private refused = 0;
  private readonly subs: vscode.Disposable[];

  constructor(readonly document: Page, readonly panel: Surface, private readonly owner: Rendered, private line?: number, private readonly capture?: Capturing) {
    this.subs = [
      panel.webview.onDidReceiveMessage(m => void this.receive(m).catch(e => { if (!(e instanceof OrgError)) console.error(e); this.post({ type: 'say', text: (e as Error).message }); })),
      vscode.workspace.onDidChangeTextDocument(e => { if (e.document === document) { this.changed(e); this.tellDirty(); } }),
      vscode.workspace.onDidSaveTextDocument(d => { if (d === document) this.tellDirty(); }),
      panel.onDidChangeViewState(() => { if (panel.active) { this.owner.prefer = true; void this.owner.clipboard(this); } }),
    ];
  }
  dispose() { this.live = false; this.subs.forEach(s => s.dispose()); this.flushes.forEach(f => f()); this.git?.dispose(); }
  private git?: vscode.Disposable;
  /** Follow the file in git while the page shows its changes. */
  syncGit() {
    const want = this.live && !this.capture && this.owner.look(real(this.document)).gitGutter;
    if (want && !this.git) this.git = watchBase(this.document.uri, text => this.post({ type: 'base', text: text ?? null }));
    else if (!want && this.git) { this.git.dispose(); this.git = undefined; }
  }
  post(m: unknown) { void this.panel.webview.postMessage(m); }
  private dirty?: boolean;
  /** For the status line: [+] while the file has changes that aren't saved. */
  private tellDirty() { if (this.capture) return; const now = this.document.isDirty; if (!this.live || now === this.dirty) return; this.dirty = now; this.post({ type: 'dirty', dirty: now }); }

  private styling = 0;
  async style() { const n = ++this.styling, s = await this.owner.styles.get(); if (n !== this.styling) return; /* a newer one is on its way */ this.post({ type: 'style', theme: s.theme, user: s.user }); if (s.problem) this.post({ type: 'say', text: s.problem }); }

  private async receive(m: any) {
    if (this.document instanceof Scratch) {
      if (['clock', 'table', 'block', 'text', 'python'].includes(m.type)) throw new OrgError("That can't be done in a capture. File it first");
      // C-c C-w: Refile finds the capture by its document, and reads only its text.
      if (m.type === 'cursor') { this.document.moved(m.at); return; }
      if (m.type === 'refile') { await this.owner.actions.refile(m.how, this.document as unknown as vscode.TextDocument, m.line); return; }
    }
    const d = this.document as vscode.TextDocument;
    switch (m.type) {
      case 'theme': this.owner.styles.colours.report(m.id, m.look); return;
      case 'ready': await this.opened(); return;
      case 'edit': this.queue = this.queue.then(() => this.edit(m.seq, m.changes)); return;
      case 'flushed': this.flushes.get(m.id)?.(); return;
      case 'focus': await this.owner.clipboard(this); return;
      case 'clipboard': await vscode.env.clipboard.writeText(m.text); return;
      case 'command': await vscode.commands.executeCommand(m.command, ...(m.args === undefined ? [] : [m.args])); return;
      case 'clock': await this.owner.actions.clock(m.id, d, m.line); return;
      case 'table': {
        const n = await this.owner.actions.table(m.what, d, m.line);
        if (m.what === 'insert' && n !== undefined) this.post({ type: 'reveal', line: n });
        this.post({ type: 'say', text: m.what === 'all' ? `${n} clock ${n === 1 ? 'table' : 'tables'} updated` : m.what === 'update' ? 'Clock table updated' : 'Clock table added' }); return;
      }
      case 'code': this.post({ type: 'code', id: m.id, tokens: (await this.owner.styles.colours.code(m.language, m.text).catch(() => undefined)) ?? [] }); return;
      case 'block': await this.owner.actions.block(m.what, d, m.line); return;
      case 'python': this.post({ type: 'python', id: m.id, answer: await this.owner.actions.python(m.op, d, m).catch(e => { console.error(e); return undefined; }) }); return;
      case 'refile': await this.owner.actions.refile(m.how, d, m.line); return;
      case 'headlines': this.post({ type: 'headlines', items: await this.owner.actions.headlines() }); return;
      case 'open': await this.owner.show(m.path, m.line); return;
      case 'text': await this.owner.toText(d, m.line); return;
      case 'link': await this.link(m.to); return;
    }
  }

  /** The page has loaded (or is reused for another capture): send it the text. */
  async opened() {
    const d = this.document, c = this.capture;
    this.live = true; this.expected = undefined; this.dirty = d.isDirty; void this.style();
    this.post({ type: 'open', text: d.getText(), seq: d.version, config: this.owner.settings.config, settings: this.owner.look(real(d)), line: this.line, session: vscode.env.sessionId, name: c?.name ?? path.basename(d.uri.fsPath), dirty: !c && d.isDirty, readonly: !c && !(d instanceof Scratch) && vscode.workspace.fs.isWritableFileSystem(d.uri.scheme) === false, capture: c && { at: c.at } });
    // A page opened to show a line (from the agenda, a link, the clock) takes the keys once it can: VS Code's own
    // focus can arrive before the page has loaded, and is then lost.
    if ((this.line !== undefined || c) && this.panel.visible) this.panel.reveal();
    this.line = undefined; this.git?.dispose(); this.git = undefined; this.syncGit(); await this.owner.clipboard(this);
  }

  private async edit(seq: number, changes: Change[]) {
    const d = this.document;
    if (d instanceof Scratch) { if (this.live && seq === d.version) { d.apply(changes); this.post({ type: 'ack', seq: d.version }); } return; }
    // Made on an older version: the page has been sent what changed since, and sends its edit again to fit.
    if (!this.live || seq !== d.version) return;
    this.expected = key(changes);
    const w = new vscode.WorkspaceEdit();
    for (const c of changes) w.replace(d.uri, new vscode.Range(c.start.line, c.start.ch, c.end.line, c.end.ch), c.text);
    const ok = await vscode.workspace.applyEdit(w);
    if (this.expected === undefined) { this.refused = 0; return; } // taken, or overtaken by another change
    this.expected = undefined;
    if (ok && d.version === seq) { this.post({ type: 'ack', seq: d.version }); return; } // it changed nothing
    if (++this.refused < 5) { setTimeout(() => { if (d.version === seq) this.post({ type: 'retry' }); }, 60); return; }
    this.refused = 0; this.post({ type: 'reset', seq: d.version, text: d.getText(), why: "VS Code didn't accept the change. Is the file read-only?" });
  }
  private changed(e: vscode.TextDocumentChangeEvent) {
    if (!this.live || !e.contentChanges.length) return;
    const changes = e.contentChanges.map(c => ({ start: { line: c.range.start.line, ch: c.range.start.character }, end: { line: c.range.end.line, ch: c.range.end.character }, text: unix(c.text) }));
    const own = this.expected !== undefined && this.expected === key(changes);
    this.expected = undefined;
    this.post(own ? { type: 'ack', seq: e.document.version } : { type: 'change', seq: e.document.version, changes, undoable: e.reason === undefined });
  }
  /** Wait until everything typed here has reached the document. */
  flush(): Promise<void> {
    if (!this.live) return Promise.resolve();
    const id = ++this.nextFlush;
    return new Promise(done => {
      const end = () => { clearTimeout(t); this.flushes.delete(id); done(); }, t = setTimeout(end, 1000);
      this.flushes.set(id, end); this.post({ type: 'flush', id });
    });
  }
  private async link(to: string) {
    const file = /^(?:file:)?(.*?)(?:::(.*))?$/.exec(to)!, scheme = /^([a-z][\w+.-]+):/i.exec(to)?.[1].toLowerCase();
    if (scheme && scheme !== 'file') {
      if (!/^(https?|mailto|doi|zotero|message|obsidian|things|slack|vscode)$/.test(scheme)) throw new OrgError(`Links of type "${scheme}:" can't be opened`);
      await vscode.env.openExternal(vscode.Uri.parse(scheme === 'doi' ? `https://doi.org/${to.slice(4)}` : to)); return;
    }
    const p = path.resolve(path.dirname(this.document.uri.fsPath), expand(file[1].replace(/^\/\/(?=\/)/, '')));
    try { await vscode.workspace.fs.stat(vscode.Uri.file(p)); } catch { throw new OrgError(`There's no file ${p}`); }
    if (!/\.org$/.test(p)) { await vscode.commands.executeCommand('vscode.open', vscode.Uri.file(p)); return; }
    const want = file[2]?.replace(/^\*/, '').toLowerCase().trim(), f = want ? await this.owner.files.read(p) : undefined;
    await this.owner.show(p, f?.doc.headings.find(h => h.title.toLowerCase().trim() === want)?.line ?? 0);
  }
}

/** Org files drawn as a page, with Vim keys. An optional editor for the same file; the text on disk stays plain org. */
export class Rendered implements vscode.CustomTextEditorProvider, vscode.Disposable {
  private readonly views = new Set<View>();
  /** The view last worked in was a rendered one, so files opened from elsewhere should be too. */
  prefer = false;
  private readonly next = new Map<string, number>();
  private readonly subs: vscode.Disposable[];

  constructor(private readonly context: vscode.ExtensionContext, readonly files: Files, readonly settings: Settings, readonly styles: Styles, readonly actions: Actions) {
    const again = () => { for (const v of this.views) { v.post({ type: 'settings', config: settings.config, settings: this.look(real(v.document)) }); v.syncGit(); } };
    this.subs = [
      vscode.window.registerCustomEditorProvider(VIEW, this, { webviewOptions: { retainContextWhenHidden: true }, supportsMultipleEditorsPerDocument: true }),
      settings.onDidChange(again), styles.onDidChange(() => { for (const v of this.views) void v.style(); }),
      vscode.workspace.onDidChangeConfiguration(e => { if (['org', 'vim', 'editor.fontFamily', 'editor.fontSize', 'editor.lineHeight', 'editor.lineNumbers', 'editor.parameterHints', 'editor.acceptSuggestionOnEnter'].some(k => e.affectsConfiguration(k))) again(); }),
      vscode.window.onDidChangeActiveTextEditor(e => { if (isOrg(e?.document)) this.prefer = false; }),
      vscode.window.onDidChangeWindowState(w => { if (w.focused && this.active) void this.clipboard(this.active); }),
      vscode.workspace.onWillSaveTextDocument(e => { if ([...this.views].some(v => v.document === e.document)) e.waitUntil(this.flush(e.document).then(() => [])); }),
    ];
  }
  dispose() { this.subs.forEach(s => s.dispose()); }

  get active(): View | undefined { return [...this.views].find(v => v.panel.active); }
  async flush(d?: vscode.TextDocument) { await Promise.all([...this.views].filter(v => !d || v.document === d).map(v => v.flush())); }
  async clipboard(v: View) { if (vscode.env.uiKind === vscode.UIKind.Desktop && vscode.workspace.getConfiguration('vim').get('useSystemClipboard')) v.post({ type: 'clipboard', text: await vscode.env.clipboard.readText() }); }

  look(d?: vscode.TextDocument) {
    const org = vscode.workspace.getConfiguration('org', d), vim = vscode.workspace.getConfiguration('vim'), leader = String(vim.get('leader') ?? '\\');
    const key = (k: string) => k === '<leader>' ? (/^(<space>| )$/i.test(leader) ? '<Space>' : leader) : k === ' ' ? '<Space>' : k;
    const list = (mode: 'insert' | 'normal' | 'visual', recursive: boolean) => (vim.get<{ before?: string[]; after?: string[] }[]>(`${mode}ModeKeyBindings${recursive ? '' : 'NonRecursive'}`) ?? [])
      .filter(k => Array.isArray(k.before) && Array.isArray(k.after) && k.before.length && k.after.length).map(k => ({ before: k.before!.map(key), after: k.after!.map(key), mode, recursive }));
    const editor = vscode.workspace.getConfiguration('editor', d), fontSize = org.get<number>('rendered.fontSize') || editor.get<number>('fontSize') || 14, set = editor.get<number>('lineHeight') ?? 0;
    // As VS Code reads it: 0 goes by the size of the text, a small number multiplies it, and a large one is in pixels.
    const ratio = set === 0 ? (process.platform === 'darwin' ? 1.5 : 1.35) : set < 8 ? set : set / (editor.get<number>('fontSize') || 14), lineHeight = Math.max(8, Math.round(ratio * fontSize)) / fontSize;
    return {
      leader: org.get<boolean>('leaderKeys') !== false, systemClipboard: !!vim.get('useSystemClipboard'), mac: process.platform === 'darwin',
      vimKeys: (['insert', 'normal', 'visual'] as const).flatMap(m => [...list(m, true), ...list(m, false)]),
      fontFamily: org.get<string>('rendered.fontFamily') ?? '', fontSize, lineHeight, width: org.get<number>('rendered.width') || 860,
      acceptOnEnter: editor.get<string>('acceptSuggestionOnEnter') !== 'off', parameterHints: editor.get<boolean>('parameterHints.enabled') !== false, lineNumbers: lineNumbers(d), gitGutter: org.get<boolean>('rendered.gitGutter') !== false,
    };
  }

  resolveCustomTextEditor(document: vscode.TextDocument, panel: vscode.WebviewPanel): void {
    const uri = document.uri.toString(), line = this.next.get(uri); this.next.delete(uri);
    const view = this.attach(document, tab(panel), line);
    this.prefer = true; panel.onDidDispose(() => this.detach(view));
    this.page(panel.webview);
  }

  /** A page for a document, in a tab or the capture view. */
  attach(document: Page, surface: Surface, line?: number, capture?: Capturing): View {
    const view = new View(document, surface, this, line, capture);
    this.views.add(view); return view;
  }
  detach(view: View) { if (!this.views.delete(view)) return; view.dispose(); this.styles.colours.report(); }

  /** The page's HTML. `idle` is shown in the capture view while nothing is being captured. */
  page(web: vscode.Webview, idle?: string) {
    const dist = vscode.Uri.joinPath(this.context.extensionUri, 'dist'), at = (f: string) => web.asWebviewUri(vscode.Uri.joinPath(dist, f)), nonce = randomBytes(16).toString('hex');
    web.options = { enableScripts: true, localResourceRoots: [dist] };
    web.html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${web.cspSource} 'unsafe-inline'; font-src ${web.cspSource}; script-src 'nonce-${nonce}'">
<link rel="stylesheet" href="${at('webview.css')}"><style id="s-size"></style><style id="s-theme"></style><style id="s-user"></style></head><body>${idle ? `<div id="idle">${idle}</div>` : ''}<div id="ed"></div><div id="hint" hidden></div><span id="keys" aria-live="polite"></span><div id="toast" role="status" hidden></div>
<div id="ask" role="dialog" aria-labelledby="ask-title" hidden><label id="ask-title" for="ask-in"></label><input id="ask-in" type="text" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="ask-list"><div id="ask-note"></div><div id="ask-list" role="listbox"></div></div>
<script nonce="${nonce}" src="${at('webview.js')}"></script></body></html>`;
  }

  /** SPC t l: line numbers, relative numbers, none, as Doom cycles them. Kept in the settings. Only the page's: the text
   *  view keeps editor.lineNumbers, which the key never changes. */
  async cycleLineNumbers() {
    const v = this.active, d = (v && real(v.document)) ?? vscode.window.activeTextEditor?.document, next = NEXT[lineNumbers(d)];
    await vscode.workspace.getConfiguration('org').update('rendered.lineNumbers', next, vscode.ConfigurationTarget.Global);
    if (v) v.post({ type: 'say', text: `Line numbers: ${next}` }); else say(`Line numbers in rendered notes: ${next}`);
  }
  /** SPC t g: git's changes in the gutter, shown or hidden. */
  async toggleGit() {
    const c = vscode.workspace.getConfiguration('org'), on = c.get<boolean>('rendered.gitGutter') === false;
    await c.update('rendered.gitGutter', on, vscode.ConfigurationTarget.Global);
    const text = `Git changes in rendered notes: ${on ? 'shown' : 'hidden'}`;
    if (this.active) this.active.post({ type: 'say', text }); else say(text);
  }

  // ---- Moving between this view and the text ----
  private get byDefault() { return vscode.workspace.getConfiguration('workbench').get<Record<string, string>>('editorAssociations')?.['*.org'] === VIEW; }
  /** Go to a line of an org file in whichever view it is open in. False: show it as text. */
  async reveal(file: string, line: number): Promise<boolean> {
    const open = [...this.views].filter(v => v.document.uri.fsPath === file), v = open.find(v => v.panel.active) ?? open.find(v => v.panel.visible) ?? open[0];
    // Always reveal, without keeping the focus where it was: after a move to another editor group the panel can already
    // count as active while the keys still go to the group, not into the page.
    if (v) { v.panel.reveal(); v.post({ type: 'reveal', line }); return true; }
    if (!this.active && !this.byDefault && !this.prefer) return false;
    const uri = vscode.Uri.file(file); this.next.set(uri.toString(), line);
    await vscode.commands.executeCommand('vscode.openWith', uri, VIEW); return true;
  }
  async show(file: string, line: number) {
    if (await this.reveal(file, line)) return;
    await vscode.window.showTextDocument(vscode.Uri.file(file), { selection: new vscode.Range(line, 0, line, 0) });
  }
  private async reopen(as: string, uri: vscode.Uri) {
    if ((await vscode.commands.getCommands(true)).includes('reopenActiveEditorWith')) await vscode.commands.executeCommand('reopenActiveEditorWith', as);
    else await vscode.commands.executeCommand('vscode.openWith', uri, as);
  }
  async toText(d: vscode.TextDocument, line: number) {
    await this.flush(d); await this.reopen('default', d.uri);
    const e = vscode.window.activeTextEditor; if (e?.document.uri.toString() !== d.uri.toString()) return;
    const l = d.lineAt(Math.min(line, d.lineCount - 1)), ch = /^\*+[ \t]+/.exec(l.text)?.[0].length ?? 0;
    e.selection = new vscode.Selection(l.lineNumber, ch, l.lineNumber, ch);
    await vscode.commands.executeCommand('editor.unfold', { selectionLines: [l.lineNumber], direction: 'up', levels: 20 });
    e.revealRange(e.selection, vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }
  async toggle() {
    if (this.active) { this.active.post({ type: 'run', id: 'org.toggleRendered' }); return; }
    const e = vscode.window.activeTextEditor; if (!e || !isOrg(e.document)) throw new OrgError('Open an org file first');
    this.next.set(e.document.uri.toString(), e.selection.active.line); await this.reopen(VIEW, e.document.uri);
  }
  async toggleDefault() {
    const c = vscode.workspace.getConfiguration('workbench'), now = { ...(c.inspect<Record<string, string>>('editorAssociations')?.globalValue ?? {}) }, on = now['*.org'] !== VIEW;
    if (on) now['*.org'] = VIEW; else delete now['*.org'];
    await c.update('editorAssociations', now, vscode.ConfigurationTarget.Global);
    say(on ? 'Org files now open rendered' : 'Org files now open as text');
  }
}
