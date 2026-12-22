// The gutter on the left of the page: line numbers, and git's changes as VS Code marks them. Both are optional
// (org.rendered.lineNumbers, org.rendered.gitGutter; SPC t l and SPC t g).
import { Compartment, EditorState, Extension, StateEffect, StateField } from '@codemirror/state';
import { BlockInfo, EditorView, gutter, GutterMarker, ViewPlugin, ViewUpdate } from '@codemirror/view';
import { foldedRanges } from '@codemirror/language';
import { lineChanges } from '../../core/src';
import { app } from './app';
import { parsed, pieces } from './notes';

export type Numbers = 'on' | 'relative' | 'off';
export const room = new Compartment();

// ---- Line numbers ----
/** Lines hidden by folds and closed pieces, so that relative numbers count lines on screen, as Vim does over folds. */
interface Hidden { from: Int32Array; to: Int32Array; before: Int32Array }
let hiddenFor: { folds: unknown; pieces: unknown; hidden: Hidden } | undefined;
function hidden(s: EditorState): Hidden {
  const folds = foldedRanges(s), p = s.field(pieces);
  if (hiddenFor?.folds === folds && hiddenFor.pieces === p) return hiddenFor.hidden;
  const spans: [number, number][] = [];
  folds.between(0, s.doc.length, (a, z) => { spans.push([s.doc.lineAt(a).number, s.doc.lineAt(z).number - 1]); }); // 0-based lines after the first
  for (const x of p.all) if (x.from !== p.open && x.end > x.start) spans.push([x.start + 1, x.end]);
  spans.sort((x, y) => x[0] - y[0]);
  const merged: [number, number][] = [];
  for (const [a, z] of spans) { const last = merged[merged.length - 1]; if (last && a <= last[1] + 1) last[1] = Math.max(last[1], z); else if (z >= a) merged.push([a, z]); }
  const h: Hidden = { from: new Int32Array(merged.length), to: new Int32Array(merged.length), before: new Int32Array(merged.length + 1) };
  merged.forEach(([a, z], i) => { h.from[i] = a; h.to[i] = z; h.before[i + 1] = h.before[i] + z - a + 1; });
  hiddenFor = { folds, pieces: p, hidden: h };
  return h;
}
/** How many lines above this one are hidden. */
function hiddenAbove(h: Hidden, line: number) {
  let lo = 0, hi = h.from.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (h.from[mid] < line) lo = mid + 1; else hi = mid; }
  return lo && h.to[lo - 1] >= line ? h.before[lo - 1] + line - h.from[lo - 1] : h.before[lo];
}
/** The line that rows on screen are counted from. */
const cursorRow = (s: EditorState) => s.doc.lineAt(s.selection.main.head).number - 1;

class LineNo extends GutterMarker {
  constructor(readonly text: string, readonly here: boolean) { super(); }
  eq(o: LineNo) { return o.text === this.text && o.here === this.here; }
  toDOM() { const e = document.createElement('span'); e.textContent = this.text; if (this.here) e.className = 'here'; return e; }
}
function numberAt(view: EditorView, block: BlockInfo, how: Numbers) {
  const s = view.state, n = s.doc.lineAt(block.from).number - 1, c = cursorRow(s);
  if (how === 'on' || n === c) return new LineNo(String(n + 1), n === c);
  const h = hidden(s); return new LineNo(String(Math.abs((n - hiddenAbove(h, n)) - (c - hiddenAbove(h, c)))), false);
}
const numbers = (how: Numbers) => gutter({
  class: 'o-numbers',
  lineMarker: (view, block) => numberAt(view, block, how),
  widgetMarker: (view, _w, block) => numberAt(view, block, how), // a drawer, a table: the number of its first line
  lineMarkerChange: u => u.selectionSet && cursorRow(u.state) !== cursorRow(u.startState),
  initialSpacer: view => new LineNo(String(view.state.doc.lines), false),
  updateSpacer: (spacer, u) => { const t = String(u.state.doc.lines); return (spacer as LineNo).text.length === t.length ? spacer : new LineNo(t, false); },
});

// ---- Git ----
/** The file as git has it in the index, which is what VS Code's gutter compares with. Undefined: not in git. */
let base: string[] | undefined;
const based = StateEffect.define<null>();
export function setBase(text: string | undefined | null) { base = typeof text === 'string' ? text.split(/\r\n?|\n/) : undefined; app.view?.dispatch({ effects: based.of(null) }); }

interface Mark { kind: 'added' | 'modified' | 'deleted' | 'top'; from: number; to: number }
const setMarks = StateEffect.define<Mark[]>();
/** The changes, as places in the text, so that they move with typing until they are worked out again. */
const marks = StateField.define<Mark[]>({
  create: () => [],
  update(v, tr) {
    for (const e of tr.effects) if (e.is(setMarks)) return e.value;
    return tr.docChanged && v.length ? v.map(m => ({ kind: m.kind, from: tr.changes.mapPos(m.from), to: tr.changes.mapPos(m.to) })) : v;
  },
});
/** Worked out again a moment after typing stops, against the lines the page already has. Only changed lines cost anything. */
const differ = ViewPlugin.fromClass(class {
  timer?: ReturnType<typeof setTimeout>;
  constructor(readonly view: EditorView) { this.soon(0); }
  update(u: ViewUpdate) { if (u.docChanged || u.transactions.some(t => t.effects.some(e => e.is(based)))) this.soon(u.docChanged ? 250 : 0); }
  soon(ms: number) { clearTimeout(this.timer); this.timer = setTimeout(() => this.run(), ms); }
  run() {
    const s = this.view.state, d = s.doc, out: Mark[] = [];
    if (base) for (const c of lineChanges(base, s.field(parsed).lines)) {
      if (c.kind !== 'deleted') out.push({ kind: c.kind, from: d.line(c.start + 1).from, to: d.line(c.end + 1).to });
      else if (c.start < 0) out.push({ kind: 'top', from: 0, to: 0 });
      else { const at = d.line(c.start + 1).to; out.push({ kind: 'deleted', from: at, to: at }); }
    }
    const now = s.field(marks);
    if (out.length || now.length) this.view.dispatch({ effects: setMarks.of(out) });
  }
  destroy() { clearTimeout(this.timer); }
});
class Change extends GutterMarker {
  constructor(readonly kind: string) { super(); }
  eq(o: Change) { return o.kind === this.kind; }
  toDOM() { const e = document.createElement('span'); e.className = `o-git ${this.kind}`; return e; }
}
const CHANGE = Object.fromEntries(['added', 'modified', 'deleted', 'top', 'deleted top'].map(k => [k, new Change(k)]));
/** A line's mark. A folded heading or a closed drawer stands for all its lines, so it shows what changed under it too. */
function changeAt(view: EditorView, block: BlockInfo) {
  const all = view.state.field(marks); if (!all.length) return null;
  let lo = 0, hi = all.length; while (lo < hi) { const mid = (lo + hi) >> 1; if (all[mid].to < block.from) lo = mid + 1; else hi = mid; }
  let bar: string | undefined, top = false, bottom = false;
  for (let i = lo; i < all.length && all[i].from <= block.to; i++) {
    const m = all[i];
    if (m.kind === 'top') top = true;
    else if (m.kind === 'deleted') { if (m.from >= block.to) bottom = true; else bar = 'modified'; } // deleted inside folded text: it changed
    else bar = bar === 'modified' || (bar && bar !== m.kind) ? 'modified' : m.kind;
  }
  if (bar) return CHANGE[bar];
  return bottom ? CHANGE[top ? 'deleted top' : 'deleted'] : top ? CHANGE.top : null;
}
const git = [differ, gutter({
  class: 'o-gitGutter',
  lineMarker: changeAt,
  widgetMarker: (view, _w, block) => changeAt(view, block),
  lineMarkerChange: u => u.state.field(marks, false) !== u.startState.field(marks, false),
  initialSpacer: () => CHANGE.added,
})];

/** What goes in the gutter, as the settings say. Comes before the fold arrows. */
export function gutterFor(s: { lineNumbers?: Numbers; gitGutter?: boolean }): Extension {
  return [s.lineNumbers && s.lineNumbers !== 'off' ? numbers(s.lineNumbers) : [], s.gitGutter ? git : []];
}
/** Always there, so that the changes are kept while the gutter is switched off and on. */
export const gitState = marks;
