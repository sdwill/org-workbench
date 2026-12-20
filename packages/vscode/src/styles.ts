import * as vscode from 'vscode';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { expand, Settings, settingsPath } from './settings';
import { Colours } from './theme';

/** What the rendered pages look like: the theme's colours, then the person's own stylesheet, which has the last word. */
export class Styles implements vscode.Disposable {
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private watcher?: vscode.Disposable;
  private watching = '';
  private readonly subs: vscode.Disposable[];
  constructor(private readonly settings: Settings, readonly colours: Colours, private readonly media: string) {
    this.watch();
    this.subs = [colours.onDidChange(() => this.changed.fire()), settings.onDidChange(() => { if (this.watch()) this.changed.fire(); }),
      vscode.workspace.onDidSaveTextDocument(d => { if (d.uri.fsPath === this.file) this.changed.fire(); })];
  }
  dispose() { this.watcher?.dispose(); this.subs.forEach(s => s.dispose()); this.changed.dispose(); }

  /** The stylesheet's path. A relative one starts from the folder of the settings file. */
  get file() { return path.resolve(path.dirname(settingsPath()), expand(this.settings.config.stylesheet || 'org.css')); }
  private watch(): boolean {
    const file = this.file; if (file === this.watching) return false;
    this.watching = file; this.watcher?.dispose();
    const w = vscode.workspace.createFileSystemWatcher(new vscode.RelativePattern(vscode.Uri.file(path.dirname(file)), path.basename(file))), again = () => this.changed.fire();
    this.watcher = vscode.Disposable.from(w, w.onDidChange(again), w.onDidCreate(again), w.onDidDelete(again)); return true;
  }

  async get(): Promise<{ theme: string; user: string; problem?: string }> {
    let theme = '', user = '', problem: string | undefined;
    try { theme = `:root{${Object.entries(await this.colours.parts()).map(([k, v]) => `${k}:${v}`).join(';')}}`; } catch (e) { console.error('Org: no colours from the theme', e); }
    try { user = await fs.promises.readFile(this.file, 'utf8'); } catch { if (this.settings.config.stylesheet !== 'org.css') problem = `There's no stylesheet at ${this.file}`; }
    return { theme, user, problem };
  }
  /** Open the person's stylesheet, made from a template with everything explained the first time. */
  async edit() {
    const file = this.file;
    if (!fs.existsSync(file)) { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.copyFileSync(path.join(this.media, 'org.css'), file); this.changed.fire(); }
    await vscode.window.showTextDocument(vscode.Uri.file(file));
  }
  /** The stylesheet that comes with the extension, to read. */
  async showDefault() {
    const d = await vscode.workspace.openTextDocument({ language: 'css', content: fs.readFileSync(path.join(this.media, '..', 'dist', 'webview.css'), 'utf8') });
    await vscode.window.showTextDocument(d, { preview: true });
  }
}
