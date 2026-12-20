import { Annotation, ChangeSet, Text, Transaction } from '@codemirror/state';
import { isolateHistory } from '@codemirror/commands';
import { app } from './app';

export interface Wire { start: { line: number; ch: number }; end: { line: number; ch: number }; text: string }
export const remote = Annotation.define<boolean>();
const textOf = (s: string) => Text.of(s.split(/\r\n?|\n/));
const offset = (t: Text, p: { line: number; ch: number }) => p.line >= t.lines ? t.length : Math.min(t.line(p.line + 1).from + p.ch, t.line(p.line + 1).to);

/**
 * Keeps the text here and VS Code's copy of the file the same. VS Code's copy decides: an edit is sent with the number of
 * the version it was made on, one at a time, and edits from elsewhere are worked in around whatever hasn't arrived yet.
 */
export class Sync {
  private base: Text;
  private sent?: ChangeSet;
  private waiting?: ChangeSet;
  constructor(text: Text, private seq: number) { this.base = text; }

  /** VS Code has every edit made here. */
  get settled() { return !this.sent && !this.waiting; }

  local(tr: Transaction) {
    if (!tr.docChanged || tr.annotation(remote)) return;
    this.waiting = this.waiting ? this.waiting.compose(tr.changes) : tr.changes;
    this.flush();
  }
  private flush() {
    if (this.sent || !this.waiting) return;
    this.sent = this.waiting; this.waiting = undefined;
    const changes: Wire[] = [], at = (n: number) => { const l = this.base.lineAt(n); return { line: l.number - 1, ch: n - l.from }; };
    this.sent.iterChanges((from, to, _a, _b, text) => changes.push({ start: at(from), end: at(to), text: text.toString() }));
    app.post({ type: 'edit', seq: this.seq, changes });
  }
  ack(seq: number) { if (!this.sent) return; this.base = this.sent.apply(this.base); this.sent = undefined; this.seq = seq; this.flush(); }
  /** The edit wasn't taken, with no change from elsewhere to explain it: send it again. */
  retry() { if (!this.sent) return; this.waiting = this.waiting ? this.sent.compose(this.waiting) : this.sent; this.sent = undefined; this.flush(); }

  receive(seq: number, changes: Wire[], undoable: boolean) {
    // VS Code lists changes from the bottom up, so each still fits after the ones before it.
    let all = ChangeSet.empty(this.base.length), now = this.base;
    for (const c of changes) { const one = ChangeSet.of({ from: offset(now, c.start), to: offset(now, c.end), insert: textOf(c.text) }, now.length); now = one.apply(now); all = all.compose(one); }
    const mine = this.sent ? (this.waiting ? this.sent.compose(this.waiting) : this.sent) : this.waiting;
    this.base = now; this.seq = seq; this.sent = undefined; this.waiting = mine?.map(all, true);
    app.view.dispatch({ changes: mine ? all.map(mine) : all, annotations: [remote.of(true), Transaction.addToHistory.of(undoable), isolateHistory.of('full')] });
    this.flush();
  }
  /** Start over from VS Code's text. */
  reset(seq: number, text: string) {
    const now = app.view.state.doc.toString(), is = textOf(text).toString(); let a = 0, z = 0;
    while (a < now.length && a < is.length && now[a] === is[a]) a++;
    while (z < now.length - a && z < is.length - a && now[now.length - 1 - z] === is[is.length - 1 - z]) z++;
    this.base = textOf(text); this.seq = seq; this.sent = this.waiting = undefined;
    if (now !== is) app.view.dispatch({ changes: { from: a, to: now.length - z, insert: textOf(is.slice(a, is.length - z)) }, annotations: [remote.of(true), Transaction.addToHistory.of(false)] });
  }
}
