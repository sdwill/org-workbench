import * as vscode from 'vscode';

export interface At { line: number; ch: number }
/** Where a capture's cursor is, and whether Vim is in normal mode there (otherwise insert). */
export interface Cursor extends At { normal?: boolean }
export interface Change { start: At; end: At; text: string }

/**
 * Org text kept by the extension rather than in a VS Code document, for the capture view. VS Code opens a tab for any document that
 * has unsaved changes (its TextFileEditorTracker, after 800 ms), so the capture can't be an untitled document without
 * a tab appearing beside the panel. Only the page edits it.
 */
export class Scratch {
  private static next = 0;
  readonly uri = vscode.Uri.from({ scheme: 'org-capture', path: `/Capture-${++Scratch.next}.org` });
  readonly isDirty = false;
  version = 1;
  /** Told of every change of the text or the cursor, to keep the draft. */
  onChange?: () => void;
  constructor(private text: string, public cursor: Cursor) {}
  /** Where the page's cursor is now. */
  moved(at: Cursor) { this.cursor = at; this.onChange?.(); }
  getText() { return this.text; }
  /** Changes made on this version, all placed by where they were in it, as the page sends them. */
  apply(changes: readonly Change[]) {
    const lines = this.text.split('\n'), starts: number[] = [];
    let o = 0; for (const l of lines) { starts.push(o); o += l.length + 1; }
    const at = (p: At) => p.line >= lines.length ? this.text.length : starts[p.line] + Math.min(p.ch, lines[p.line].length);
    for (const c of [...changes].map(c => ({ from: at(c.start), to: at(c.end), text: c.text })).sort((a, b) => b.from - a.from)) this.text = this.text.slice(0, c.from) + c.text + this.text.slice(c.to);
    this.version++; this.onChange?.();
  }
}
