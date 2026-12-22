import * as vscode from 'vscode';

// The little of VS Code's git extension (vscode.git, API version 1) that is used here.
interface Repository { readonly state: { readonly onDidChange: vscode.Event<void> }; show(ref: string, path: string): Promise<string> }
interface GitApi { getRepository(uri: vscode.Uri): Repository | null; readonly onDidOpenRepository: vscode.Event<Repository> }
interface GitExtension { readonly enabled: boolean; getAPI(version: 1): GitApi }

let api: Promise<GitApi | undefined> | undefined;
const gitApi = () => api ??= (async () => {
  const ext = vscode.extensions.getExtension<GitExtension>('vscode.git'); if (!ext) return undefined;
  const git = ext.isActive ? ext.exports : await ext.activate();
  return git.enabled ? git.getAPI(1) : undefined;
})().catch(() => undefined);

/**
 * Tell the page what a file is like in git's index, which is what VS Code's own gutter compares it with: now, and again
 * whenever git's state changes (a commit, a stage, a checkout). Undefined when the file isn't in git. The page works out
 * the changed lines itself, against the text it has, so typing costs no round trip.
 */
export function watchBase(uri: vscode.Uri, tell: (text: string | undefined) => void): vscode.Disposable {
  let gone = false, last: string | undefined | null = null, timer: ReturnType<typeof setTimeout> | undefined;
  const subs: vscode.Disposable[] = [];
  const send = (t: string | undefined) => { if (!gone && t !== last) { last = t; tell(t); } };
  const follow = (repo: Repository) => {
    const read = () => { clearTimeout(timer); timer = setTimeout(() => void repo.show('', uri.fsPath).then(send, () => send(undefined)), 150); };
    subs.push(repo.state.onDidChange(read)); read();
  };
  void gitApi().then(git => {
    if (gone || !git || uri.scheme !== 'file') return;
    const repo = git.getRepository(uri); if (repo) return follow(repo);
    // VS Code finds the repositories of a folder a little after it starts.
    const wait = git.onDidOpenRepository(() => { const r = git.getRepository(uri); if (r && !gone) { wait.dispose(); follow(r); } }); subs.push(wait);
  });
  return { dispose() { gone = true; clearTimeout(timer); subs.forEach(s => s.dispose()); } };
}
