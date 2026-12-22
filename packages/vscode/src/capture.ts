import * as vscode from 'vscode';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import * as core from '../../core/src';
import { Clocks, say } from './clock';
import { apply, Files, hasVim } from './files';
import { expand, Settings } from './settings';
import type { CapturePanel } from './capturePanel';
import { Cursor, Scratch } from './scratch';

interface Session { template: core.CaptureTemplate; start: Date }
interface Target { path: string; line: number; label: string }
/** A capture in the panel that hasn't been filed, kept so that it survives a reload or a closed window. */
interface Draft { template: core.CaptureTemplate; start: number; text: string; cursor: Cursor; owner?: string; beat: number }
const DRAFT = 'org.captureDraft';
/** How long an unfiled capture is kept for: one last saved longer ago than this is dropped without asking. */
const DRAFT_KEPT = 24 * 60 * 60e3;
/**
 * This window, so that a draft another window still has open can be told apart. It changes when the window reloads, so
 * it is also kept in the workspace's own storage: a draft from before a reload of this window is this window's.
 */
const OWNER = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`, OWNED = 'org.captureOwner';

/** Pick one item from a list, at once by its key, as org's own menus do. */
function pickByKey<T extends { key?: string }>(title: string, hint: string, items: (vscode.QuickPickItem & T)[]): Promise<T | undefined> {
  return new Promise(resolve => {
    const q = vscode.window.createQuickPick<vscode.QuickPickItem & T>();
    q.title = title; q.placeholder = hint;
    q.items = items.map(i => ({ ...i, alwaysShow: true }));
    let answer: T | undefined;
    const take = (i: T) => { answer = i; q.hide(); };
    q.onDidChangeValue(v => { const i = items.find(x => x.key === v); if (i) take(i); });
    q.onDidAccept(() => { if (q.activeItems[0]) take(q.activeItems[0]); });
    q.onDidHide(() => { q.dispose(); resolve(answer); });
    q.show();
  });
}

/** Open a file as a document, creating it (and its folder) if it isn't there yet. */
async function documentFor(file: string): Promise<vscode.TextDocument> {
  const open = vscode.workspace.textDocuments.find(d => !d.isClosed && d.uri.scheme === 'file' && d.uri.fsPath === file);
  if (open) return open;
  try { await fs.stat(file); } catch {
    await fs.mkdir(path.dirname(file), { recursive: true });
    await fs.writeFile(file, '', { flag: 'wx' }).catch(() => undefined);
  }
  return vscode.workspace.openTextDocument(vscode.Uri.file(file));
}

/** Change a file that may not be on screen, and save it if it had no unsaved changes of its own, so that nothing is left unsaved out of sight. */
async function changeAndSave(d: vscode.TextDocument, edits: (doc: core.Doc) => core.Edit[], files: Files): Promise<void> {
  const clean = !d.isDirty;
  await apply(d, d.version, edits(files.parse(d)), undefined, null);
  if (clean && d.isDirty && !d.isUntitled) await d.save();
}

/**
 * org-capture: pick a template, write the entry in the capture view in the panel (or a buffer of its own), then file it
 * with C-c C-c or drop it with C-c C-k. Nothing is written to the org files until it is filed.
 */
export class Capture implements vscode.Disposable {
  private readonly sessions = new Map<string, Session>();
  /** The capture view in VS Code's panel, set once it exists, and the document being captured there. */
  panel?: CapturePanel;
  private inPanel?: Scratch;
  private readonly item = vscode.window.createStatusBarItem('org.capture', vscode.StatusBarAlignment.Left, 49);
  private readonly subs: vscode.Disposable[];

  private saving?: ReturnType<typeof setTimeout>;
  private beating?: ReturnType<typeof setInterval>;

  constructor(private readonly files: Files, private readonly settings: Settings, private readonly clocks: Clocks, private readonly show: (file: string, line: number) => Promise<void>, private readonly state: vscode.Memento, private readonly here: vscode.Memento) {
    this.item.name = 'Org capture';
    this.item.text = '$(inbox) Capture: C-c C-c to file it, C-c C-k to drop it, C-c C-w to refile it';
    this.item.command = 'org.captureFinish';
    this.subs = [this.item,
      vscode.window.onDidChangeActiveTextEditor(e => this.context(e)),
      vscode.workspace.onDidCloseTextDocument(d => {
        this.sessions.delete(d.uri.toString());
        this.context(vscode.window.activeTextEditor);
      })];
  }
  dispose() {
    this.subs.forEach(s => s.dispose()); clearInterval(this.beating);
    // The window is closing or reloading. VS Code may not keep a change made now, so the draft is mostly kept as it is typed.
    if (this.saving) void this.saveDraft();
  }

  private session(d: vscode.TextDocument | Scratch | undefined) { return d && this.sessions.get(d.uri.toString()); }
  /** The capture being worked in, if any: the capture buffer in the active editor, or else the one in the panel. */
  get active(): vscode.TextDocument | Scratch | undefined { const d = vscode.window.activeTextEditor?.document; return this.session(d) ? d : this.inPanel; }
  private context(e: vscode.TextEditor | undefined) {
    const on = !!this.session(e?.document);
    void vscode.commands.executeCommand('setContext', 'org.capturing', on);
    void vscode.commands.executeCommand('setContext', 'org.capturePanel', !!this.inPanel);
    if (on || this.inPanel) this.item.show(); else this.item.hide();
  }

  async start(): Promise<void> {
    const { templates } = this.settings.config.capture;
    if (!templates.length) throw new core.OrgError('There are no capture templates. Add some under "capture" in the settings file');
    if (this.inPanel && this.panel) { await this.panel.reveal(); throw new core.OrgError('A capture is open already. File it with C-c C-c (ZZ) or drop it with C-c C-k (ZQ) first'); }
    let draft = this.panel && this.state.get<Draft>(DRAFT);
    // A draft not touched for a day is dropped without asking. One open in a window is saved every 15 s, so it never gets this old.
    if (draft && Date.now() - draft.beat > DRAFT_KEPT) { await this.state.update(DRAFT, undefined); draft = undefined; }
    if (draft) {
      const title = draft.text.split('\n')[0].replace(/^\*+\s*/, '').replace(/\s+:[^\s:]+(?::[^\s:]+)*:\s*$/, '').trim() || '(no heading yet)';
      const mine = draft.owner === OWNER || draft.owner === this.here.get<string>(OWNED);
      const elsewhere = draft.owner && !mine && Date.now() - draft.beat < 45e3 ? '. It may still be open in another window' : '';
      const c = await pickByKey('A capture wasn\'t filed', `${draft.template.name}: "${title}", started ${new Date(draft.start).toLocaleString()}${elsewhere}`, [
        { label: '[r]  Resume it', key: 'r', go: 'resume' }, { label: '[d]  Drop it, and start another', key: 'd', go: 'drop' }]);
      if (!c) return;
      if (c.go === 'resume') { await this.inThePanel(draft.template, new Date(draft.start), draft.text, draft.cursor); return; }
      await this.state.update(DRAFT, undefined);
    }
    const t = await pickByKey('Capture', 'Press a template\'s key', templates.map(t => ({ label: `[${t.key}]  ${t.name}`, description: path.basename(t.file ?? this.settings.config.capture.file) + (t.headline ? ` › ${t.headline}` : ''), key: t.key, template: t })));
    if (!t) return;
    if (this.settings.config.capture.window === 'buffer' || !this.panel) await this.open(t.template);
    else await this.inThePanel(t.template, new Date());
  }

  /**
   * The capture view in VS Code's panel: the rendered page's editor, with its Vim and all the org keys. The text is kept
   * here, not in a VS Code document (see Scratch), and as a draft that outlives the window until it is filed or dropped.
   * C-c C-c (ZZ) files it, C-c C-k (ZQ) drops it, C-c C-w files it under a heading. A resumed draft brings its text,
   * cursor and start: the clock of a template with clockIn only starts when the entry is filed, so nothing is clocked twice.
   */
  private async inThePanel(template: core.CaptureTemplate, start: Date, text?: string, cursor?: Cursor): Promise<void> {
    if (text === undefined) ({ text, cursor } = core.expandTemplate(template.template, start));
    const d = new Scratch(text, cursor!);
    d.onChange = () => { clearTimeout(this.saving); this.saving = setTimeout(() => void this.saveDraft(), 300); };
    this.sessions.set(d.uri.toString(), { template, start });
    this.inPanel = d; this.context(vscode.window.activeTextEditor);
    await this.saveDraft();
    await this.here.update(OWNED, OWNER);
    clearInterval(this.beating); this.beating = setInterval(() => void this.saveDraft(), 15e3);
    const where = path.basename(template.file ?? this.settings.config.capture.file) + (template.headline ? ` › ${template.headline}` : '');
    await this.panel!.show(d, { name: `Capture: ${template.name} → ${where}`, at: cursor! });
  }

  /** Keep the capture in the panel where it outlives the window. */
  private async saveDraft() {
    const d = this.inPanel, s = this.session(d);
    if (!d || !s) return;
    clearTimeout(this.saving); this.saving = undefined;
    await this.state.update(DRAFT, { template: s.template, start: s.start.getTime(), text: d.getText(), cursor: d.cursor, owner: OWNER, beat: Date.now() } satisfies Draft);
  }

  /** The capture buffer ("window": "buffer"): an unsaved document in an editor tab. */
  async open(template: core.CaptureTemplate, start = new Date()): Promise<void> {
    const { text, cursor } = core.expandTemplate(template.template, start);
    const d = await vscode.workspace.openTextDocument({ language: 'org', content: text });
    this.sessions.set(d.uri.toString(), { template, start });
    const at = new vscode.Position(cursor.line, cursor.ch);
    const e = await vscode.window.showTextDocument(d, { preview: false, selection: new vscode.Range(at, at) });
    this.context(e);
    if (await hasVim()) {
      // Vim learns of the cursor a moment after the editor opens; type the title in insert mode, as in Emacs.
      await new Promise(done => setTimeout(done, 60));
      const end = at.character >= d.lineAt(at.line).text.length;
      await vscode.commands.executeCommand('vim.remap', { after: [end ? 'A' : 'i'] });
    }
  }

  /** C-c C-c, or C-c C-w with a place picked: file the entry and close the buffer or the panel. */
  async finish(to?: Target): Promise<void> {
    const d = this.active, s = this.session(d);
    if (!d || !s) throw new core.OrgError("This isn't a capture buffer");
    await this.file(s.template, s.start, d.getText().split(/\r?\n/), to, () => this.close(d));
  }

  /** File an entry as a template says, or under `to`. `placed` runs once it is in its file, before the clock moves and the entry is shown. */
  private async file(t: core.CaptureTemplate, start: Date, lines: string[], to?: Target, placed?: () => Promise<void>): Promise<void> {
    const config = this.settings.config;
    const entry = core.atLevel(lines, config, 1);
    const file = to?.path ?? expand(t.file ?? config.capture.file);
    if (t.clockIn) await this.clocks.stopAt(start); // the clock moves to the entry from the moment the capture began
    const target = await documentFor(file);
    let line = 0;
    await changeAndSave(target, doc => {
      const r = core.placeEntry(doc, entry, {
        headline: to ? undefined : t.headline, under: to?.line, emptyLines: t.emptyLines ?? (config.blankLineBeforeHeading ? 1 : 0),
        clock: t.clockIn ? { start, end: t.clockKeep ? undefined : new Date() } : undefined,
      });
      line = r.line;
      return r.edits;
    }, this.files);
    await placed?.();
    if (t.clockIn) await this.clocks.refresh();
    if (t.jumpToCaptured) await this.show(file, line);
    say(`Captured into ${to?.label ?? path.basename(file)}${t.clockIn && t.clockKeep ? '. Clock running' : ''}`);
  }

  /** C-c C-k: drop the entry. */
  async abort(): Promise<void> {
    const d = this.active;
    if (!d) throw new core.OrgError("This isn't a capture buffer");
    await this.close(d);
    say('Capture dropped');
  }

  private async close(d: vscode.TextDocument | Scratch) {
    this.sessions.delete(d.uri.toString());
    if (d instanceof Scratch) {
      if (d === this.inPanel) {
        this.inPanel = undefined; this.context(vscode.window.activeTextEditor);
        clearTimeout(this.saving); clearInterval(this.beating); await this.state.update(DRAFT, undefined);
      }
      await this.panel?.done();
      return;
    }
    await vscode.window.showTextDocument(d);
    await vscode.commands.executeCommand('workbench.action.revertAndCloseActiveEditor');
    this.context(vscode.window.activeTextEditor);
  }
}

/** org-refile: move a subtree under another heading, in this file or another. */
export class Refile {
  constructor(private readonly files: Files, private readonly settings: Settings, private readonly clocks: Clocks, private readonly capture: Capture, private readonly state: vscode.Memento) {}

  /** Headings that can be picked, from the file and the agenda files, with the subtree that is moving left out. */
  private async targets(d: vscode.TextDocument | undefined, skip?: core.Heading, onlyThisFile = false): Promise<Target[]> {
    const own = d && d.uri.scheme === 'file' ? d.uri.fsPath : undefined;
    const paths = [...new Set([...(own ? [own] : []), ...(onlyThisFile ? [] : await this.files.agendaPaths())])];
    const out: Target[] = [];
    for (const p of paths) {
      const doc = p === own ? this.files.parse(d!) : (await this.files.read(p))?.doc;
      if (!doc) continue;
      for (const t of core.refileTargets(doc, this.settings.config.refile.maxLevel)) {
        if (p === own && skip && t.line >= skip.line && t.line < skip.treeEnd) continue;
        out.push({ path: p, line: t.line, label: [path.basename(p), ...t.path].join('/') });
      }
    }
    return out;
  }

  private async pick(targets: Target[], title: string): Promise<Target | undefined> {
    if (!targets.length) throw new core.OrgError('There is nowhere to refile to. Add files to "agendaFiles" in the settings');
    const p = await vscode.window.showQuickPick(targets.map(t => ({ label: t.label, target: t })), { title, placeHolder: 'Type part of the path; Enter moves it there', matchOnDescription: true });
    return p?.target;
  }

  /** The last place refiled to, found again by its outline path. */
  private async last(): Promise<Target> {
    const was = this.state.get<{ path: string; outline: string[] }>('org.refileLast');
    const doc = was && (await this.files.read(was.path))?.doc;
    const key = (o: string[]) => o.join('\u0000');
    const h = doc && was && (was.outline.length ? doc.headings.find(h => key(core.outlinePath(h)) === key(was.outline)) : undefined);
    if (!was || !doc || (was.outline.length && !h)) throw new core.OrgError(was ? `"${[path.basename(was.path), ...was.outline].join('/')}" isn't there any more` : 'Nothing has been refiled yet');
    return { path: was.path, line: h?.line ?? -1, label: [path.basename(was.path), ...was.outline].join('/') };
  }
  private async remember(t: Target) {
    const doc = (await this.files.read(t.path))?.doc, h = t.line >= 0 ? doc?.headingAt(t.line) : undefined;
    await this.state.update('org.refileLast', { path: t.path, outline: h ? core.outlinePath(h) : [] });
  }

  /** how: "pick" from every target, "file" from this file's, or straight to the running "clock" or the "last" place. */
  async run(how: 'pick' | 'file' | 'clock' | 'last', d: vscode.TextDocument, line: number): Promise<void> {
    const capturing = this.capture.active === d;
    const version = d.version, heading = capturing ? undefined : this.files.parse(d).needHeading(line);
    let to: Target | undefined;
    if (how === 'clock') {
      const c = await this.clocks.current();
      if (!c) throw new core.OrgError('No clock is running');
      const doc = (await this.files.read(c.path))?.doc ?? this.files.parse(d);
      to = { ...c, label: [path.basename(c.path), ...core.outlinePath(doc.headingAt(c.line)!)].join('/') };
    } else if (how === 'last') to = await this.last();
    else to = await this.pick(await this.targets(capturing ? undefined : d, heading, how === 'file'), capturing ? 'File the capture under' : `Refile "${heading ? core.plainTitle(heading) : ''}" to`);
    if (!to) return;
    if (capturing) { await this.capture.finish(to); await this.remember(to); return; }
    if (d.version !== version) throw new core.OrgError('The file changed while the place was being picked. Try again');
    if (to.path === d.uri.fsPath) {
      if (heading && to.line >= heading.line && to.line < heading.treeEnd) throw new core.OrgError("A subtree can't be refiled under itself");
      await apply(d, version, core.refileWithin(this.files.parse(d), line, to.line).edits);
    } else {
      const lines = core.subtreeAt(this.files.parse(d), line).lines;
      // Paste before cutting, so that nothing is lost if the paste fails.
      await changeAndSave(await documentFor(to.path), doc => core.pasteSubtree(doc, to.line, lines).edits, this.files);
      await apply(d, d.version, core.cutSubtree(this.files.parse(d), line).edits);
    }
    await this.remember(to);
    say(`Refiled to ${to.label}`);
  }
}

