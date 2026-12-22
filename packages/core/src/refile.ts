import { Buffer, Edit, OrgError } from './buffer';
import { atLevel } from './capture';
import { reparse } from './log';
import { Doc, Heading, plainTitle } from './parse';
import { gapAfter, gapBefore } from './spacing';

/** A place a subtree can go: a heading, or the top of the file (line -1). */
export interface RefileTarget { line: number; path: string[] }

const linkText = (s: string) => s.replace(/\[\[([^\]]+)\](?:\[([^\]]+)\])?\]/g, (_, a, d) => d ?? a).replace(/\s*\[\d*(?:%|\/\d*)\]/g, '').trim();
/** The outline path of a heading, as org-refile shows it. */
export const outlinePath = (h: Heading): string[] => [...(h.parent ? outlinePath(h.parent) : []), linkText(plainTitle(h)) || 'untitled'];

/** Headings down to `maxLevel`, as org-refile-targets with :maxlevel. Archived and commented ones are left out. */
export function refileTargets(doc: Doc, maxLevel: number): RefileTarget[] {
  const out: RefileTarget[] = [{ line: -1, path: [] }];
  for (const h of doc.headings) {
    if (h.level > maxLevel) continue;
    let skip = false;
    for (let p: Heading | undefined = h; p; p = p.parent) if (p.tags.includes('ARCHIVE') || /^COMMENT(?:[ \t]|$)/.test(p.title)) skip = true;
    if (!skip) out.push({ line: h.line, path: outlinePath(h) });
  }
  return out;
}

/** The lines of the subtree at `line`, without blank lines at its end, and where they are. */
export function subtreeAt(doc: Doc, line: number): { heading: Heading; from: number; to: number; lines: string[] } {
  const h = doc.needHeading(line);
  let to = h.treeEnd;
  while (to > h.line + 1 && !doc.lines[to - 1].trim()) to--;
  return { heading: h, from: h.line, to, lines: doc.lines.slice(h.line, to) };
}

/**
 * Take a subtree out, with the blank lines after it, so that what was around it keeps its spacing. When it had no
 * blank line above it but the heading after it had one, one is left, so that heading doesn't lose its gap.
 */
function cut(b: Buffer, doc: Doc, h: Heading): number {
  let from = h.line, to = h.treeEnd;
  if (to >= doc.end) while (from > 0 && !doc.lines[from - 1].trim()) from--; // the last one: take the gap before it instead
  else if (from > 0 && doc.lines[from - 1].trim() && !doc.lines[to - 1].trim()) to--;
  b.remove(from, to - from);
  return to - from;
}

/** Add a subtree as the last child of `target` (or at the end of the file), as org-paste-subtree would. */
function paste(b: Buffer, doc: Doc, target: number, lines: readonly string[]): number {
  const parent = target < 0 ? undefined : doc.headingAt(target);
  if (target >= 0 && parent?.line !== target) throw new OrgError('The place to refile to has gone');
  const text = atLevel(lines, doc.config, parent ? parent.level + 1 : 1);
  let at = parent ? parent.treeEnd : doc.end;
  while (at > (parent ? parent.line + 1 : 0) && !b.line(at - 1).trim()) at--;
  const gap = doc.config.blankLineBeforeHeading;
  const before = gap ? gapBefore(b, at) : [];
  const after = gap ? gapAfter(b, at) : [];
  // A file that doesn't end with a newline gets one before the text that now ends it.
  b.insert(at, ...before, ...text, ...after);
  return at + before.length;
}

/** Move the subtree at `line` under the heading at `target` in the same file. Returns where it now starts. */
export function refileWithin(doc: Doc, line: number, target: number): { edits: Edit[]; line: number } {
  const h = doc.needHeading(line);
  if (target >= h.line && target < h.treeEnd) throw new OrgError("A subtree can't be refiled under itself");
  const { lines } = subtreeAt(doc, line);
  const b = new Buffer(doc.lines);
  const removed = cut(b, doc, h);
  const now = reparse(b, doc.config);
  const at = paste(b, now, target > h.line ? target - removed : target, lines);
  return { edits: b.edits(), line: at };
}

/** Take the subtree at `line` out of its file, to paste elsewhere. */
export function cutSubtree(doc: Doc, line: number): { edits: Edit[]; lines: string[]; heading: Heading } {
  const { heading, lines } = subtreeAt(doc, line);
  const b = new Buffer(doc.lines);
  cut(b, doc, heading);
  return { edits: b.edits(), lines, heading };
}

/** Put a subtree from elsewhere under the heading at `target`, or at the end of the file when it is -1. */
export function pasteSubtree(doc: Doc, target: number, lines: readonly string[]): { edits: Edit[]; line: number } {
  const b = new Buffer(doc.lines);
  const line = paste(b, doc, target, lines);
  return { edits: b.edits(), line };
}
