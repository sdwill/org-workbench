/** Zero-based position in a document. */
export interface Pos { line: number; ch: number }
/** Replace the text between start and end. Positions refer to the original text. */
export interface Edit { start: Pos; end: Pos; text: string }

interface Row { text: string; /** original line number, or -1 for a new line */ from: number }

/**
 * A line buffer that remembers where each line came from, so that after any
 * number of changes it can report the smallest set of edits to the original.
 * Every command in the core works on one of these and returns `edits()`.
 */
export class Buffer {
  private rows: Row[];
  private readonly original: readonly string[];

  constructor(lines: readonly string[]) {
    this.original = lines;
    this.rows = lines.map((text, from) => ({ text, from }));
  }

  get length(): number { return this.rows.length; }
  /** Line count without the empty string that follows a final newline. */
  get end(): number {
    const n = this.rows.length;
    return n > 0 && this.rows[n - 1].text === '' ? n - 1 : n;
  }
  line(i: number): string { return this.rows[i]?.text ?? ''; }
  lines(): string[] { return this.rows.map(r => r.text); }
  set(i: number, text: string): void { this.rows[i].text = text; }
  insert(i: number, ...text: string[]): void {
    this.rows.splice(i, 0, ...text.map(t => ({ text: t, from: -1 })));
  }
  remove(i: number, count = 1): string[] {
    return this.rows.splice(i, count).map(r => r.text);
  }

  edits(): Edit[] {
    const out: Edit[] = [];
    const old = this.original;
    let next = 0;            // first original line not yet accounted for
    let added: string[] = [];
    const flush = (upto: number) => {
      if (next === upto && added.length === 0) return;
      out.push(replaceLines(old, next, upto, added));
      added = [];
    };
    for (const row of this.rows) {
      if (row.from < 0) { added.push(row.text); continue; }
      // A changed line right after new or removed ones joins them: two edits that touch could be applied in either order.
      if (row.text !== old[row.from] && (added.length || next !== row.from)) { added.push(row.text); continue; }
      flush(row.from);
      if (row.text !== old[row.from]) out.push(withinLine(row.from, old[row.from], row.text));
      next = row.from + 1;
    }
    flush(old.length);
    return out;
  }
}

/** Replace whole lines [from, to) by `text`. */
function replaceLines(old: readonly string[], from: number, to: number, text: string[]): Edit {
  if (to < old.length) {
    return { start: { line: from, ch: 0 }, end: { line: to, ch: 0 }, text: text.map(t => t + '\n').join('') };
  }
  const last = { line: old.length - 1, ch: old[old.length - 1].length };
  if (from === 0) return { start: { line: 0, ch: 0 }, end: last, text: text.join('\n') };
  return { start: { line: from - 1, ch: old[from - 1].length }, end: last, text: text.map(t => '\n' + t).join('') };
}

/** The smallest change that turns one line into another. */
function withinLine(line: number, a: string, b: string): Edit {
  let p = 0;
  while (p < a.length && p < b.length && a[p] === b[p]) p++;
  let s = 0;
  while (s < a.length - p && s < b.length - p && a[a.length - 1 - s] === b[b.length - 1 - s]) s++;
  return { start: { line, ch: p }, end: { line, ch: a.length - s }, text: b.slice(p, b.length - s) };
}

export function applyEdits(lines: readonly string[], edits: readonly Edit[]): string[] {
  const starts: number[] = [];
  let at = 0;
  for (const l of lines) { starts.push(at); at += l.length + 1; }
  let text = lines.join('\n');
  for (const e of [...edits].sort((a, b) => b.start.line - a.start.line || b.start.ch - a.start.ch)) {
    text = text.slice(0, starts[e.start.line] + e.start.ch) + e.text + text.slice(starts[e.end.line] + e.end.ch);
  }
  return text.split('\n');
}

/** A problem to show the user, as opposed to a bug. */
export class OrgError extends Error {}
