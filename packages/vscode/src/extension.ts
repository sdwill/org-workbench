import * as vscode from 'vscode';
import * as core from '../../core/src';
import { Agenda } from './agenda';
import { Capture, Refile } from './capture';
import { CapturePanel } from './capturePanel';
import { Clocks, say } from './clock';
import { apply, Files, hasVim, isOrg, vimState } from './files';
import { Folding } from './folding';
import { Bullets, Tokens } from './looks';
import { Python } from './python';
import { Rendered } from './rendered';
import { Runner } from './run';
import { Settings } from './settings';
import { Headlines } from './symbols';
import { Styles } from './styles';
import { newTable, tableLines, updateTable } from './tables';
import { Colours } from './theme';

/** A line that can fold: a heading, a drawer, a block. */
const FOLD_LINE = /^\*+[ \t]|^[ \t]*:[\w-]+:[ \t]*$|^[ \t]*#\+begin/i;

export function activate(context: vscode.ExtensionContext) {
  const settings = new Settings(context.asAbsolutePath('media/orgmode.jsonc'));
  const files = new Files(settings);
  const clocks = new Clocks(files, settings, context.globalState);
  const folding = new Folding(files, settings);
  context.subscriptions.push(settings, clocks, folding, new Tokens(files, settings), new Bullets(files));
  const colours = new Colours(context.asAbsolutePath('dist')), styles = new Styles(settings, colours, context.asAbsolutePath('media'));
  context.subscriptions.push(colours, styles);
  const headlines = new Headlines(files);
  context.subscriptions.push(headlines);

  /** The org command run before this one, for S-Tab, which goes on from where it was only when pressed again. */
  let previous = '', latest = '';
  const command = (id: string, f: (...args: never[]) => unknown) => context.subscriptions.push(vscode.commands.registerCommand(id, async (...args: never[]) => {
    previous = latest; latest = id;
    vimState.inserting = !!(args[0] as { insert?: boolean } | undefined)?.insert;
    try { await f(...args); } catch (e) {
      if (e instanceof core.OrgError) say(`$(info) ${e.message}`); else { console.error(e); void vscode.window.showErrorMessage(`Org: ${(e as Error).message}`); }
    }
  }));
  /** A command on the active org editor. */
  const edit = (id: string, f: (e: vscode.TextEditor, doc: core.Doc, line: number, arg: never) => unknown) => command(id, (arg: never) => {
    const e = vscode.window.activeTextEditor;
    if (rendered.active) { rendered.active.post({ type: 'run', id, arg }); return; } // the page does it itself
    if (!e || !isOrg(e.document)) throw new core.OrgError('Open an org file first');
    return f(e, files.parse(e.document), e.selection.active.line, arg);
  });
  const put = (e: vscode.TextEditor, edits: core.Edit[], version = e.document.version, to?: core.Pos, vimKey?: string) => apply(e.document, version, edits, to, vimKey);

  // ---- Clock -----------------------------------------------------------
  const clockCommands: Record<string, () => Promise<void>> = { 'org.clockOut': () => clocks.out(), 'org.clockCancel': () => clocks.cancel(), 'org.clockGoto': () => clocks.goto(), 'org.clockInLast': () => clocks.inLast(), 'org.clockToggleLast': () => clocks.toggle() };
  edit('org.clockIn', (e, _doc, line) => clocks.in(e.document, line));
  for (const [id, f] of Object.entries(clockCommands)) command(id, async () => { await rendered.flush(); await f(); });

  // ---- Clock tables ----------------------------------------------------
  const refreshTable = async (d: vscode.TextDocument, line: number) => { const version = d.version; await apply(d, version, await updateTable(files, d, line)); };
  const addTable = async (d: vscode.TextDocument, line: number) => { const version = d.version, t = await newTable(files, d, line, settings.config.clockTable); await apply(d, version, t.edits, { line: t.line, ch: 0 }); return t.line; };
  const refreshAll = async (d: vscode.TextDocument) => { const all = tableLines(files, d); for (const line of all) await refreshTable(d, line); return all.length; };
  edit('org.clockTable', async (e, doc, line) => { await (core.dynamicBlockAt(doc.lines, line) ? refreshTable : addTable)(e.document, line); });

  // ---- Source blocks ---------------------------------------------------
  const runner = new Runner(files, settings);
  context.subscriptions.push(runner);
  const python = new Python(files);
  context.subscriptions.push(python);
  /** What to send to Jupyter: the block at the line, or several, without those that aren't to be run (:eval no). */
  const cells = (doc: core.Doc, what: string, line: number): core.SrcBlock[] => {
    if (what === 'cell') {
      const b = core.srcBlockAt(doc, line);
      if (!b || !core.isPython(b)) throw new core.OrgError('No Python block here');
      if (!core.runnable(doc, [b]).length) throw new core.OrgError(b.code.trim() ? "This block isn't to be run (:eval no, or a COMMENT heading)" : 'This block is empty');
      return [b];
    }
    const h = what === 'cellsSubtree' ? doc.needHeading(line) : undefined;
    const all = core.runnable(doc, core.pythonBlocks(doc, h?.line, h?.treeEnd)).filter(b => what !== 'cellsAbove' || b.end < line);
    if (!all.length) throw new core.OrgError({ cellsAbove: 'No Python blocks above', cellsSubtree: 'No Python blocks under this heading' }[what] ?? 'No Python blocks in this file');
    return all;
  };
  const blockAction = async (what: string, d: vscode.TextDocument, line: number): Promise<void> => {
    switch (what) {
      case 'cell': case 'cells': case 'cellsAbove': case 'cellsSubtree': return python.run(d, cells(files.parse(d), what, line));
      case 'tangle': return python.tangle(d);
      // C-c C-c
      case 'here': {
        const b = core.srcBlockAt(files.parse(d), line);
        return b && core.isPython(b) && settings.config.run.python === 'jupyter' && Python.jupyter ? blockAction('cell', d, line) : runner.block(d, line);
      }
      case 'run': return runner.block(d, line);
      case 'all': return runner.all(d);
      case 'subtree': return runner.all(d, line);
      case 'clear': return runner.clear(d, line);
      case 'pick': return runner.pick(d, line);
    }
  };
  for (const [id, what] of [['org.runCell', 'cell'], ['org.runCells', 'cells'], ['org.runCellsAbove', 'cellsAbove'], ['org.runCellsSubtree', 'cellsSubtree'], ['org.tangle', 'tangle'], ['org.runBlock', 'run'], ['org.runAllBlocks', 'all'], ['org.runSubtreeBlocks', 'subtree'], ['org.clearResults', 'clear'], ['org.pickInterpreter', 'pick']] as const) {
    edit(id, (e, _doc, line) => blockAction(what, e.document, line));
  }
  edit('org.runCellNext', async (e, doc, line) => {
    const sent = blockAction('cell', e.document, line), next = core.pythonBlocks(doc, line + 1)[0];
    if (next) { const to = new vscode.Position(Math.min(next.start + 1, next.end), 0); await vscode.commands.executeCommand('editor.unfold', { selectionLines: [to.line], direction: 'up', levels: 20 }); e.selection = new vscode.Selection(to, to); e.revealRange(new vscode.Range(next.start, 0, next.end, 0), vscode.TextEditorRevealType.InCenterIfOutsideViewport); }
    await sent;
  });
  command('org.stopBlocks', () => runner.stop());

  // ---- Capture and refile ----------------------------------------------
  const capture = new Capture(files, settings, clocks, (file, line) => rendered.show(file, line), context.globalState, context.workspaceState);
  const refile = new Refile(files, settings, clocks, capture, context.globalState);
  context.subscriptions.push(capture);
  command('org.capture', async () => { await rendered.flush(); await capture.start(); });
  command('org.captureFinish', () => capture.finish());
  command('org.captureAbort', () => capture.abort());
  const refileHow = { 'org.refile': 'pick', 'org.refileInFile': 'file', 'org.refileToClock': 'clock', 'org.refileToLast': 'last' } as const;
  for (const [id, how] of Object.entries(refileHow)) edit(id, (e, _doc, line) => refile.run(how, e.document, line));

  // ---- The rendered view -----------------------------------------------
  const rendered: Rendered = new Rendered(context, files, settings, styles, {
    clock: async (id, d, line) => { vimState.inserting = true; await (id === 'org.clockIn' ? clocks.in(d, line) : clockCommands[id]()); },
    table: async (what, d, line) => { vimState.inserting = true; if (what === 'insert') return addTable(d, line); if (what === 'all') return refreshAll(d); await refreshTable(d, line); return undefined; },
    headlines: () => headlines.all(),
    block: async (what, d, line) => { vimState.inserting = true; await blockAction(what, d, line); },
    python: async (op, d, m) => {
      const p = { line: m.line, ch: m.ch };
      if (op === 'complete') return python.complete(d, p, m.trigger);
      if (op === 'describe') return python.describe(d, m.from, m.to, m.label);
      if (op === 'hover') return python.hover(d, p);
      if (op === 'signature') return python.signature(d, p);
      const l = op === 'definition' ? (await python.definitions(d, p))?.[0] : undefined; if (!l) return undefined;
      if (l.uri.toString() === d.uri.toString()) return { line: l.range.start.line, ch: l.range.start.character };
      await vscode.window.showTextDocument(l.uri, { selection: new vscode.Range(l.range.start, l.range.start) }); return {};
    },
    refile: async (how, d, line) => { vimState.inserting = true; await refile.run(how, d, line); },
  });
  context.subscriptions.push(rendered);
  const capturePanel = new CapturePanel(rendered);
  context.subscriptions.push(capturePanel);
  capture.panel = capturePanel;
  clocks.rendered = (file, line) => rendered.reveal(file, line);
  const agenda = new Agenda(context, files, settings, styles, clocks, rendered);
  context.subscriptions.push(agenda);
  command('org.agenda', () => agenda.show());
  command('org.agendaSnap', (at?: { piece?: string }) => { if (at?.piece) agenda.snap(at.piece); });
  command('org.editStylesheet', () => styles.edit());
  command('org.showDefaultStylesheet', () => styles.showDefault());
  command('org.toggleRendered', () => rendered.toggle());
  command('org.openRendered', () => rendered.toggle());
  command('org.openText', () => rendered.toggle());
  command('org.renderedByDefault', () => rendered.toggleDefault());
  command('org.toggleLineNumbers', () => rendered.cycleLineNumbers());
  command('org.toggleGitGutter', () => rendered.toggleGit());

  edit('org.updateTables', async e => { const n = await refreshAll(e.document); say(n === 1 ? '1 clock table updated' : `${n} clock tables updated`); });

  // ---- C-c C-c ---------------------------------------------------------
  edit('org.ctrlCCtrlC', async (e, doc, line) => {
    const text = doc.lines[line];
    if (core.dynamicBlockAt(doc.lines, line)) { await refreshTable(e.document, line); say('Clock table updated'); return; }
    if (core.srcBlockAt(doc, line)) return blockAction('here', e.document, line);
    if (/^[ \t]*CLOCK:/.test(text)) { await replaceLine(e, line, core.resumLine(text)); return; }
    if (core.isCheckbox(text)) return put(e, core.toggleCheckbox(doc, line));
    if (core.isTable(text)) return put(e, core.alignTable(doc.lines, line));
    const h = doc.headingAt(line);
    if (h?.line === line) return setTags(e, doc, line);
    throw new core.OrgError('Nothing to update here');
  });
  const setTags = async (e: vscode.TextEditor, doc: core.Doc, line: number) => {
    const h = doc.needHeading(line), version = e.document.version;
    const s = await vscode.window.showInputBox({ title: `Tags: ${core.plainTitle(h)}`, value: h.tags.join(' '), prompt: 'Separate tags with spaces. Letters, digits, _ @ # and % are allowed' });
    if (s !== undefined) await put(e, core.setTags(files.parse(e.document), line, s.split(/[\s:]+/).filter(Boolean)), version);
  };
  edit('org.tags', setTags);
  const replaceLine = async (e: vscode.TextEditor, line: number, text: string) => {
    const was = e.document.lineAt(line).text;
    if (text === was) return;
    const b = new core.Buffer(files.parse(e.document).lines);
    b.set(line, text);
    const at = e.selection.active;
    await put(e, b.edits(), e.document.version, { line: at.line, ch: Math.min(at.character, text.length) });
  };

  // ---- TODO states -----------------------------------------------------
  const setState = async (e: vscode.TextEditor, doc: core.Doc, line: number, to: string | undefined) => {
    const version = e.document.version, now = new Date();
    let when = now;
    const back = core.backdate(doc, line, to, now);
    if (back) {
      const value = core.whenText(back.at);
      const read = (s: string) => core.readWhen(s, new Date(), back.at);
      const answer = await vscode.window.showInputBox({
        title: `${to} at ${value}, ${core.backdateReason(back)}?`, value, prompt: 'Enter keeps it. "now" for the current time, or another: 14:30, -1d 9:00',
        validateInput: s => { const t = read(s); return t ? { message: `${to} at ${core.whenText(t)}`, severity: vscode.InputBoxValidationSeverity.Info } : "Can't read that time yet"; },
      });
      if (answer === undefined) return;
      when = read(answer)!;
    }
    let note: string | undefined;
    if (core.wantsNote(doc, line, to)) {
      note = await vscode.window.showInputBox({ title: `Note for ${to}`, prompt: 'Leave empty for none' });
      if (note === undefined) return;
    }
    const r = core.setTodo(doc, line, to, new Date(), note, when);
    await put(e, r.edits, version);
    if (r.clockedOut) await clocks.refresh();
    if (r.repeated) {
      const now = files.parse(e.document), p = now.planning(now.headingAt(line)!);
      const next = p.SCHEDULED ?? p.DEADLINE;
      say(`Done for now${next ? `. Next: ${core.formatTimestamp(next)}` : ''}`);
    } else if (r.clockedOut) say(`${to}. Clock stopped`);
  };
  const pickState = (doc: core.Doc, line: number) => new Promise<string | undefined | null>(resolve => {
    const q = vscode.window.createQuickPick<vscode.QuickPickItem & { to?: string; key?: string }>();
    const states = [...doc.settings.byName.values()];
    q.title = core.plainTitle(doc.needHeading(line)) || 'TODO state';
    q.placeholder = 'Press a key, or Space for no state';
    q.items = [...states.map(k => ({ label: k.name, description: k.key ?? '', to: k.name, key: k.key, alwaysShow: true })), { label: 'No state', description: 'Space', key: ' ', alwaysShow: true }];
    let answer: string | undefined | null = null;
    const take = (i: { to?: string }) => { answer = i.to; q.hide(); };
    q.onDidChangeValue(v => { const i = q.items.find(x => x.key === v); if (i) take(i); });
    q.onDidAccept(() => { if (q.activeItems[0]) take(q.activeItems[0]); });
    q.onDidHide(() => { q.dispose(); resolve(answer); });
    q.show();
  });
  edit('org.todo', async (e, doc, line) => {
    const to = await pickState(doc, line);
    if (to !== null) await setState(e, files.parse(e.document), line, to);
  });
  edit('org.todoKey', async (e, doc, line, arg: string | { key: string }) => {
    const key = typeof arg === 'string' ? arg : arg.key;
    if (key === ' ') return setState(e, doc, line, undefined);
    const k = [...doc.settings.byName.values()].find(x => x.key === key);
    if (!k) throw new core.OrgError(`No TODO state uses the key "${key}"`);
    return setState(e, doc, line, k.name);
  });

  // ---- Dates -----------------------------------------------------------
  const askDate = async (title: string, current?: core.Timestamp, canRemove = false): Promise<core.Timestamp | null | undefined> => {
    const now = new Date();
    const none = (s: string) => canRemove && /^(none|-{2,}|x)$/i.test(s.trim());
    const read = (s: string) => core.readDate(s, now, current);
    const s = await vscode.window.showInputBox({
      title, placeHolder: 'fri, +3d, 12-24, sep 15, tue 14:00…', prompt: canRemove && current ? 'Type "none" to remove the date' : 'Enter for today',
      value: '', validateInput: v => {
        if (none(v)) return { message: 'Remove the date', severity: vscode.InputBoxValidationSeverity.Info };
        const t = read(v);
        return t ? { message: core.formatTimestamp({ ...t, active: true }), severity: vscode.InputBoxValidationSeverity.Info } : { message: "Can't read that date yet", severity: vscode.InputBoxValidationSeverity.Error };
      },
    });
    if (s === undefined) return undefined;
    return none(s) ? null : read(s);
  };
  const plan = (id: string, what: 'SCHEDULED' | 'DEADLINE', verb: string) => edit(id, async (e, doc, line) => {
    const h = doc.needHeading(line), version = e.document.version;
    const current = doc.planning(h)[what];
    const t = await askDate(`${verb}: ${core.plainTitle(h)}`, current, true);
    if (t === undefined) return;
    await put(e, core.setPlanning(files.parse(e.document), line, what, t ?? undefined), version);
    say(t ? `${verb} ${core.formatTimestamp({ ...t, active: true })}` : current ? 'Date removed' : 'There was no date to remove');
  });
  plan('org.schedule', 'SCHEDULED', 'Schedule');
  plan('org.deadline', 'DEADLINE', 'Deadline');

  const insert = async (e: vscode.TextEditor, text: string) => {
    const at = e.selection.active, vim = !vimState.inserting && (await hasVim());
    const l = e.document.lineAt(at.line).text;
    // In normal mode the cursor sits on a character; insert after it, as Emacs does with evil.
    const ch = vim && l.length > 0 && at.character === l.length - 1 ? l.length : at.character;
    await put(e, [{ start: { line: at.line, ch }, end: { line: at.line, ch }, text }], e.document.version, { line: at.line, ch: ch + text.length - (vim ? 1 : 0) });
  };
  const stampAt = (id: string, active: boolean) => edit(id, async (e, _doc, line) => {
    const text = e.document.lineAt(line).text;
    const there = core.timestampsIn(text).find(f => e.selection.active.character >= f.start && e.selection.active.character < f.end);
    const t = await askDate(there ? 'Change timestamp' : active ? 'Timestamp' : 'Inactive timestamp', there?.stamp);
    if (!t) return;
    if (there) return replaceLine(e, line, core.resumLine(text.slice(0, there.start) + core.formatTimestamp({ ...t, active, cookies: there.stamp.cookies }) + text.slice(there.end)));
    await insert(e, core.formatTimestamp({ ...t, active }));
  });
  stampAt('org.timestamp', true);
  stampAt('org.timestampInactive', false);
  edit('org.timestampNow', e => insert(e, core.stamp(new Date(), false, true)));

  const nudge = async (e: vscode.TextEditor, line: number, f: (text: string, ch: number) => string | undefined) => {
    const text = f(e.document.lineAt(line).text, e.selection.active.character);
    if (text === undefined) return false;
    await replaceLine(e, line, core.resumLine(text));
    return true;
  };
  const byDay = (n: 1 | -1) => (text: string, ch: number) => {
    const f = core.timestampsIn(text).find(x => ch >= x.start && ch < x.end);
    return f && text.slice(0, f.start) + core.formatTimestamp(core.shift(f.stamp, n, 'day')) + text.slice(f.end);
  };
  edit('org.up', (e, _d, line) => nudge(e, line, (t, ch) => core.nudgeLine(t, ch, true)));
  edit('org.down', (e, _d, line) => nudge(e, line, (t, ch) => core.nudgeLine(t, ch, false)));
  for (const [id, n] of [['org.right', 1], ['org.left', -1]] as const) {
    edit(id, async (e, doc, line) => { if (!(await nudge(e, line, byDay(n)))) await setState(e, doc, line, core.neighbour(doc, line, n)); });
  }

  // ---- Outline ---------------------------------------------------------
  edit('org.toggleCheckbox', (e, doc, line) => put(e, core.toggleCheckbox(doc, line)));
  const spaced = (n: number) => (n ? `${n === 1 ? '1 blank line' : `${n} blank lines`} added before headings` : 'Every heading has a blank line before it already');
  edit('org.spaceHeadings', async (e, doc) => { const r = core.spaceHeadings(doc); await put(e, r.edits); say(spaced(r.count)); });
  for (const [id, n, all] of [['org.promoteSubtree', -1, true], ['org.demoteSubtree', 1, true], ['org.promote', -1, false], ['org.demote', 1, false]] as const) {
    edit(id, (e, doc, line) => put(e, core.shiftSubtree(doc, line, n, all)));
  }
  for (const [id, n] of [['org.moveSubtreeUp', -1], ['org.moveSubtreeDown', 1]] as const) {
    edit(id, async (e, doc, line) => {
      const from = doc.needHeading(line).line, ch = e.selection.active.character;
      const r = core.moveSubtree(doc, line, n);
      await put(e, r.edits, e.document.version, { line: r.line + (line - from), ch });
    });
  }
  for (const [id, above] of [['org.insertHeadingBelow', false], ['org.insertHeadingAbove', true]] as const) {
    edit(id, async (e, doc, line) => {
      const r = core.insertItem(doc, line, above) ?? core.insertHeading(doc, line, above);
      // Start typing the title at once: A puts Vim in insert mode at the end of the line.
      await put(e, r.edits, e.document.version, { line: r.line, ch: r.ch }, 'A');
    });
  }
  // >> and <<: a folded heading takes what is hidden under it along, as Vim does with a closed fold.
  for (const [id, n] of [['org.shiftLeft', -1], ['org.shiftRight', 1]] as const) {
    edit(id, async (e, doc, line) => put(e, core.shiftSubtree(doc, line, n, (await folding.hiddenTo(e, line)) !== undefined)));
  }

  // ---- Copying and deleting folded text ----------------------------------
  // A line that hides others stands for all of them, as in Vim. VSCodeVim counts lines of the file, so it is
  // given the real number: yy on a heading with 7 hidden lines becomes 8yy.
  const vimKeys = (...after: string[]) => vscode.commands.executeCommand('vim.remap', { after });
  const many = (op: string, lines: number) => [...String(lines), op, op];
  edit('org.vimFold', async (e, _doc, line, arg: { op: string; next: string }) => {
    const end = arg.next === arg.op ? await folding.hiddenTo(e, line) : undefined;
    await vimKeys(...(end === undefined ? [arg.op, arg.next] : many(arg.op, end - line + 1)));
  });
  edit('org.vimFoldVisual', async (e, _doc, _line, arg: { op: string }) => {
    const from = e.selection.start.line, to = e.selection.end.line;
    const end = await folding.hiddenTo(e, to);
    if (end === undefined) await vimKeys(arg.op);
    else await vimKeys('<Esc>', ...String(from + 1), 'G', ...many(arg.op === 'y' ? 'y' : 'd', end - from + 1));
  });
  edit('org.copy', async e => {
    const s = e.selection, whole = s.isEmpty || s.end.character >= e.document.lineAt(s.end.line).text.length;
    const end = whole ? await folding.hiddenTo(e, s.end.line) : undefined;
    if (end === undefined) return vscode.commands.executeCommand((await hasVim()) && vscode.workspace.getConfiguration('vim').get('overrideCopy') !== false ? 'extension.vim_cmd+c' : 'editor.action.clipboardCopyAction');
    const from = s.isEmpty ? new vscode.Position(s.start.line, 0) : s.start;
    await vscode.env.clipboard.writeText(e.document.getText(new vscode.Range(from, new vscode.Position(end, e.document.lineAt(end).text.length))) + '\n');
    say(`${end - from.line + 1} lines copied`);
  });
  edit('org.enter', async (e, doc, line) => {
    if (core.isEmptyItem(doc.lines[line])) await put(e, core.clearItem(doc, line), e.document.version, { line, ch: 0 });
    else await vscode.commands.executeCommand('type', { text: '\n' }); // typed text since the key was chosen
  });
  for (const [id, to, select] of [['org.halfPageDown', 'down', false], ['org.halfPageUp', 'up', false]] as const) edit(id, e => folding.halfPage(e, to, select));
  edit('org.cycle', e => folding.cycle(e));
  // S-Tab goes on from where it was only when nothing came between: no other org command, no cursor move, no edit.
  let cycling = false;
  context.subscriptions.push(vscode.window.onDidChangeTextEditorSelection(() => { cycling = false; }), vscode.workspace.onDidChangeTextDocument(e => { if (e.contentChanges.length) cycling = false; }));
  // S-Tab in visual mode with no heading selected comes here by way of org.promoteHeadings; one that promoted edited the file.
  const globalCycle = async (e: vscode.TextEditor) => { const again = /^org\.(globalCycle|promoteHeadings)$/.test(previous) && cycling; await folding.global(e, again); await new Promise(done => setTimeout(done, 50)); cycling = true; };
  edit('org.globalCycle', globalCycle);
  // Tab and S-Tab, > and < in visual mode: every heading the selection touches, as org does with a region. A folded heading
  // on the last line takes what it hides along. With no heading there, the keys do what they do without org: Tab folds or
  // indents, S-Tab cycles the whole file, and > and < go to Vim, with any count it is holding. On headings a count is
  // dropped, as evil-org does: one level a press.
  const tab = (e: vscode.TextEditor) => (FOLD_LINE.test(e.document.lineAt(e.selection.active.line).text) ? folding.cycle(e) : vscode.commands.executeCommand('tab'));
  const vimKey = (key: string) => () => vscode.commands.executeCommand('vim.remap', { after: [key] });
  for (const [id, n, otherwise] of [['org.promoteHeadings', -1, globalCycle], ['org.demoteHeadings', 1, tab], ['org.promoteHeadingsOrOutdent', -1, vimKey('<')], ['org.demoteHeadingsOrIndent', 1, vimKey('>')]] as const) {
    edit(id, async (e, doc) => {
      const s = e.selection, from = s.start.line, last = s.end.character === 0 && s.end.line > from ? s.end.line - 1 : s.end.line;
      const edits = core.shiftHeadings(doc, from, (await folding.hiddenTo(e, last)) ?? last, n);
      if (!edits) return otherwise(e);
      // Vim stays in visual mode with the same lines selected, so the key can be pressed again. Esc ends the undo step and,
      // pressed twice, drops a count Vim was holding; gv selects the lines again.
      await apply(e.document, e.document.version, edits, undefined, null);
      if (await hasVim()) await vscode.commands.executeCommand('vim.remap', { after: ['<Esc>', '<Esc>', 'g', 'v'] });
    });
  }

  // ---- Setup -----------------------------------------------------------
  command('org.openSettings', () => settings.open());
  command('org.showKeys', async () => {
    const rows = context.extension.packageJSON.orgKeys as { keys: string; title: string; command: string }[];
    const p = await vscode.window.showQuickPick(rows.map(r => ({ label: r.keys, description: r.title, command: r.command })), { title: 'Org keys', matchOnDescription: true, placeHolder: 'Type to search; Enter runs the command' });
    if (p) await vscode.commands.executeCommand(p.command);
  });
  command('org.diagnostics', async () => {
    const e = vscode.window.activeTextEditor, c = vscode.workspace.getConfiguration(undefined, e?.document);
    const keys = ['org.indent', 'org.prettyBullets', 'editor.wordWrap', 'editor.wrappingIndent', 'editor.wrappingStrategy', 'editor.scrollbar.verticalScrollbarSize', 'editor.minimap.enabled', 'editor.fontFamily', 'editor.fontSize', 'editor.fontLigatures', 'editor.letterSpacing', 'editor.experimentalGpuAcceleration', 'editor.accessibilitySupport', 'workbench.colorTheme', 'vim.foldfix', 'vim.overrideCopy', 'vim.useSystemClipboard'];
    const text = [`Org Workbench ${version}, ${vscode.env.appName} ${vscode.version}, ${process.platform}`, `Language of the file: ${e?.document.languageId ?? 'none open'}`,
      ...keys.map(k => `${k}: ${JSON.stringify(c.get(k))}`),
      'Vim and org extensions: ' + vscode.extensions.all.filter(x => !x.packageJSON.isBuiltin && /vim|org/i.test(x.id.split('.')[1])).map(x => `${x.id} ${x.packageJSON.version}`).join(', ')].join('\n');
    await vscode.env.clipboard.writeText(text);
    void vscode.window.showInformationMessage('Copied. It lists versions and settings, and nothing from your notes.');
  });
  command('org.setUpVim', () => setUpVim(true));
  const setUpVim = async (asked: boolean) => {
    const c = vscode.workspace.getConfiguration('vim');
    if (!(await hasVim())) {
      if (asked) void vscode.window.showInformationMessage('Install the VSCodeVim extension (vscodevim.vim) first; the Doom keys need it.');
      return;
    }
    if (c.get('foldfix') === true) { if (asked) say('VSCodeVim is already set up'); return; }
    if (!asked && context.globalState.get('org.vimAsked')) return;
    await context.globalState.update('org.vimAsked', true);
    const x = await vscode.window.showInformationMessage('Let j and k step over folded headings instead of opening them? This turns on "vim.foldfix" in your VS Code settings.', 'Turn on', 'Not now');
    if (x === 'Turn on') await c.update('foldfix', true, vscode.ConfigurationTarget.Global);
  };

  // Context for the keys that only act on some lines.
  const was: Record<string, boolean> = {};
  const set = (key: string, value: boolean) => { if (was[key] !== value) { was[key] = value; void vscode.commands.executeCommand('setContext', key, value); } };
  const context_ = (e: vscode.TextEditor | undefined) => {
    if (!e || !isOrg(e.document)) return;
    const { line, character } = e.selection.active;
    const text = e.document.lineAt(line).text;
    set('org.onHeading', /^\*+[ \t]/.test(text));
    set('org.onFold', FOLD_LINE.test(text));
    set('org.onClosed', FOLD_LINE.test(text) && folding.maybeClosed(e, line));
    { const b = core.srcBlockAt(files.parse(e.document), line); set('org.onPython', !!b && line >= b.first && line <= b.end && core.isPython(b)); }
    set('org.onCheckbox', core.isCheckbox(text));
    set('org.onEmptyItem', core.isEmptyItem(text));
    set('org.onTimestamp', core.timestampsIn(text).some(f => character >= f.start && character < f.end));
  };
  context.subscriptions.push(
    vscode.window.onDidChangeTextEditorSelection(e => context_(e.textEditor)),
    vscode.window.onDidChangeTextEditorVisibleRanges(e => { if (e.textEditor === vscode.window.activeTextEditor) context_(e.textEditor); }), // folding shows up here
    vscode.window.onDidChangeActiveTextEditor(e => { context_(e); if (e && isOrg(e.document)) void firstRun(); }),
    vscode.workspace.onDidChangeTextDocument(e => { if (e.document === vscode.window.activeTextEditor?.document) context_(vscode.window.activeTextEditor); }));
  context_(vscode.window.activeTextEditor);

  const version = context.extension.packageJSON.version as string;
  const firstRun = async () => {
    if (context.globalState.get('org.version') !== version) {
      await context.globalState.update('org.version', version);
      void vscode.window.showInformationMessage(`Org Workbench ${version} is running.`);
    }
    if (!settings.exists && !context.globalState.get('org.settingsAsked')) {
      await context.globalState.update('org.settingsAsked', true);
      const x = await vscode.window.showInformationMessage('Org Workbench has no settings file yet, so it uses plain TODO and DONE. Create one?', 'Create', 'Not now');
      if (x) await settings.open();
    }
    await setUpVim(false);
    await warnOfTwoVims();
  };
  let warned = false;
  const warnOfTwoVims = async () => {
    const other = 'asvetliakov.vscode-neovim';
    if (warned || !vscode.extensions.getExtension(other) || !(await hasVim())) return; // an extension that is turned off isn't found
    warned = true;
    const x = await vscode.window.showWarningMessage('VSCodeVim and VSCode Neovim are both turned on. They compete for the cursor and the selection, which can break visual mode. Org Workbench needs VSCodeVim.', 'Show VSCode Neovim');
    if (x) await vscode.commands.executeCommand('workbench.extensions.search', `@id:${other}`);
  };
  if (isOrg(vscode.window.activeTextEditor?.document)) void firstRun();

  return { files, clocks, settings, rendered, capture, refile }; // used by the tests
}
export function deactivate() {}
