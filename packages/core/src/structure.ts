import { Buffer, Edit, OrgError } from './buffer';
import { Doc, indentOf, Drawer } from './parse';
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
  const before = gap && at > 0 && doc.lines[at - 1].trim() ? [''] : [];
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

/** Tick or untick a checkbox, then update the boxes and cookies above it. */
export function toggleCheckbox(doc: Doc, line: number): Edit[] {
  const h = doc.headingAt(line);
  const from = h ? h.line + 1 : 0, to = h ? h.end : doc.headings[0]?.line ?? doc.end;
  const roots = itemsIn(doc.lines, from, to);
  const all: Item[] = [];
  const walk = (xs: Item[]) => xs.forEach(x => { all.push(x); walk(x.children); });
  walk(roots);
  const item = all.find(x => x.line === line);
  if (item?.box === undefined) throw new OrgError('There is no checkbox on this line');
  const boxes = (x: Item): Item[] => x.children.filter(c => c.box !== undefined);
  if (boxes(item).length) throw new OrgError('This box follows the ones below it; tick those instead');
  item.box = item.box === 'X' ? ' ' : 'X';
  for (let p = item.parent; p; p = p.parent) {
    const below = boxes(p);
    if (p.box === undefined || !below.length) continue;
    p.box = below.every(c => c.box === 'X') ? 'X' : below.every(c => c.box === ' ') ? ' ' : '-';
  }
  const b = new Buffer(doc.lines);
  const count = (xs: Item[]): [number, number] => { const c = xs.filter(x => x.box !== undefined); return [c.filter(x => x.box === 'X').length, c.length]; };
  for (const x of all) {
    let l = doc.lines[x.line];
    if (x.box !== undefined) l = l.replace(ITEM, s => s.replace(/\[[ X-]\]$/, `[${x.box}]`));
    l = l.replace(/\[(?:\d*%|\d*\/\d*)\]/g, c => cookieText(c, count(x.children)));
    if (l !== doc.lines[x.line]) b.set(x.line, l);
  }
  if (h && !countChildren(h)[1]) {
    const was = doc.lines[h.line], is = was.replace(/\[(?:\d*%|\d*\/\d*)\]/g, c => cookieText(c, count(roots)));
    if (is !== was) b.set(h.line, is);
  }
  return b.edits();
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

