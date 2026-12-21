import * as vscode from 'vscode';
import * as path from 'node:path';
import { Clock, clockCancel, clockIn, clockOut, Doc, duration, Heading, lastClocked, minutesBetween, OrgError, plainTitle, stamp } from '../../core/src';
import { apply, Files, isOrg, OrgFile } from './files';
import { Settings } from './settings';

interface Running { file: OrgFile; heading: Heading; clock: Clock }
const name = (h: Heading) => plainTitle(h).replace(/\[\[([^\]]+)\](?:\[([^\]]+)\])?\]/g, (_, a, d) => d ?? a).replace(/\s*\[\d*(?:%|\/\d*)\]/g, '').trim() || 'untitled';

/**
 * The running clock is whichever CLOCK line has no end; nothing else records it.
 * So a clock started in Emacs, or before a restart, is picked up as it is.
 */
export class Clocks implements vscode.Disposable {
  private running?: { path: string; title: string; start: Date; others: number };
  private readonly item = vscode.window.createStatusBarItem('org.clock', vscode.StatusBarAlignment.Left, 50);
  private readonly subs: vscode.Disposable[];
  private timer?: NodeJS.Timeout;
  private warned = false;

  constructor(private readonly files: Files, private readonly settings: Settings, private readonly state: vscode.Memento) {
    this.item.name = 'Org clock';
    this.item.command = 'org.clockGoto';
    const tick = setInterval(() => this.draw(), 10_000);
    const soon = () => { clearTimeout(this.timer); this.timer = setTimeout(() => void this.refresh(), 400); };
    this.subs = [this.item, { dispose: () => { clearInterval(tick); clearTimeout(this.timer); } },
      vscode.workspace.onDidChangeTextDocument(e => { if (isOrg(e.document) && e.contentChanges.length) soon(); }),
      vscode.workspace.onDidOpenTextDocument(d => { if (isOrg(d)) soon(); }),
      vscode.window.onDidChangeWindowState(w => { if (w.focused) soon(); }),
      settings.onDidChange(soon)];
    void this.refresh();
  }
  dispose() { this.subs.forEach(s => s.dispose()); }

  /** Agenda files, open org files, and the file last clocked into. */
  private async all(): Promise<OrgFile[]> {
    const paths = new Set(await this.files.agendaPaths());
    for (const d of vscode.workspace.textDocuments) if (isOrg(d) && !d.isClosed && d.uri.scheme === 'file') paths.add(d.uri.fsPath);
    const last = this.state.get<string>('org.clockFile');
    if (last) paths.add(last);
    return (await Promise.all([...paths].map(p => this.files.read(p)))).filter(f => f !== undefined);
  }
  private async find(): Promise<Running[]> {
    const out: Running[] = [];
    for (const file of await this.all()) for (const o of file.doc.openClocks()) out.push({ file, ...o });
    return out.sort((a, b) => b.clock.start.getTime() - a.clock.start.getTime());
  }

  async refresh(): Promise<Running | undefined> {
    const found = await this.find();
    const r = found[0];
    this.running = r && { path: r.file.path, title: name(r.heading), start: r.clock.start, others: found.length - 1 };
    if (r) void this.state.update('org.clockFile', r.file.path);
    this.draw();
    if (found.length > 1 && !this.warned) {
      this.warned = true;
      const old = found[1];
      void vscode.window.showWarningMessage(`"${name(old.heading)}" in ${path.basename(old.file.path)} also has an unfinished clock, from ${stamp(old.clock.start, false, true)}.`, 'Go to it')
        .then(x => x && this.show(old));
    }
    return r;
  }
  private draw() {
    if (!this.running) { this.item.hide(); return; }
    const { title, start, path: file } = this.running;
    const short = title.length > 40 ? title.slice(0, 39) + '…' : title;
    this.item.text = `$(clock) ${duration(Math.max(0, minutesBetween(start, new Date())))} ${short}`;
    this.item.tooltip = `${title}\n${path.basename(file)}, since ${stamp(start, false, true)}\nClick to go to it`;
    this.item.show();
  }

  private async document(file: OrgFile): Promise<vscode.TextDocument> {
    return file.open ?? (await vscode.workspace.openTextDocument(vscode.Uri.file(file.path)));
  }
  /** Change a file, then save it if it had no unsaved changes of its own. */
  private async change(d: vscode.TextDocument, edit: (doc: Doc) => Parameters<typeof apply>[2]) {
    const clean = !d.isDirty;
    await apply(d, d.version, edit(this.files.parse(d)));
    if (clean && d.isDirty && this.settings.config.clock.save && !d.isUntitled) await d.save();
  }
  private async stop(r: Running, at = new Date()): Promise<string> {
    const d = await this.document(r.file);
    let text = '';
    await this.change(d, doc => {
      const open = doc.openClocks().find(o => o.clock.start.getTime() === r.clock.start.getTime());
      if (!open) throw new OrgError('The running clock has gone from the file');
      const out = clockOut(doc, open.clock, at);
      text = out.removed ? `nothing recorded, under a minute` : duration(out.minutes);
      return out.edits;
    });
    return text;
  }

  async in(d: vscode.TextDocument, at: number): Promise<void> {
    const h = this.files.parse(d).needHeading(at);
    const running = (await this.find())[0];
    const own = this.files.parse(d).clocks(h).some(c => !c.end);
    if (own && (!running || running.file.path === d.uri.fsPath && running.heading.line === h.line)) {
      say(`The clock is already running on "${name(h)}"`);
      return;
    }
    // Follow the heading's line through the first edit by marking it, since stopping a clock above can remove lines.
    const before = h.line;
    let line = before;
    if (running) {
      const track = vscode.workspace.onDidChangeTextDocument(e => {
        if (e.document !== d) return;
        for (const c of e.contentChanges) if (c.range.start.line < line) line += c.text.split('\n').length - 1 - (c.range.end.line - c.range.start.line);
      });
      try { await this.stop(running); } finally { track.dispose(); }
    }
    await this.change(d, doc => clockIn(doc, line, new Date()).edits);
    await this.refresh();
    say(`Clocked in: ${name(h)}`);
  }

  /** Stop whatever clock is running, as of `at` (or now, if it started later). */
  async stopAt(at: Date): Promise<void> {
    const r = (await this.find())[0];
    if (!r) return;
    await this.stop(r, r.clock.start > at ? new Date() : at);
    await this.refresh();
  }
  /** Where the running clock is. */
  async current(): Promise<{ path: string; line: number } | undefined> {
    const r = (await this.find())[0];
    return r && { path: r.file.path, line: r.heading.line };
  }

  async out(): Promise<void> {
    const r = (await this.find())[0];
    if (!r) throw new OrgError('No clock is running');
    const t = await this.stop(r);
    await this.refresh();
    say(`Clocked out of ${name(r.heading)}: ${t}`);
  }
  async cancel(): Promise<void> {
    const r = (await this.find())[0];
    if (!r) throw new OrgError('No clock is running');
    const d = await this.document(r.file);
    await this.change(d, doc => clockCancel(doc, doc.clockAt(r.clock.line)!));
    await this.refresh();
    say(`Clock cancelled: ${name(r.heading)}`);
  }
  async goto(): Promise<void> {
    const r = await this.refresh();
    if (r) { await this.show(r); return; }
    const last = await this.last();
    if (!last) throw new OrgError('No clock is running');
    say('No clock is running. This is the last clocked task');
    await this.reveal(last.file.path, last.heading.line);
  }
  /** Set by the extension: shows a line in the rendered view if that is where the file should open. */
  rendered: (file: string, line: number) => Promise<boolean> = async () => false;
  private show(r: Running) { return this.reveal(r.file.path, r.heading.line); }
  private async reveal(file: string, line: number): Promise<void> {
    if (await this.rendered(file, line)) return;
    const e = await vscode.window.showTextDocument(vscode.Uri.file(file), { selection: new vscode.Range(line, 0, line, 0) });
    await vscode.commands.executeCommand('editor.unfold', { selectionLines: [line], direction: 'up', levels: 20 });
    e.revealRange(new vscode.Range(line, 0, line, 0), vscode.TextEditorRevealType.InCenterIfOutsideViewport);
  }
  private async last() {
    let best: { file: OrgFile; heading: Heading; at: Date } | undefined;
    for (const file of await this.all()) {
      const l = lastClocked(file.doc);
      if (l && (!best || l.at > best.at)) best = { file, ...l };
    }
    return best;
  }
  async inLast(): Promise<void> {
    if ((await this.find())[0]) throw new OrgError('A clock is already running');
    const l = await this.last();
    if (!l) throw new OrgError('Nothing has been clocked yet');
    const d = await this.document(l.file);
    await this.change(d, doc => clockIn(doc, l.heading.line, new Date()).edits);
    await this.refresh();
    say(`Clocked in: ${name(l.heading)}`);
  }
  async toggle(): Promise<void> { return (await this.find())[0] ? this.out() : this.inLast(); }
}

export const say = (text: string) => void vscode.window.setStatusBarMessage(text, 4000);
