// The editor: CodeMirror holds the org text, and decorations draw it as a page. The text is the only state.
import { EditorSelection, EditorState, Range, StateEffect, StateField, TransactionSpec } from '@codemirror/state';
import { Decoration, DecorationSet, EditorView, ViewPlugin, ViewUpdate, WidgetType } from '@codemirror/view';
import { codeFolding, foldedRanges, foldGutter, foldService } from '@codemirror/language';
import { isolateHistory } from '@codemirror/commands';
import * as org from '../../core/src';
import { colours, Token } from './code';
import { app, attempt, esc, hours, midnight, niceStamp } from './app';
import { remote } from './sync';

export const reread = StateEffect.define<null>();
const read = (s: { toString(): string }) => new org.Doc(s.toString().split('\n'), app.config);
/** The parsed notes, kept beside the text and read by everything else. */
export const parsed = StateField.define<org.Doc>({ create: s => read(s.doc), update: (v, tr) => tr.docChanged || tr.effects.some(e => e.is(reread)) ? read(tr.newDoc) : v });
export const doc = () => app.view.state.field(parsed);
export const lineAt = (n: number) => app.view.state.doc.line(n + 1);
export const lastLine = () => app.view.state.doc.lines - 1;
export const cursorLine = () => app.view.state.doc.lineAt(app.view.state.selection.main.head).number - 1;

/** Turn the core's line-based edits into one editor change, so one undo takes it back. */
export function apply(edits: org.Edit[], extra: TransactionSpec = {}) {
  const { doc: text } = app.view.state, at = (p: org.Pos) => p.line >= text.lines ? text.length : text.line(p.line + 1).from + p.ch;
  app.view.dispatch({ changes: edits.map(e => ({ from: at(e.start), to: at(e.end), insert: e.text })), annotations: isolateHistory.of('full'), ...extra });
}

// ---- What is drawn in place of text ----
interface Opt { cls?: string; style?: string; block?: boolean; on?: (e: HTMLElement, v: EditorView) => void }
class Html extends WidgetType {
  constructor(readonly html: string, readonly opt: Opt = {}) { super(); }
  eq(o: Html) { return o.html === this.html && o.opt.cls === this.opt.cls && o.opt.style === this.opt.style; }
  toDOM(v: EditorView) { const e = document.createElement(this.opt.block ? 'div' : 'span'); e.className = this.opt.cls ?? ''; if (this.opt.style) e.style.cssText = this.opt.style; e.innerHTML = this.html; this.opt.on?.(e, v); return e; }
  ignoreEvent() { return true; }
}

// ---- Tables, set like LaTeX booktabs: heavy rules above and below, thin ones between, no vertical lines ----
const EMPHASIS: [RegExp, string][] = [[/(^|\s)\*(\S|\S.*?\S)\*(?=\s|$)/g, 'b'], [/(^|\s)\/(\S|\S.*?\S)\/(?=\s|$)/g, 'i']];
const tableCell = (text: string) => {
  const m = /^\\_( *)(.*)$/.exec(text), deep = m ? Math.max(1, m[1].length / 2) : 0;
  let html = esc(m ? m[2].trim() : text).replace(/\[\[[^\]]+\]\[([^\]]+)\]\]/g, '$1').replace(/\[\[([^\]]+)\]\]/g, '$1');
  for (const [re, tag] of EMPHASIS) html = html.replace(re, `$1<${tag}>$2</${tag}>`);
  return { html, deep };
};
type Row = ReturnType<typeof org.readRow>;
/** Rows as the org core reads them ("rule" for a line of dashes) to an HTML table with the same cells. */
export function bookTable(all: Row[], caption = ''): string {
  const rows = all.filter(r => r === 'rule' || !(r.some(c => /^<[lrc]?\d*>$/.test(c)) && r.every(c => !c || /^<[lrc]?\d*>$/.test(c))));
  while (rows[0] === 'rule') rows.shift(); while (rows[rows.length - 1] === 'rule') rows.pop();
  const cut = rows.indexOf('rule'), head = (cut < 0 ? [] : rows.slice(0, cut)) as string[][], body = cut < 0 ? rows : rows.slice(cut + 1), wide = Math.max(1, ...rows.map(r => r === 'rule' ? 0 : r.length));
  const right = Array.from({ length: wide }, (_, i) => { const x = body.flatMap(r => r !== 'rule' && r[i] ? [r[i]] : []); return x.length > 0 && x.filter(c => /^[*\/]?[-+]?[\d.,:]+(?:e[-+]?\d+)?(?: ?%)?[*\/]?$/i.test(c)).length * 2 >= x.length; });
  const cells = (r: string[], tag: string) => right.map((num, i) => { const { html, deep } = tableCell(r[i] ?? ''); return `<${tag}${num ? ' class="r"' : ''}${deep ? ` style="--d:${deep}"` : ''}>${html}</${tag}>`; }).join('');
  let mid = false; const trs = body.map(r => { if (r === 'rule') { mid = true; return ''; } const t = `<tr${mid ? ' class="mid"' : ''}>${cells(r, 'td')}</tr>`; mid = false; return t; }).join('');
  return `<div class="scroll"><table class="bk">${caption ? `<caption>${caption}</caption>` : ''}${head.length ? `<thead>${head.map(r => `<tr>${cells(r, 'th')}</tr>`).join('')}</thead>` : ''}<tbody>${trs}</tbody></table></div>`;
}
const niceText = (t: string) => { let out = '', at = 0; for (const f of org.timestampsIn(t)) { out += t.slice(at, f.start) + niceStamp(f.stamp); at = f.end; } return out + t.slice(at); };
/** The text of a clock table, which may hold several tables (:step), as HTML. It shows what the file says and works nothing out. */
export function clockHtml(lines: string[]): string {
  let out = '', rows: Row[] = [], caption = '';
  const flush = () => { if (rows.length) { out += bookTable(rows, esc(caption)); caption = ''; } rows = []; };
  for (const l of lines) {
    const c = /^\s*#\+CAPTION:\s*(.*)$/i.exec(l);
    if (org.isTable(l)) { rows.push(org.readRow(l)); continue; }
    flush(); if (c) caption = niceText(c[1]); else if (l.trim() && !/^\s*#\+/.test(l)) caption = niceText(l.trim());
  }
  flush(); return out;
}

// ---- Pieces: drawers, clock tables and tables ----
export interface Piece { kind: 'drawer' | 'clock' | 'table'; start: number; end: number; from: number; to: number; level: number; html: string }
interface Pieces { all: Piece[]; open?: number; set: DecorationSet }
export const opening = StateEffect.define<number>(), closing = StateEffect.define<null>();
/** Each is drawn as one thing, which the cursor can stand on. Enter or Tab opens its text, and it closes when the cursor leaves. */
export const pieces = StateField.define<Pieces>({
  create: s => drawPieces(find(s), undefined, s),
  update(v, tr) {
    if (!tr.docChanged && !tr.selection && !tr.effects.length) return v;
    const fresh = tr.docChanged || tr.effects.some(e => e.is(reread)), all = fresh ? find(tr.state) : v.all, head = tr.state.selection.main.head, at = all.find(p => head >= p.from && head <= p.to);
    let open = v.open === undefined ? undefined : tr.changes.mapPos(v.open);
    for (const e of tr.effects) { if (e.is(opening)) open = e.value; if (e.is(closing)) open = undefined; }
    // Text that has just become a table, such as one being typed, stays text until the cursor leaves it.
    if (tr.docChanged && at && !tr.annotation(remote) && !tr.effects.some(e => e.is(closing)) && !v.all.some(p => tr.changes.mapPos(p.from) === at.from)) open = at.from;
    if (!at || at.from !== open) open = undefined;
    return !fresh && open === v.open && here(v.all, tr.startState) === here(all, tr.state) ? v : drawPieces(all, open, tr.state);
  },
  provide: f => EditorView.decorations.from(f, v => v.set),
});
const here = (all: Piece[], s: EditorState) => { const h = s.selection.main.head; return all.find(p => h >= p.from && h <= p.to)?.from; };
function find(s: EditorState): Piece[] {
  const d = s.field(parsed), all: Piece[] = [], blocks = d.blocks();
  const add = (kind: Piece['kind'], a: number, z: number, level: number, html: string) => all.push({ kind, start: a, end: z, from: s.doc.line(a + 1).from, to: s.doc.line(z + 1).to, level, html });
  for (const h of d.headings) for (const w of d.drawers(h)) {
    const c = d.clocks(h).filter(c => c.line > w.start && c.line < w.end), min = c.reduce((n, c) => n + (c.end ? org.minutesBetween(c.start, c.end) : 0), 0);
    add('drawer', w.start, w.end, h.level, `<button class="o-chip" data-open tabindex="-1">${c.length ? `<b>${hours(min)}</b> clocked in ${c.length} ${c.length === 1 ? 'entry' : 'entries'}${c.some(c => !c.end) ? ', running now' : ''}` : esc(w.name.toLowerCase())}</button>`);
  }
  for (const b of blocks) if (b.name === 'clocktable') add('clock', b.start, b.end, d.headingAt(b.start)?.level ?? 1, clockHtml(d.lines.slice(b.start + 1, b.end)) || '<span class="o-chip">Empty clock table. <b>C-c C-c</b> fills it in.</span>');
  for (let i = 0, k = 0; i < d.lines.length; i++) if (org.isTable(d.lines[i])) {
    let z = i; while (z + 1 < d.lines.length && org.isTable(d.lines[z + 1])) z++;
    while (k < blocks.length && blocks[k].end < i) k++;
    if (!blocks.some(b => i >= b.start && i <= b.end) && !all.some(p => i >= p.start && i <= p.end)) add('table', i, z, d.headingAt(i)?.level ?? 1, bookTable(d.lines.slice(i, z + 1).map(org.readRow)));
    i = z;
  }
  return all.sort((a, b) => a.from - b.from);
}
function drawPieces(all: Piece[], open: number | undefined, s: EditorState): Pieces {
  const at = here(all, s);
  return { all, open, set: Decoration.set(all.filter(p => p.from !== open).map(p => Decoration.replace({ block: true, widget: new Html(p.html, { block: true, cls: `o-block${p.from === at ? ' here' : ''}`, style: `--in:${p.level - 1}`, on: (e, v) => {
    e.onmousedown = ev => { ev.preventDefault(); const l = v.state.doc.lineAt(v.posAtDOM(e)), open = (ev.target as Element).closest('[data-open]') || ev.detail > 1; v.dispatch({ selection: { anchor: l.from }, effects: open ? [opening.of(l.from)] : [] }); v.focus(); };
  } }) }).range(p.from, p.to))) };
}
export const closedAt = (s: EditorState, line: number) => { const f = s.field(pieces, false); return f?.all.find(p => p.from !== f.open && line >= p.start && line <= p.end); };
/** Cursor movement that isn't by line (a search, a click, G) can land inside a closed piece: stand on it instead. */
const stand = EditorState.transactionFilter.of(tr => {
  if (!tr.selection || tr.docChanged || !tr.selection.main.empty || tr.effects.some(e => e.is(opening))) return tr;
  const s = tr.startState, head = tr.selection.main.head, p = closedAt(s, s.doc.lineAt(head).number - 1);
  return p && head !== p.from ? [tr, { selection: EditorSelection.cursor(p.from), sequential: true }] : tr;
});
const onPiece = EditorView.editorAttributes.compute([pieces, 'selection'], s => ({ class: closedAt(s, s.doc.lineAt(s.selection.main.head).number - 1) ? 'on-piece' : '' }));

// ---- Inside a line ----
const EMPH = /(^|[\s('"{\-])([*/_=~+])(?=\S)(.*?\S)\2(?=$|[\s.,;:!?'")}\-\[])/g, KIND: Record<string, string> = { '*': 'o-b', '/': 'o-i', _: 'o-u', '=': 'o-c', '~': 'o-c', '+': 'o-s' };
export const LINK = /\[\[([^\]]+)\](?:\[([^\]]+)\])?\]/g;
const URL = /https?:\/\/[^\s<>\])]*[^\s<>\]).,;:!?'"]/g;
/** The link under a position in a line. */
export const linkAt = (text: string, ch: number) => [...text.matchAll(LINK)].find(m => ch >= m.index && ch < m.index + m[0].length)?.[1] ?? [...text.matchAll(URL)].find(m => ch >= m.index && ch < m.index + m[0].length)?.[0];
const inline = ViewPlugin.fromClass(class {
  decorations: DecorationSet;
  constructor(v: EditorView) { this.decorations = draw(v); }
  update(u: ViewUpdate) { if (u.docChanged || u.viewportChanged || u.selectionSet || u.focusChanged || u.transactions.some(t => t.effects.length)) this.decorations = draw(u.view); }
}, { decorations: p => p.decorations });
/** Room for a checkbox, in em. */
const BOX = 1.45;
/** Only lines on screen are drawn, so long files cost nothing extra. What the cursor is on shows its text. */
function draw(v: EditorView): DecorationSet {
  const d = v.state.field(parsed), out: Range<Decoration>[] = [], sel = v.hasFocus ? v.state.selection.ranges : [];
  const near = (a: number, z: number) => sel.some(r => r.from <= z && r.to >= a);
  const hide = (a: number, z: number) => { if (z > a) out.push(Decoration.replace({}).range(a, z)); };
  const swap = (a: number, z: number, html: string, opt: Opt) => { if (z > a) out.push(Decoration.replace({ widget: new Html(html, opt) }).range(a, z)); };
  const mark = (a: number, z: number, cls: string) => { if (z > a) out.push(Decoration.mark({ class: cls }).range(a, z)); };
  const all = d.blocks(), verb = all.filter(b => /^(src|example|export|comment)$/.test(b.name)), quotes = all.filter(b => /^(quote|verse)$/.test(b.name)), today = midnight(new Date()), code = new Map<number, Token[][]>();
  /** Raw org text: dim, with its dates coloured. */
  const raw = (o: number, a: number, z: number, text: string) => { let at = a; for (const f of org.timestampsIn(text)) { if (f.start < a || f.end > z) continue; mark(o + at, o + f.start, 'o-dim'); mark(o + f.start, o + f.end, 'o-dim o-date'); at = f.end; } mark(o + at, o + z, 'o-dim'); };
  for (const { from, to } of v.visibleRanges) for (let pos = from; pos <= to;) {
    const l = v.state.doc.lineAt(pos), n = l.number - 1, t = l.text, o = l.from; pos = l.to + 1;
    const h = d.headingAt(n), block = verb.find(b => n >= b.start && n <= b.end);
    const row = (cls: string, level: number, hang = 0) => out.push(Decoration.line({ class: cls, attributes: { style: `--in:${level};--hang:${hang}` } }).range(o));
    const rich = (a: number, text: string) => {
      const taken: [number, number][] = [], free = (s: number, z: number) => !taken.some(([x, y]) => s < y && z > x);
      for (const m of text.matchAll(LINK)) {
        const s = a + m.index, z = s + m[0].length; taken.push([s, z]);
        if (near(s, z)) { mark(s, z, 'o-l'); continue; }
        const at = s + (m[2] ? m[1].length + 4 : 2); hide(s, at); mark(at, z - 2, m[2] ? 'o-l o-lt' : 'o-l'); hide(z - 2, z);
      }
      for (const f of org.timestampsIn(text)) { const s = a + f.start, z = a + f.end; if (!free(s, z)) continue; taken.push([s, z]); if (near(s, z)) mark(s, z, 'o-date'); else swap(s, z, esc(niceStamp(f.stamp)), { cls: 'o-date' }); }
      for (const m of text.matchAll(EMPH)) {
        const s = a + m.index + m[1].length, z = a + m.index + m[0].length, code = KIND[m[2]] === 'o-c';
        // A mark may wrap a whole link but not start or end inside one.
        if (taken.some(([x, y]) => (s > x && s < y) || (z > x && z < y) || (code && s < y && z > x))) continue;
        if (code) taken.push([s, z]);
        if (near(s, z)) mark(s, z, KIND[m[2]]); else { hide(s, s + 1); mark(s + 1, z - 1, KIND[m[2]]); hide(z - 1, z); }
      }
      for (const m of text.matchAll(URL)) if (free(a + m.index, a + m.index + m[0].length)) mark(a + m.index, a + m.index + m[0].length, 'o-l');
    };
    if (h?.line === n) {
      const stars = /^\*+[ \t]*/.exec(t)![0].length, done = h.todo?.done; row(`o-h o-h${h.level > 6 ? (h.level - 1) % 6 + 1 : h.level}${done ? ' o-done' : ''}`, h.level - 1);
      if (near(o, o + stars - 1) || stars === t.length) mark(o, o + stars, 'o-dim'); else hide(o, o + stars);
      let a = stars;
      if (h.todo) { mark(o + a, o + a + h.todo.name.length, `o-kw ${done ? 'done' : /^(NEXT|ACTIVE|STRT|STARTED|DOING|PROG\w*|IN-?PROGRESS|\[-\])$/i.test(h.todo.name) ? 'next' : /^(A?WAIT\w*|HOLD|BLOCKED|LATER|SOMEDAY|MAYBE|IDEA|\[\?\])$/i.test(h.todo.name) ? 'wait' : ''}`); a += h.todo.name.length; }
      const g = /[ \t]+(:[^\s]+:)[ \t]*$/.exec(t), z = g && h.tags.length ? Math.max(a, g.index) : t.length;
      if (z < t.length) { if (near(o + z + 1, l.to)) mark(o + z, l.to, 'o-dim'); else swap(o + z, l.to, h.tags.map(x => `<span class="o-tag">${esc(x)}</span>`).join(''), {}); }
      rich(o + a, t.slice(a, z)); continue;
    }
    const level = h ? h.level - 1 : 0;
    if (block) { const edge = n === block.start ? ' o-src1' : n === block.end ? ' o-src2' : ''; row(`o-src${edge}`, level); if (edge) { mark(o, l.to, 'o-dim'); continue; }
      const language = block.name === 'src' ? /^\s*#\+begin_src\s+(\S+)/i.exec(d.lines[block.start])?.[1] : undefined; if (!language || block.end - block.start > 3000) continue;
      let tokens = code.get(block.start); if (!tokens) code.set(block.start, tokens = colours(block.start, language, d.lines.slice(block.start + 1, block.end)));
      for (const [a, z, colour, style] of tokens[n - block.start - 1] ?? []) if (z <= t.length) out.push(Decoration.mark({ attributes: { style: `color:${colour}${style & 1 ? ';font-style:italic' : ''}${style & 2 ? ';font-weight:700' : ''}${style & 4 ? ';text-decoration:underline' : ''}` } }).range(o + a, o + z));
      continue;
    }
    let m = /^#\+title:[ \t]*/i.exec(t);
    if (m) { row('o-title', 0); if (near(o, o + m[0].length) || m[0].length === t.length) mark(o, o + m[0].length, 'o-dim'); else hide(o, o + m[0].length); continue; }
    if (/^[ \t]*#(\+|[ \t]|$)/.test(t) || /^[ \t]*(:[\w-]+:|CLOCK:)/.test(t)) { row('', level); raw(o, 0, t.length, t); continue; }
    if (/^[ \t]*-{5,}[ \t]*$/.test(t)) { row('', level); if (!near(o, l.to)) swap(o, l.to, '', { cls: 'o-rule' }); continue; }
    if (h && /^[ \t]*(SCHEDULED|DEADLINE|CLOSED):/.test(t)) {
      row('', level); const lead = /^[ \t]*/.exec(t)![0].length; if (!near(o, o + lead)) hide(o, o + lead);
      for (const p of t.matchAll(org.PLANNING_ITEM)) {
        const s = o + p.index, z = s + p[0].length, st = org.parseTimestamp(p[2]); if (near(s, z) || !st) { raw(o, p.index, p.index + p[0].length, t); continue; }
        swap(s, z, `${{ SCHEDULED: 'Scheduled', DEADLINE: 'Due', CLOSED: 'Closed' }[p[1]]} <b>${esc(niceStamp(st))}</b>`, { cls: `o-chip o-plan${p[1] !== 'CLOSED' && !h.todo?.done && midnight(org.toDate(st)) < today ? ' late' : ''}` });
      }
      continue;
    }
    m = /^([ \t]*)([-+]|\d+[.)]|(?<=[ \t])\*)([ \t]+|$)(\[[ X-]\](?:[ \t]+|$))?/.exec(t);
    if (m) {
      const deep = m[1].replace(/\t/g, '  ').length / 2, end = o + m[0].length - (m[4]?.length ?? 0), num = /\d/.test(m[2]), wide = num ? Math.max(1.25, .55 + m[2].length * .55) : 1.1; row('', level + deep, m[4] ? wide + BOX : wide);
      if (near(o, end - 1) || end === l.to) mark(o, end, 'o-dim'); else swap(o, end, num ? esc(m[2]) : '•', { cls: 'o-bul', style: `width:${wide}em` });
      if (m[4]) {
        const on = m[4][1] === 'X', half = m[4][1] === '-', z = o + m[0].length;
        if (!near(end, end + 2)) swap(end, z, `<input type="checkbox" class="o-box${half ? ' half' : ''}" aria-label="Done"${on ? ' checked' : ''} tabindex="-1">`, { on: (e, v) => { (e.firstChild as HTMLElement).onmousedown = ev => { ev.preventDefault(); if (!v.state.readOnly) attempt(() => apply(org.toggleCheckbox(doc(), v.state.doc.lineAt(v.posAtDOM(e)).number - 1))); }; } });
        if (on) mark(z, l.to, 'o-ticked');
      }
      rich(o + m[0].length, t.slice(m[0].length)); continue;
    }
    const lead = /^[ \t]*/.exec(t)![0].length, quoted = quotes.some(b => n > b.start && n < b.end); if (org.isTable(t)) { row('o-src', level); continue; } // as typed, so that the columns stay in line
    row(quoted ? 'o-quote' : '', level);
    if (lead && lead < t.length && !near(o, o + lead - 1)) hide(o, o + lead);
    rich(o + lead, t.slice(lead));
  }
  return Decoration.set(out, true);
}

// ---- Folding ----
export const foldOf = (s: EditorState, f: { start: number; end: number }) => ({ from: s.doc.line(f.start + 1).to, to: s.doc.line(f.end + 1).to });
export interface Shut { from: number; to: number; start: number; end: number }
export const folded = (): Shut[] => { const out: Shut[] = [], s = app.view.state; foldedRanges(s).between(0, s.doc.length, (from, to) => { out.push({ from, to, start: s.doc.lineAt(from).number - 1, end: s.doc.lineAt(to).number - 1 }); }); return out; };
const foldTable = new WeakMap<org.Doc, Map<number, org.Fold>>();
/** Headings that can fold, by line. Worked out once for each version of the text. */
export function foldsOf(d: org.Doc): Map<number, org.Fold> { let m = foldTable.get(d); if (!m) foldTable.set(d, m = new Map(org.folds(d).filter(f => f.kind !== 'drawer').map(f => [f.start, f]))); return m; }
const folding = [
  codeFolding({ placeholderText: ' …' }),
  foldService.of((s, from) => { const f = foldsOf(s.field(parsed)).get(s.doc.lineAt(from).number - 1); return f ? foldOf(s, f) : null; }),
  foldGutter({ openText: '▾', closedText: '▸' }),
];
export const rendered = [parsed, pieces, stand, onPiece, inline, folding];
