import { Buffer, Edit } from './buffer';
import { Doc, escape } from './parse';

const blank = (s: string) => !s.trim();

/** A blank line to put before text inserted at `at`, if the line above it isn't blank already. None at the top of the file. */
export const gapBefore = (b: Buffer, at: number): string[] => (at > 0 && !blank(b.line(at - 1)) ? [''] : []);
/** A blank line to put after text inserted at `at`, if text follows straight after it. None at the end of the file. */
export const gapAfter = (b: Buffer, at: number): string[] => (at < b.end && !blank(b.line(at)) ? [''] : []);

/**
 * Lines inside #+begin_…/#+end_… blocks. Org reads a line starting with stars there as a heading (which is why it
 * escapes them with a comma), but in a block that is closed further down it is the block's text, so it's left alone.
 */
function blockLines(lines: readonly string[], end: number): Set<number> {
  const out = new Set<number>();
  for (let i = 0; i < end; i++) {
    const m = /^[ \t]*#\+begin_(\S+)/i.exec(lines[i]);
    if (!m) continue;
    const close = new RegExp(`^[ \\t]*#\\+end_${escape(m[1])}[ \\t]*$`, 'i');
    let j = i + 1;
    while (j < end && !close.test(lines[j])) j++;
    if (j >= end) continue;
    for (let k = i + 1; k < j; k++) out.add(k);
    i = j;
  }
  return out;
}

/**
 * At least one blank line before every heading, as one edit: after body text, a drawer and its own parent heading too.
 * The first line of the file and stars inside blocks are left alone, and existing blank lines are kept as they are.
 */
export function spaceHeadings(doc: Doc): { edits: Edit[]; count: number } {
  const b = new Buffer(doc.lines);
  const skip = blockLines(doc.lines, doc.end);
  const want = doc.headings.filter(h => !skip.has(h.line) && gapBefore(b, h.line).length);
  for (const h of [...want].reverse()) b.insert(h.line, '');
  return { edits: b.edits(), count: want.length };
}
