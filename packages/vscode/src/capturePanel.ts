import * as vscode from 'vscode';
import { Capturing, Rendered, Surface, View } from './rendered';
import { Scratch } from './scratch';

export const CAPTURE_VIEW = 'org.captureView';
const IDLE = 'Nothing is being captured. <kbd>SPC X</kbd> in an org file or the agenda, or <b>Org: Capture…</b>, starts a capture here.';

/**
 * The capture view in VS Code's panel: the rendered page, with its own Vim and every org key, on the capture's unsaved
 * document. VS Code makes the view only when it is first shown, and may drop it when it is moved or hidden from the
 * panel's menu; the document holds the text, so the page is simply sent it again.
 */
export class CapturePanel implements vscode.WebviewViewProvider, vscode.Disposable {
  private view?: vscode.WebviewView;
  /** The page in the view has loaded and said so. */
  private loaded = false;
  private page?: View;
  private want?: { d: Scratch; capture: Capturing };
  private readonly subs: vscode.Disposable[];

  constructor(private readonly rendered: Rendered) {
    this.subs = [vscode.window.registerWebviewViewProvider(CAPTURE_VIEW, this, { webviewOptions: { retainContextWhenHidden: true } })];
  }
  dispose() { this.subs.forEach(s => s.dispose()); if (this.page) this.rendered.detach(this.page); }

  resolveWebviewView(view: vscode.WebviewView): void {
    this.view = view; this.loaded = false;
    view.webview.onDidReceiveMessage(m => { if ((m as { type?: string })?.type === 'ready') this.loaded = true; });
    view.onDidDispose(() => {
      if (this.view !== view) return;
      this.view = undefined; this.loaded = false;
      if (this.page) { this.rendered.detach(this.page); this.page = undefined; }
    });
    this.rendered.page(view.webview, IDLE);
    if (this.want) this.bind();
  }

  private surface(view: vscode.WebviewView): Surface {
    // Never "active": that is for editor tabs, which VS Code's own org keys and the rendered page's commands go by.
    return { webview: view.webview, active: false, get visible() { return view.visible; }, reveal: () => view.show(false), onDidChangeViewState: view.onDidChangeVisibility };
  }
  private bind() {
    const view = this.view!, want = this.want!;
    if (this.page) this.rendered.detach(this.page);
    this.page = this.rendered.attach(want.d, this.surface(view), undefined, want.capture);
    if (this.loaded) void this.page.opened(); // otherwise the page's "ready" brings the text
  }

  /** Write a capture in the view: show it, with the keys in it. */
  async show(d: Scratch, capture: Capturing): Promise<void> {
    this.want = { d, capture };
    if (this.view) this.bind();
    await this.reveal();
  }
  /** Show the view and give it the keys. VS Code makes it first if it hasn't yet. */
  async reveal(): Promise<void> {
    await vscode.commands.executeCommand(`${CAPTURE_VIEW}.focus`);
    this.view?.show(false);
  }

  /** The capture is over: empty the view, close the panel, and give the keys back to the editor. */
  async done(): Promise<void> {
    this.want = undefined;
    if (this.page) { this.rendered.detach(this.page); this.page = undefined; }
    void this.view?.webview.postMessage({ type: 'idle' });
    if (this.view?.visible) await vscode.commands.executeCommand('workbench.action.closePanel');
    await vscode.commands.executeCommand('workbench.action.focusActiveEditorGroup');
  }
}
