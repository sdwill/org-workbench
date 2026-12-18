import * as vscode from 'vscode';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { defaultConfig, keywordsOf, OrgConfig, readConfig } from '../../core/src';

export const expand = (p: string) => path.normalize(p.replace(/^~(?=$|[\\/])/, os.homedir()));
export const settingsPath = () => expand(vscode.workspace.getConfiguration('org').get<string>('settingsFile') || '~/.config/orgmode/orgmode.jsonc');

/** The settings file: read at start-up and again whenever it changes. */
export class Settings implements vscode.Disposable {
  config: OrgConfig = defaultConfig;
  exists = false;
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private watcher?: vscode.Disposable;
  private readonly subs: vscode.Disposable[];

  constructor(private readonly template: string) {
    this.load();
    this.watch();
    this.subs = [vscode.workspace.onDidChangeConfiguration(e => {
      if (e.affectsConfiguration('org.settingsFile')) { this.load(); this.watch(); this.changed.fire(); }
    })];
  }

  private watch() {
    this.watcher?.dispose();
    const file = settingsPath();
    const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(path.dirname(file)), path.basename(file)));
    const again = () => { this.load(); this.changed.fire(); };
    this.watcher = vscode.Disposable.from(w, w.onDidChange(again), w.onDidCreate(again), w.onDidDelete(again),
      vscode.workspace.onDidSaveTextDocument(d => { if (d.uri.fsPath === file) again(); }));
  }

  private load() {
    const file = settingsPath();
    let text: string;
    try { text = fs.readFileSync(file, 'utf8'); this.exists = true; } catch { this.config = defaultConfig; this.exists = false; return; }
    const { config, problems } = readConfig(text, os.hostname());
    try { keywordsOf(config.todoKeywords); } catch (e) { problems.push((e as Error).message); config.todoKeywords = defaultConfig.todoKeywords; }
    this.config = config;
    if (problems.length) {
      void vscode.window.showWarningMessage(`Org settings: ${problems.join('. ')}`, 'Open settings').then(x => x && this.open());
    }
  }

  async open() {
    const file = settingsPath();
    if (!fs.existsSync(file)) {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.copyFileSync(this.template, file);
      this.load();
      this.changed.fire();
    }
    await vscode.window.showTextDocument(vscode.Uri.file(file));
  }

  dispose() { this.watcher?.dispose(); this.subs.forEach(s => s.dispose()); this.changed.dispose(); }
}
