import { Buffer, Edit, OrgError } from './buffer';
import { Doc, indentOf, Drawer } from './parse';
import { reparse } from './log';
import { gapBefore } from './spacing';
import { cookieText, countChildren } from './todo';

/** Add or remove stars on a heading and everything under it. */
export function shiftSubtree(doc: Doc, line: number, by: 1 | -1, withChildren = true): Edit[] {
  const h = doc.needHeading(line);
  if (by < 0 && h.level === 1) throw new OrgError('This is already a top-level heading');
  const b = new Buffer(doc.lines);
  for (const x of doc.headings) {
    if (x.line < h.line || x.line >= (withChildren ? h.treeEnd : h.line + 1)) continue;
    b.set(x.line, by > 0 ? '*' + doc.lines[x.line] : doc.lines[x.line].slice(1));
  }
  return b.edits();
}

/**
 * Add or remove a star on every heading from line `from` to line `to`, as org does with a region (org-do-demote,
 * org-do-promote): each heading line on its own, whatever its level, and the text between left alone. Undefined when
 * there is no heading there. Org stops at a top-level heading when promoting; this refuses before changing anything.
 */
export function shiftHeadings(doc: Doc, from: number, to: number, by: 1 | -1): Edit[] | undefined {
  const hs = doc.headings.filter(h => h.line >= from && h.line <= to);
  if (!hs.length) return undefined;
  const top = by < 0 && hs.find(h => h.level === 1);
  if (top) throw new OrgError(hs.length === 1 ? 'This is already a top-level heading' : `"${top.title}" is already a top-level heading`);
  const b = new Buffer(doc.lines);
  for (const h of hs) b.set(h.line, by > 0 ? '*' + doc.lines[h.line] : doc.lines[h.line].slice(1));
  return b.edits();
}

/** Swap a subtree with the sibling before or after it. Returns its new first line. */
export function moveSubtree(doc: Doc, line: number, by: 1 | -1): { edits: Edit[]; line: number } {
  const h = doc.needHeading(line);
  const siblings = h.parent ? h.parent.children : doc.headings.filter(x => !x.parent);
  const other = siblings[siblings.indexOf(h) + by];
  if (!other || other.level !== h.level) throw new OrgError(by > 0 ? "There's no heading below to move past" : "There's no heading above to move past");
  const [first, second] = by > 0 ? [h, other] : [other, h];
  // Blank lines at the end of a subtree travel with it, as in Emacs.
  const text = [...doc.lines.slice(second.line, second.treeEnd), ...doc.lines.slice(first.line, first.treeEnd)];
  const edit: Edit = {
    start: { line: first.line, ch: 0 },
    end: { line: first.line + text.length - 1, ch: doc.lines[first.line + text.length - 1].length },
    text: text.join('\n'),
  };
  return { edits: [edit], line: by > 0 ? first.line + second.treeEnd - second.line : first.line };
}

/** C-RET: a new heading after this subtree (or before this heading), with a matching TODO state. */
export function insertHeading(doc: Doc, line: number, above: boolean): { edits: Edit[]; line: number; ch: number } {
  const h = doc.headingAt(line);
  const level = h?.level ?? 1;
  const b = new Buffer(doc.lines);
  const gap = doc.config.blankLineBeforeHeading;
  let at: number;
  if (!h) { at = b.end; } else if (above) { at = h.line; } else {
    at = h.treeEnd;
    while (at > h.line + 1 && !doc.lines[at - 1].trim()) at--;
  }
  const state = h?.todo ? (h.todo.done ? doc.settings.keywords.find(k => k.sequence === h.todo!.sequence)!.name : h.todo.name) : '';
  const text = `${'*'.repeat(level)} ${state ? state + ' ' : ''}`;
  const before = gap ? gapBefore(b, at) : [];
  const after = gap && above ? [''] : [];
  b.insert(at, ...before, text, ...after);
  return { edits: b.edits(), line: at + before.length, ch: text.length };
}

/** Replace the tags of a heading. */
export function setTags(doc: Doc, line: number, tags: string[]): Edit[] {
  const h = doc.needHeading(line);
  const bad = tags.find(t => !/^[\p{L}\p{N}_@#%]+$/u.test(t));
  if (bad) throw new OrgError(`"${bad}" can't be a tag. Use letters, digits, _ @ # or %`);
  const b = new Buffer(doc.lines);
  const bare = h.tags.length ? doc.lines[h.line].replace(/[ \t]+:[^ \t]+:[ \t]*$/, '') : doc.lines[h.line].trimEnd();
  b.set(h.line, tags.length ? `${bare} :${tags.join(':')}:` : bare);
  return b.edits();
}

// ---- Checkboxes ------------------------------------------------------------

const ITEM = /^([ \t]*)([-+]|\d+[.)]|(?<=[ \t])\*)[ \t]+(?:\[@\d+\][ \t]*)?(\[[ X-]\])?/;
interface Item { line: number; indent: number; box?: string; children: Item[]; parent?: Item }

const widthOf = (s: string) => { let n = 0; for (const c of s) n = c === '\t' ? (Math.floor(n / 8) + 1) * 8 : n + 1; return n; };

function itemsIn(lines: readonly string[], from: number, to: number): Item[] {
  const roots: Item[] = [];
  const open: Item[] = [];
  for (let i = from; i < to; i++) {
    const l = lines[i];
    if (!l.trim()) continue;
    const m = ITEM.exec(l);
    const indent = widthOf(indentOf(l));
    if (!m) { while (open.length && indent <= open[open.length - 1].indent) open.pop(); continue; }
    while (open.length && indent <= open[open.length - 1].indent) open.pop();
    const item: Item = { line: i, indent, box: m[3]?.[1], children: [], parent: open[open.length - 1] };
    (item.parent?.children ?? roots).push(item);
    open.push(item);
  }
  return roots;
}

export const isCheckbox = (line: string) => !!ITEM.exec(line)?.[3];

const region = (doc: Doc, line: number): [number, number] => {
  const h = doc.headingAt(line);
  return [h ? h.line + 1 : 0, h ? h.end : doc.headings[0]?.line ?? doc.end];
};
const flat = (xs: Item[]): Item[] => xs.flatMap(x => [x, ...flat(x.children)]);
const boxes = (xs: Item[]) => xs.filter(c => c.box !== undefined);
const count = (xs: Item[]): [number, number] => [boxes(xs).filter(x => x.box === 'X').length, boxes(xs).length];

/** Bring the boxes above an item, and every [2/5] or [40%] around it, up to date. */
function recount(b: Buffer, doc: Doc, line: number, roots: Item[], from?: Item) {
  for (let p = from; p; p = p.parent) {
    const below = boxes(p.children);
    if (p.box === undefined || !below.length) continue;
    p.box = below.every(c => c.box === 'X') ? 'X' : below.every(c => c.box === ' ') ? ' ' : '-';
  }
  for (const x of flat(roots)) {
    const was = b.line(x.line);
    let l = was;
    if (x.box !== undefined) l = l.replace(ITEM, s => s.replace(/\[[ X-]\]$/, `[${x.box}]`));
    l = l.replace(/\[(?:\d*%|\d*\/\d*)\]/g, c => cookieText(c, count(x.children)));
    if (l !== was) b.set(x.line, l);
  }
  const h = doc.headingAt(line);
  if (h && !countChildren(h)[1]) {
    const was = b.line(h.line), is = was.replace(/\[(?:\d*%|\d*\/\d*)\]/g, c => cookieText(c, count(roots)));
    if (is !== was) b.set(h.line, is);
  }
}

/** Tick or untick a checkbox, then update the boxes and cookies above it. */
export function toggleCheckbox(doc: Doc, line: number): Edit[] {
  const roots = itemsIn(doc.lines, ...region(doc, line));
  const item = flat(roots).find(x => x.line === line);
  if (item?.box === undefined) throw new OrgError('There is no checkbox on this line');
  if (boxes(item.children).length) throw new OrgError('This box follows the ones below it; tick those instead');
  item.box = item.box === 'X' ? ' ' : 'X';
  const b = new Buffer(doc.lines);
  recount(b, doc, line, roots, item.parent);
  return b.edits();
}

// ---- List items ------------------------------------------------------------

const EMPTY_ITEM = /^[ \t]*(?:[-+]|\d+[.)]|(?<=[ \t])\*)[ \t]+(?:\[[ X-]\][ \t]*)?$/;
/** A bullet with nothing after it. */
export const isEmptyItem = (line: string) => EMPTY_ITEM.test(line);

/** First line after an item and everything inside it, without blank lines at the end. */
function endOf(lines: readonly string[], item: Item, to: number): number {
  let end = item.line + 1;
  for (let i = end; i < to; i++) {
    if (!lines[i].trim()) continue;
    if (widthOf(indentOf(lines[i])) <= item.indent) break;
    end = i + 1;
  }
  return end;
}
/** The innermost list item a line belongs to. */
function itemAt(doc: Doc, line: number, roots: Item[], to: number): Item | undefined {
  if (doc.verbatim(line)) return undefined;
  return flat(roots).filter(x => x.line <= line && line < endOf(doc.lines, x, to)).pop();
}

/** In a list, a new item after this one (or before it). Undefined when the line isn't in a list. */
export function insertItem(doc: Doc, line: number, above: boolean): { edits: Edit[]; line: number; ch: number } | undefined {
  const [from, to] = region(doc, line);
  const item = itemAt(doc, line, itemsIn(doc.lines, from, to), to);
  if (!item) return undefined;
  const siblings = item.parent?.children ?? itemsIn(doc.lines, from, to);
  const me = siblings.findIndex(x => x.line === item.line);
  const [, indent, bullet] = ITEM.exec(doc.lines[item.line])!;
  const spaced = [[siblings[me - 1], item], [item, siblings[me + 1]]].some(([a, z]) => a && z && a.indent === z.indent && z.line - endOf(doc.lines, a, to) === 1);
  const b = new Buffer(doc.lines);
  const at = above ? item.line : endOf(doc.lines, item, to);
  const n = /^(\d+)([.)])$/.exec(bullet);
  const text = `${indent}${n ? `${Number(n[1]) + (above ? 0 : 1)}${n[2]}` : bullet} ${item.box !== undefined ? '[ ] ' : ''}`;
  // Number the items after the new one again, as far as the list runs without a break.
  if (n) {
    let next = Number(n[1]) + (above ? 1 : 2), last = item;
    for (const x of siblings.slice(above ? me : me + 1)) {
      const m = /^([ \t]*)\d+([.)])/.exec(doc.lines[x.line]);
      if (!m || x.indent !== item.indent || (x !== last && x.line - endOf(doc.lines, last, to) > 1)) break;
      b.set(x.line, `${m[1]}${next++}${m[2]}` + doc.lines[x.line].slice(m[0].length));
      last = x;
    }
  }
  b.insert(at, ...(spaced && !above ? [''] : []), text, ...(spaced && above ? [''] : []));
  const row = at + (spaced && !above ? 1 : 0);
  if (item.box !== undefined) refreshBoxes(b, doc, row);
  return { edits: b.edits(), line: row, ch: text.length };
}
function refreshBoxes(b: Buffer, doc: Doc, line: number) {
  const now = reparse(b, doc.config);
  const roots = itemsIn(now.lines, ...region(now, line));
  const item = flat(roots).find(x => x.line === line);
  recount(b, now, line, roots, item?.parent);
}

/** Enter on an empty bullet: take the bullet away. */
export function clearItem(doc: Doc, line: number): Edit[] {
  const parent = flat(itemsIn(doc.lines, ...region(doc, line))).find(x => x.line === line)?.parent?.line;
  const b = new Buffer(doc.lines);
  b.set(line, '');
  const now = reparse(b, doc.config);
  const roots = itemsIn(now.lines, ...region(now, line));
  recount(b, now, line, roots, flat(roots).find(x => x.line === parent));
  return b.edits();
}

/**
 * Where org-indent-mode would show a line. `shift` is how many columns the line moves right. `hang` is the
 * width of what stands before the text (a bullet, or a heading's stars), which wrapped rows line up behind.
 */
export function layoutAt(doc: Doc, line: number): { shift: number; hang: number; at: number } {
  const h = doc.headingAt(line), text = doc.lines[line];
  if (h?.line === line) return { shift: h.level - 1, hang: h.level + 1, at: 0 };
  const m = doc.verbatim(line) ? null : /^([ \t]*)((?:[-+]|\d+[.)]|(?<=[ \t])\*)[ \t]+)\S/.exec(text);
  return { shift: h ? 2 * h.level : 0, hang: m ? m[2].length : 0, at: m ? m[1].length : 0 };
}

// ---- Folding ---------------------------------------------------------------

export interface Fold { start: number; end: number; kind: 'heading' | 'drawer' | 'block' }

/** Everything that can be folded. Two or more blank lines after a subtree leave one showing. */
export function folds(doc: Doc): Fold[] {
  const out: Fold[] = [];
  for (const h of doc.headings) {
    let end = h.treeEnd - 1;
    if (end > h.line + 1 && !doc.lines[end].trim() && !doc.lines[end - 1].trim()) end--;
    if (end > h.line) out.push({ start: h.line, end, kind: 'heading' });
  }
  const drawers = (d: Drawer) => out.push({ start: d.start, end: d.end, kind: 'drawer' });
  for (const h of doc.headings) doc.drawers(h).forEach(drawers);
  for (const b of doc.blocks()) out.push({ start: b.start, end: b.end, kind: 'block' });
  return out.sort((a, b) => a.start - b.start || b.end - a.end);
}

