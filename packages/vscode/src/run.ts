import * as vscode from 'vscode';
import { spawn } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import * as fs from 'node:fs/promises';
import * as os from 'node:os';
import * as path from 'node:path';
import * as core from '../../core/src';
import { say } from './clock';
import { apply, Files } from './files';
import { expand, Settings } from './settings';

/** Output kept from one block. More than this is cut off. */
const MAX_OUTPUT = 2_000_000;

/** Runs `:results value` for Python: the code, then the value of its last line if that is an expression, as Jupyter shows it. */
const PYTHON_VALUE = String.raw`import ast, os, sys
p = os.environ['ORG_CODE']
tree = ast.parse(open(p, encoding='utf-8').read(), p)
last = ast.Expression(tree.body.pop().value) if tree.body and isinstance(tree.body[-1], ast.Expr) else None
g = {'__name__': '__main__', '__file__': p, '__builtins__': __builtins__}
sys.argv = [p] + sys.argv[1:]
exec(compile(tree, p, 'exec'), g)
v = eval(compile(last, p, 'eval'), g) if last is not None else None
if v is not None:
    table = os.environ.get('ORG_TABLE')
    if table and hasattr(v, 'to_csv'): text = v.to_csv(sep='\t')
    elif table and isinstance(v, (list, tuple)) and all(isinstance(r, (list, tuple)) for r in v): text = '\n'.join('\t'.join(str(c) for c in r) for r in v)
    elif isinstance(v, str): text = v
    else: text = repr(v)
    sys.stdout.flush()
    sys.stdout.write(os.environ['ORG_MARK'] + text)
`;

interface Job { key: string; label: string; stop(): void }

/** Source blocks run as separate programs, with their output written under #+RESULTS:. */
export class Runner implements vscode.Disposable {
  private readonly jobs = new Set<Job>();
  private readonly bar = vscode.window.createStatusBarItem(vscode.StatusBarAlignment.Left, 50);
  private readonly log = vscode.window.createOutputChannel('Org Code Blocks');
  private stopping = false;

  constructor(private readonly files: Files, private readonly settings: Settings) {
    this.bar.command = 'org.stopBlocks';
  }
  dispose() { this.stop(); this.bar.dispose(); this.log.dispose(); }

  /** Stop every block that is running, and any "run all" in progress. */
  stop() {
    if (!this.jobs.size) { say('No code is running'); return; }
    this.stopping = true;
    for (const j of this.jobs) j.stop();
  }

  private show() {
    const n = this.jobs.size;
    if (!n) { this.bar.hide(); return; }
    const first = [...this.jobs][0];
    this.bar.text = `$(sync~spin) ${n === 1 ? first.label : `${n} blocks`}`;
    this.bar.tooltip = 'Running. Click to stop';
    this.bar.show();
  }

  /** C-c C-c on a block or its results. */
  async block(d: vscode.TextDocument, line: number): Promise<void> {
    this.stopping = false;
    const plan = core.planRun(this.files.parse(d), line, this.settings.config.run);
    if (/^(no|never)/.test(plan.args.eval ?? '')) throw new core.OrgError(`This block has :eval ${plan.args.eval}`);
    await this.execute(d, plan, true);
  }

  /** Every block in the file, or under the heading at `line`, one after another. */
  async all(d: vscode.TextDocument, line?: number): Promise<void> {
    this.stopping = false;
    let doc = this.files.parse(d);
    const h = line === undefined ? undefined : doc.headingAt(line);
    if (line !== undefined && !h) throw new core.OrgError('Not under a heading');
    const todo = core.srcBlocks(doc, h?.line ?? 0, h?.treeEnd ?? doc.end);
    if (!todo.length) throw new core.OrgError(h ? 'No source blocks under this heading' : 'No source blocks in this file');
    let n = 0;
    for (const was of todo) {
      if (this.stopping) break;
      doc = this.files.parse(d);
      const b = core.findAgain(doc, was);
      if (!b) continue; // changed or deleted meanwhile
      const plan = core.planBlock(doc, b, this.settings.config.run);
      if (/^(no|never)/.test(plan.args.eval ?? '')) continue;
      if (!(await this.execute(d, plan, false))) break;
      n++;
    }
    say(this.stopping ? `Stopped after ${n} of ${todo.length} blocks` : `${n} ${n === 1 ? 'block' : 'blocks'} run`);
  }

  /** C-c C-v k: take away a block's results. */
  async clear(d: vscode.TextDocument, line: number): Promise<void> {
    const doc = this.files.parse(d), b = core.srcBlockAt(doc, line);
    if (!b) throw new core.OrgError('No source block here');
    if (!b.results) throw new core.OrgError('This block has no results');
    await apply(d, d.version, core.setResults(doc, b, null));
  }

  /** Run one block. False when it failed in a way that should stop a run of several. */
  private async execute(d: vscode.TextDocument, plan: core.RunPlan, alone: boolean): Promise<boolean> {
    if (!vscode.workspace.isTrusted) throw new core.OrgError('Code blocks only run in a trusted workspace');
    const key = `${d.uri}\n${plan.block.header}\n${plan.block.code}`;
    if ([...this.jobs].some(j => j.key === key)) throw new core.OrgError('This block is already running. Click the status bar to stop it');
    const here = d.uri.scheme === 'file' ? path.dirname(d.uri.fsPath) : os.homedir();
    const dir = plan.args.dir ? path.resolve(here, expand(plan.args.dir)) : here;
    try { if (!(await fs.stat(dir)).isDirectory()) throw new Error(); } catch { throw new core.OrgError(`There's no folder ${dir} for :dir`); }
    const command = await this.program(plan, here);

    const temp = await fs.mkdtemp(path.join(os.tmpdir(), 'org-run-'));
    const code = path.join(temp, `${plan.block.name?.replace(/[^\w.-]+/g, '_') || 'block'}.${plan.extension}`);
    await fs.writeFile(code, plan.block.code + '\n');
    const mark = `\u001e${randomBytes(6).toString('hex')}\u001e`;
    const value = plan.results.has('value');
    let file = code;
    if (value) {
      if (plan.language !== 'python') throw new core.OrgError(`:results value only works for Python. Print what you want to see, which :results output (the default) shows`);
      file = path.join(temp, 'org-value.py');
      await fs.writeFile(file, PYTHON_VALUE);
    }
    const words = command.some(w => w.includes('{file}')) ? command.map(w => w.split('{file}').join(file)) : [...command, file];
    words.push(...core.splitCommand(plan.args.cmdline ?? ''));

    const env: NodeJS.ProcessEnv = { ...process.env, ORG_CODE: code, ORG_MARK: mark, ...(plan.results.has('table') ? { ORG_TABLE: '1' } : {}) };
    if (plan.language === 'python') {
      Object.assign(env, { PYTHONUNBUFFERED: '1', PYTHONIOENCODING: 'utf-8', PYTHONPATH: [dir, process.env.PYTHONPATH].filter(Boolean).join(path.delimiter) });
      env.MPLBACKEND ??= 'Agg'; // a plot window would keep the block running
    }
    const timeout = Number(plan.args.timeout ?? this.settings.config.run.timeout) || 0;
    const label = `${plan.block.name ?? plan.block.language} block`;
    this.log.appendLine(`[${new Date().toLocaleTimeString()}] ${path.basename(d.uri.fsPath)}:${plan.block.start + 1} in ${dir}: ${words.map(w => (/\s/.test(w) ? JSON.stringify(w) : w)).join(' ')}`);

    const started = Date.now();
    let out = '', cut = false, why = '';
    const result = await new Promise<{ code: number | null; error?: Error }>(done => {
      const child = spawn(words[0], words.slice(1), { cwd: dir, env, stdio: ['ignore', 'pipe', 'pipe'], detached: process.platform !== 'win32' });
      const kill = (signal: NodeJS.Signals) => { try { if (child.pid && process.platform !== 'win32') process.kill(-child.pid, signal); else child.kill(signal); } catch { /* gone already */ } };
      const job: Job = { key, label, stop: () => { why ||= 'Stopped'; kill('SIGTERM'); setTimeout(() => kill('SIGKILL'), 2000); } };
      this.jobs.add(job); this.show();
      const timer = timeout > 0 ? setTimeout(() => { why = `Stopped after ${timeout} s`; job.stop(); }, timeout * 1000) : undefined;
      const take = (b: Buffer) => { if (out.length < MAX_OUTPUT) out += b.toString('utf8'); else cut = true; };
      child.stdout.on('data', take); child.stderr.on('data', take);
      const end = (r: { code: number | null; error?: Error }) => { clearTimeout(timer); this.jobs.delete(job); this.show(); done(r); };
      child.on('error', error => end({ code: null, error }));
      child.on('close', code => end({ code }));
    });
    void fs.rm(temp, { recursive: true, force: true });

    if (result.error) {
      const e = result.error as NodeJS.ErrnoException;
      throw new core.OrgError(e.code === 'ENOENT' ? `Can't find the program "${words[0]}". ${plan.interpreter.from === 'default' ? 'Name one with :interpreter, or under "run" → "interpreters" in the Org settings file' : 'Check the path'}` : e.message);
    }
    if (cut) out = out.slice(0, MAX_OUTPUT) + '\n[… output cut off]';
    const failed = result.code !== 0;
    if (value && !failed) { const at = out.indexOf(mark); out = at < 0 ? '' : out.slice(at + mark.length); }
    else out = out.split(mark).join('');
    if (why) out += (out && !out.endsWith('\n') ? '\n' : '') + `[${why}]`;
    this.log.appendLine(out.replace(/\n$/, ''));
    const status = why || (failed ? `Exited with code ${result.code}` : '');
    this.log.appendLine(`[${status || 'Done'}, ${((Date.now() - started) / 1000).toFixed(1)} s]`);

    if (plan.results.has('silent') || plan.results.has('none')) {
      if (!plan.results.has('none')) say(status || (out.trim().split('\n').pop() ?? '').slice(0, 200) || 'Done');
      return !failed;
    }
    const doc = this.files.parse(d), b = core.findAgain(doc, plan.block);
    if (!b) {
      void vscode.window.showWarningMessage(`The ${label} changed while it ran, so its results weren't written. They are in the "Org Code Blocks" output.`, 'Show').then(x => x && this.log.show(true));
      return false;
    }
    await apply(d, d.version, core.setResults(doc, b, core.resultLines(out, plan.results, b.indent)), undefined, null);
    if (alone || failed || why) say(status || `Done in ${((Date.now() - started) / 1000).toFixed(1)} s`);
    return !failed && !why;
  }

  /** The command for a block: words, one of which may hold {file}. */
  private async program(plan: core.RunPlan, here: string): Promise<string[]> {
    const i = plan.interpreter;
    if (i.kind === 'conda') return [await this.inFolder(await this.condaEnv(i.value), plan.language)];
    const words = core.splitCommand(i.value);
    if (!words.length) throw new core.OrgError('The program for this block is empty');
    const first = expand(words[0]);
    words[0] = /[\\/]/.test(first) ? path.resolve(here, first) : first;
    if (words.length === 1 && (await isDir(words[0]))) words[0] = await this.inFolder(words[0], plan.language);
    return words;
  }

  /** The language's program inside a folder: an environment's bin/python, or the like. */
  private async inFolder(dir: string, language: string): Promise<string> {
    const program = core.splitCommand(core.DEFAULT_INTERPRETERS[language] ?? language)[0];
    const names = [...new Set([program, language === 'python' ? 'python' : program])];
    const tries = names.flatMap(n => [path.join(dir, 'bin', n), path.join(dir, n), path.join(dir, 'Scripts', `${n}.exe`)]);
    for (const t of tries) if (await isFile(t)) return t;
    throw new core.OrgError(`There's no ${path.join('bin', names[names.length - 1])} in ${dir}`);
  }

  // ---- Conda -------------------------------------------------------------

  /** A conda environment's folder, from its name or path. */
  private async condaEnv(name: string): Promise<string> {
    if (/[\\/~]/.test(name)) return expand(name);
    const envs = await this.condaEnvs(), dir = envs.get(name);
    if (dir) return dir;
    throw new core.OrgError(envs.size ? `No conda environment is called "${name}". There are: ${[...envs.keys()].join(', ')}` : `No conda environments were found. Set "run" → "conda" in the Org settings file to where conda is installed`);
  }

  /** Conda environments by name, found without running conda: from ~/.conda/environments.txt and the usual install folders. */
  async condaEnvs(): Promise<Map<string, string>> {
    const home = os.homedir(), set = this.settings.config.run.conda;
    const up = (p: string | undefined) => (p && /[\\/]bin[\\/](conda|mamba|micromamba)$/.test(p) ? path.dirname(path.dirname(p)) : p);
    const bases = [set && up(expand(set)), up(process.env.CONDA_EXE), up(process.env.MAMBA_EXE), process.env.MAMBA_ROOT_PREFIX,
      ...['miniconda3', 'anaconda3', 'miniforge3', 'mambaforge', 'micromamba', 'opt/miniconda3', 'opt/anaconda3', 'opt/miniforge3'].map(f => path.join(home, f)),
      '/opt/homebrew/Caskroom/miniforge/base', '/opt/homebrew/Caskroom/miniconda/base', '/usr/local/Caskroom/miniforge/base', '/usr/local/Caskroom/miniconda/base', '/opt/miniconda3', '/opt/anaconda3', '/opt/conda',
    ].filter((p): p is string => !!p);
    const found: string[] = [], real: string[] = [];
    for (const b of bases) if ((await isDir(path.join(b, 'conda-meta'))) || (await isDir(path.join(b, 'envs')))) real.push(b);
    for (const b of real) {
      found.push(b);
      try { for (const e of (await fs.readdir(path.join(b, 'envs'))).sort()) if (!e.startsWith('.')) found.push(path.join(b, 'envs', e)); } catch { /* none */ }
    }
    try { found.push(...(await fs.readFile(path.join(home, '.conda', 'environments.txt'), 'utf8')).split('\n').map(l => l.trim()).filter(Boolean)); } catch { /* none */ }
    const out = new Map<string, string>();
    for (const p of found) {
      if (!(await isDir(p))) continue;
      const name = real.includes(p) ? (out.has('base') ? path.basename(p) : 'base') : path.basename(p);
      if (![...out.values()].includes(p) && !out.has(name)) out.set(name, p);
    }
    return out;
  }

  /** Choose the program for a Python block, or for all of them in the file, from conda environments, virtualenvs and a path. */
  async pick(d: vscode.TextDocument, line: number): Promise<void> {
    const doc = this.files.parse(d), b = core.srcBlockAt(doc, line);
    if (!b) throw new core.OrgError('No source block here');
    const language = core.normaliseLanguage(b.language);
    if (!language) throw new core.OrgError('This block has no language');
    const here = d.uri.scheme === 'file' ? path.dirname(d.uri.fsPath) : os.homedir();
    type Item = vscode.QuickPickItem & { key?: string; value?: string };
    const items: Item[] = [];
    if (language === 'python') {
      const envs = await this.condaEnvs();
      if (envs.size) items.push({ label: 'Conda environments', kind: vscode.QuickPickItemKind.Separator });
      for (const [name, p] of envs) items.push({ label: `$(symbol-namespace) ${name}`, description: p.replace(os.homedir(), '~'), key: 'conda', value: name });
      const venvs: string[] = [];
      for (let dir = here, i = 0; i < 4; i++, dir = path.dirname(dir)) for (const v of ['.venv', 'venv', 'env']) if (await isFile(path.join(dir, v, 'bin', 'python'))) venvs.push(path.join(dir, v));
      for (const f of vscode.workspace.workspaceFolders ?? []) for (const v of ['.venv', 'venv']) if (await isFile(path.join(f.uri.fsPath, v, 'bin', 'python'))) venvs.push(path.join(f.uri.fsPath, v));
      if (venvs.length) items.push({ label: 'Virtual environments', kind: vscode.QuickPickItemKind.Separator });
      for (const v of [...new Set(venvs)]) items.push({ label: `$(folder) ${path.relative(here, v) || v}`, description: v.replace(os.homedir(), '~'), key: 'python', value: v.replace(os.homedir(), '~') });
      items.push({ label: '', kind: vscode.QuickPickItemKind.Separator });
    }
    items.push({ label: '$(edit) Type a program or folder…', key: 'type' }, { label: '$(discard) Use the default', description: 'From the settings file, or the program on the PATH', key: 'none' });
    const p = await vscode.window.showQuickPick(items, { title: `Program for ${b.language} blocks`, matchOnDescription: true });
    if (!p) return;
    let key = p.key!, value = p.value;
    if (key === 'type') {
      value = await vscode.window.showInputBox({ title: `Program for ${b.language} blocks`, prompt: 'A command such as "python3 -X dev", a path, or an environment\'s folder. {file} stands for the code', value: current(doc, b, this.settings) });
      if (!value) return;
      key = language === 'python' ? 'python' : 'interpreter';
    }
    const where = await vscode.window.showQuickPick([{ label: 'This block', all: false }, { label: `Every ${b.language} block in this file`, description: 'With a #+PROPERTY line at the top', all: true }], { title: 'Use it for' });
    if (!where) return;
    const all = ['interpreter', 'python', 'conda'], drop = all.filter(k => k !== key);
    const now = this.files.parse(d), again = core.findAgain(now, b) ?? b, buf = new core.Buffer(now.lines);
    let edits: core.Edit[];
    if (!where.all) {
      buf.set(again.start, key === 'none' ? core.withArg(now.lines[again.start], 'interpreter', undefined, all) : core.withArg(now.lines[again.start], key, value, drop));
      edits = buf.edits();
    } else if (key !== 'none') edits = core.setFileArg(now, b.language, key, value!, drop);
    else {
      const re = new RegExp(`^[ \\t]*#\\+PROPERTY:[ \\t]+header-args:${b.language}[ \\t]`, 'i'), at = now.lines.findIndex(l => re.test(l));
      if (at < 0) { say('The file names no program for these blocks'); return; }
      buf.set(at, core.withArg(now.lines[at], 'interpreter', undefined, all));
      edits = buf.edits();
    }
    await apply(d, d.version, edits);
    say(key === 'none' ? 'Back to the default program' : `Runs with ${value}`);
  }
}

/** What the block runs with now, as a starting point for typing. */
function current(doc: core.Doc, b: core.SrcBlock, settings: Settings): string {
  try { const i = core.planBlock(doc, b, settings.config.run).interpreter; return i.kind === 'conda' ? '' : i.value; } catch { return ''; }
}

const isDir = async (p: string) => { try { return (await fs.stat(p)).isDirectory(); } catch { return false; } };
const isFile = async (p: string) => { try { return (await fs.stat(p)).isFile(); } catch { return false; } };
