import * as vscode from 'vscode';
import * as path from 'node:path';
import { randomBytes } from 'node:crypto';
import * as core from '../../core/src';
import { Clocks } from './clock';
import { apply, Files, isOrg, OrgFile, vimState } from './files';
import { Rendered } from './rendered';
import { Settings } from './settings';
import { Styles } from './styles';

type Span = 'day' | 'weekdays' | 'week';
interface Ask { span: Span; day: string; month: string }
/** Where something is, with the line as the page last saw it, so that a file changed since is never spoilt. */
interface Place { path: string; line: number; text: string }

/** The agenda: one page over all agenda files. It keeps no data; each change is an edit of the notes. */
export class Agenda implements vscode.WebviewPanelSerializer, vscode.Disposable {
  private panel?: vscode.WebviewPanel;
  private live = false;
  private stale = false;
  private asked?: Ask;
  private timer?: NodeJS.Timeout;
  private watched: vscode.Disposable[] = [];
  private watching = '';
  private readonly undo: { path: string; before: string[]; after: string[]; what: string }[] = [];
  private readonly subs: vscode.Disposable[];

  constructor(private readonly context: vscode.ExtensionContext, private readonly files: Files, private readonly settings: Settings, private readonly styles: Styles, private readonly clocks: Clocks, private readonly rendered: Rendered) {
    this.subs = [
      vscode.window.registerWebviewPanelSerializer('org.agenda', this),
      vscode.workspace.onDidChangeTextDocument(e => { if (isOrg(e.document) && e.contentChanges.length) this.soon(); }),
      settings.onDidChange(() => { this.look(); this.soon(); }), styles.onDidChange(() => void this.style()),
      vscode.workspace.onDidChangeConfiguration(e => { if (['org.rendered', 'editor.fontSize', 'editor.lineHeight'].some(k => e.affectsConfiguration(k))) this.look(); }),
      vscode.window.onDidChangeWindowState(w => { if (w.focused) this.soon(); }),
    ];
  }
  dispose() { clearTimeout(this.timer); this.subs.forEach(s => s.dispose()); this.watched.forEach(s => s.dispose()); }
  get active() { return !!this.panel?.active; }
  private post(m: unknown) { void this.panel?.webview.postMessage(m); }
  run(id: string) { this.post({ type: 'run', id }); }
  /** From the menu on a block or a gap: `piece` names it on the page. */
  snap(piece: string) { this.post({ type: 'snap', piece }); }

  async show() {
    if (this.panel) { this.panel.reveal(); return; }
    this.resolve(vscode.window.createWebviewPanel('org.agenda', 'Agenda', vscode.ViewColumn.Active, { enableScripts: true, retainContextWhenHidden: true }));
  }
  async deserializeWebviewPanel(panel: vscode.WebviewPanel) { if (this.panel) panel.dispose(); else this.resolve(panel); }

  private resolve(panel: vscode.WebviewPanel) {
    this.panel = panel; this.live = false;
    const dist = vscode.Uri.joinPath(this.context.extensionUri, 'dist'), web = panel.webview, at = (f: string) => web.asWebviewUri(vscode.Uri.joinPath(dist, f)), nonce = randomBytes(16).toString('hex');
    panel.iconPath = new vscode.ThemeIcon('calendar') as unknown as vscode.Uri;
    web.options = { enableScripts: true, localResourceRoots: [dist] };
    panel.onDidDispose(() => { this.panel = undefined; this.styles.colours.report(); this.live = false; this.watched.forEach(s => s.dispose()); this.watched = []; this.watching = ''; });
    panel.onDidChangeViewState(() => { if (panel.visible && this.stale) this.soon(0); });
    web.onDidReceiveMessage(m => void this.receive(m).catch(e => { if (!(e instanceof core.OrgError)) console.error(e); this.post({ type: 'say', text: (e as Error).message }); void this.send(); }));
    web.html = `<!DOCTYPE html><html lang="en"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src ${web.cspSource} 'unsafe-inline'; font-src ${web.cspSource}; script-src 'nonce-${nonce}'">
<link rel="stylesheet" href="${at('webview.css')}"><link rel="stylesheet" href="${at('agenda.css')}"><style id="s-size"></style><style id="s-theme"></style><style id="s-user"></style></head><body class="agenda">
<header id="top"></header><main id="page" tabindex="-1"><section id="grid" aria-label="Clocked time"></section><section id="list" aria-label="Tasks"></section><section id="month" aria-label="Month"></section></main>
<div id="hint" hidden></div><span id="keys" aria-live="polite"></span><div id="toast" role="status" hidden></div>
<div id="ask" role="dialog" aria-labelledby="ask-title" hidden><label id="ask-title" for="ask-in"></label><input id="ask-in" type="text" autocomplete="off" spellcheck="false" role="combobox" aria-expanded="true" aria-controls="ask-list"><div id="ask-note"></div><div id="ask-list" role="listbox"></div></div>
<script nonce="${nonce}" src="${at('agenda.js')}"></script></body></html>`;
  }
  private look() { const s = this.rendered.look(), a = this.settings.config.agenda; this.post({ type: 'settings', settings: s, config: this.settings.config, span: a.span }); }
  private styling = 0;
  private async style() { if (!this.panel) return; const n = ++this.styling, s = await this.styles.get(); if (n !== this.styling) return; this.post({ type: 'style', theme: s.theme, user: s.user }); }

  /** Draw again shortly, unless the page is out of sight; then when it comes back. */
  private soon(ms = 250) { if (!this.panel) return; this.stale = true; clearTimeout(this.timer); if (this.panel.visible) this.timer = setTimeout(() => void this.send().catch(console.error), ms); }

  /** Files can be changed by other programs, such as a sync service or Emacs. */
  private watch(files: readonly OrgFile[]) {
    const dirs = [...new Set(files.map(f => path.dirname(f.path)))].sort(), key = dirs.join('\n'); if (key === this.watching) return;
    this.watching = key; this.watched.forEach(s => s.dispose());
    this.watched = dirs.map(d => { const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(d), '*.org')), again = () => this.soon(); w.onDidChange(again); w.onDidCreate(again); w.onDidDelete(again); return w; });
  }

  private async send() {
    const q = this.asked; if (!this.panel || !this.live || !q) return;
    this.stale = false;
    const found = await this.files.agenda(), config = this.settings.config, now = new Date(), today = core.dayKey(now), a = config.agenda; this.watch(found);
    const files = found.map(f => ({ path: f.path, name: path.basename(f.path), doc: f.doc }));
    const days = core.spanDays(q.span, q.day, a.weekStart), from = core.dayOf(days[0]), to = core.dayOf(core.addDays(days[days.length - 1], 1));
    const line = (file: number, n: number) => files[file].doc.lines[n];
    const raw = core.agendaItems(files, days, today, config).map(i => ({ ...i, text: line(i.file, i.line) }));
    const groups = core.groupItems(raw.filter(i => i.kind !== 'closed'), a.groups, files, today), closed = raw.filter(i => i.kind === 'closed'); if (closed.length) groups.push({ name: 'Finished', items: closed });
    // On the day grid, next to the clocked time: only deadlines with a time.
    const fixed = core.agendaItems(files, days, today, config, true).filter(i => i.kind === 'deadline' && i.start !== undefined).map(i => ({ ...i, text: line(i.file, i.line) }));
    const clocks = core.agendaClocks(files, from, to, now).map(c => ({ ...c, head: line(c.file, c.heading) }));
    // Time written as an active range with a time at both ends, such as an interruption: a block of its own, not clocked time.
    const ranges = core.agendaRanges(files, from, to);
    // The month, with its own sums, whatever the days shown above are.
    const cells = core.monthDays(q.month, a.weekStart), mFrom = core.dayOf(cells[0]), mTo = core.dayOf(core.addDays(cells[cells.length - 1], 1));
    const sums = new Map(cells.map(d => [d, files.map(() => 0)]));
    for (const c of core.agendaClocks(files, mFrom, mTo, now)) {
      const end = c.end ?? +now;
      for (let d = core.dayKey(new Date(Math.max(c.start, +mFrom))); ; d = core.addDays(d, 1)) {
        const z = +core.dayOf(d), next = +core.dayOf(core.addDays(d, 1)), s = sums.get(d); if (!s || z >= end) break;
        s[c.file] += Math.max(0, Math.min(end, next) - Math.max(c.start, z)) / 60000;
      }
    }
    // Only deadlines: meetings and dates that just put a task on the agenda would crowd it.
    const due = core.agendaItems(files, cells, today, config, true).filter(i => i.kind === 'deadline');
    let report: string[] = [], problem = files.length ? undefined : 'No agenda files are set. Add them to "agendaFiles" in the Org settings file.';
    try {
      const params = core.readParams(`:scope agenda ${a.clockReport}`); params.set(':tstart', { text: core.stamp(from, true, false) }); params.set(':tend', { text: core.stamp(to, true, false) });
      const t = core.clockTable(params, { now, doc: files[0]?.doc ?? new core.Doc([''], config), name: '', block: { start: 0 }, agenda: () => files, open: () => files[0] }); if (t.total > 0) report = t.lines.filter(l => core.isTable(l));
    } catch (e) { problem ??= `"clockReport" in the settings: ${(e as Error).message}`; }
    const open = files.flatMap((f, file) => f.doc.openClocks().map(o => ({ file, line: o.heading.line, text: f.doc.lines[o.heading.line], title: core.titleOf(o.heading), start: +o.clock.start }))).sort((x, y) => y.start - x.start)[0];
    this.post({
      type: 'data', today, days, month: q.month, files: files.map(f => ({ path: f.path, name: f.name })), clocks, fixed, ranges, report, problem, running: open, undo: this.undo[this.undo.length - 1]?.what,
      groups: groups.map(g => ({ name: g.name, items: g.items })), states: files.map(f => [...f.doc.settings.byName.values()].map(k => ({ name: k.name, key: k.key, done: k.done }))),
      cells: cells.map(day => ({ day, sums: sums.get(day), due: due.filter(i => i.day === day).map(i => ({ title: i.title, kind: i.kind, file: i.file, done: i.done })) })),
    });
  }

  private async receive(m: any) {
    switch (m.type) {
      case 'theme': this.styles.colours.report(m.id, m.look); return;
      case 'ready': this.live = true; this.look(); await this.style(); return;
      case 'get': this.asked = { span: m.span, day: m.day, month: m.month }; await this.send(); return;
      case 'command': vimState.inserting = true; await vscode.commands.executeCommand(m.command, ...(m.args === undefined ? [] : [m.args])); return;
      case 'open': await this.open(m.at, m.beside); return;
      case 'clockIn': { const d = await this.document(m.at); vimState.inserting = true; await this.clocks.in(d, m.at.line); break; }
      case 'todo': {
        const d = await this.document(m.at), doc = this.files.parse(d);
        // Finished late: ask when, with the backdated time filled in (m.when is set once asked), then for a note if the state wants one.
        if (m.when === undefined) { const back = core.backdate(doc, m.at.line, m.to, new Date()); if (back) { this.post({ type: 'when', at: m.at, to: m.to, back: { at: back.at.getTime(), why: back.why } }); return; } }
        if (m.note === undefined && core.wantsNote(doc, m.at.line, m.to)) { this.post({ type: 'note', at: m.at, to: m.to, when: m.when }); return; }
        const title = core.titleOf(doc.needHeading(m.at.line)); let text = `${title}: ${m.to ?? 'no state'}`;
        await this.change(d, doc => { const r = core.setTodo(doc, m.at.line, m.to, new Date(), m.note, m.when === undefined ? undefined : new Date(m.when)); if (r.repeated) text = `Done for now: ${title}`; return r.edits; }, text); this.post({ type: 'say', text }); await this.clocks.refresh(); break;
      }
      case 'plan': {
        const d = await this.document(m.at), title = core.titleOf(this.files.parse(d).needHeading(m.at.line)), verb = m.what === 'DEADLINE' ? 'due' : 'scheduled', text = m.when ? `${title}: ${verb} ${core.formatTimestamp({ ...m.when, active: true })}` : `${title}: not ${verb} any more`;
        await this.change(d, doc => core.setPlanning(doc, m.at.line, m.what, m.when ?? undefined), text); this.post({ type: 'say', text }); break;
      }
      case 'shift': { // one day earlier or later, whatever else the date says
        const d = await this.document(m.at), now = this.files.parse(d).planning(this.files.parse(d).needHeading(m.at.line))[m.what as 'DEADLINE']; if (!now) throw new core.OrgError('There is no such date any more');
        const when = core.shift(now, m.by, 'day'), text = `${core.titleOf(this.files.parse(d).needHeading(m.at.line))}: ${core.formatTimestamp(when)}`;
        await this.change(d, doc => core.setPlanning(doc, m.at.line, m.what, when), text); this.post({ type: 'say', text }); break;
      }
      case 'move': {
        const all = m.changes as (Place & { start: number; end?: number })[], when = (c: (typeof all)[number]) => ({ line: c.line, text: c.text, start: new Date(c.start), end: c.end === undefined ? undefined : new Date(c.end) }), byFile = new Map<string, typeof all>(); for (const c of all) byFile.set(c.path, [...(byFile.get(c.path) ?? []), c]);
        const docs = await Promise.all([...byFile].map(async ([p, list]) => ({ d: await this.document({ path: p, line: list[0].line, text: list[0].text }), list })));
        // Every file is checked before the first one is changed.
        for (const { d, list } of docs) core.moveClocks(this.files.parse(d), list.map(when));
        for (const { d, list } of docs) await this.change(d, doc => core.moveClocks(doc, list.map(when)), 'clock times', docs.length > 1 && d !== docs[0].d);
        if (all.some(c => c.end === undefined)) await this.clocks.refresh(); // the running clock started at another time
        break;
      }
      case 'undo': await this.takeBack(); break;
    }
    await this.send();
  }

  private async document(at: Place): Promise<vscode.TextDocument> {
    const d = await vscode.workspace.openTextDocument(vscode.Uri.file(at.path)); await this.rendered.flush(d);
    if (at.line >= d.lineCount || d.lineAt(at.line).text !== at.text) throw new core.OrgError('That file has just changed. Look again and repeat it');
    return d;
  }
  /** Change a file, remember how to take it back, and save it if it had no unsaved changes of its own. */
  private async change(d: vscode.TextDocument, f: (doc: core.Doc) => core.Edit[], what: string, joined = false) {
    const clean = !d.isDirty, before = d.getText().split(/\r?\n/), edits = f(this.files.parse(d)); if (!edits.length) return;
    vimState.inserting = true; await apply(d, d.version, edits);
    this.undo.push({ path: d.uri.fsPath, before, after: d.getText().split(/\r?\n/), what: joined ? '' : what }); if (this.undo.length > 100) this.undo.shift();
    if (clean && d.isDirty && this.settings.config.clock.save) await d.save();
  }
  private async takeBack() {
    for (;;) {
      const u = this.undo[this.undo.length - 1]; if (!u) throw new core.OrgError('Nothing more to undo here');
      const d = await vscode.workspace.openTextDocument(vscode.Uri.file(u.path)); await this.rendered.flush(d);
      if (d.getText().split(/\r?\n/).join('\n') !== u.after.join('\n')) { this.undo.length = 0; throw new core.OrgError(`${path.basename(u.path)} has changed since, so undo it there`); }
      let a = 0, z = 0; while (a < u.before.length && a < u.after.length && u.before[a] === u.after[a]) a++;
      while (z < u.before.length - a && z < u.after.length - a && u.before[u.before.length - 1 - z] === u.after[u.after.length - 1 - z]) z++;
      // From the end of the last line that stays to the start of the next one, so that whole lines come and go.
      const b = new core.Buffer(u.after); b.remove(a, u.after.length - a - z); b.insert(a, ...u.before.slice(a, u.before.length - z));
      const clean = !d.isDirty; vimState.inserting = true; await apply(d, d.version, b.edits()); if (clean && d.isDirty && this.settings.config.clock.save) await d.save();
      this.undo.pop(); if (u.what) { this.post({ type: 'say', text: `Taken back: ${u.what}` }); break; }
    }
    await this.clocks.refresh();
  }
  private async open(at: Place, beside: boolean) {
    // VS Code makes the second group when there is none.
    if (beside) await vscode.commands.executeCommand(this.panel?.viewColumn === 1 ? 'workbench.action.focusSecondEditorGroup' : 'workbench.action.focusFirstEditorGroup');
    let line = at.line; const f = await this.files.read(at.path);
    if (f && f.doc.lines[line] !== at.text) { const near = f.doc.lines.indexOf(at.text); if (near >= 0) line = near; }
    await this.rendered.show(at.path, line);
  }
}
