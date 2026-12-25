// Python source blocks as one program: the file as a script (tangling), and the file as Python with every line where it
// is in the notes, for editor tools that only know Python.
import { OrgError } from './buffer';
import { Doc, indentOf, plainTitle } from './parse';
import { Args, blockArgs, normaliseLanguage, SrcBlock, srcBlocks } from './run';

export const isPython = (b: SrcBlock) => normaliseLanguage(b.language) === 'python';
export const pythonBlocks = (doc: Doc, from?: number, to?: number): SrcBlock[] => srcBlocks(doc, from, to).filter(isPython);
/** Blocks that a run of several goes through: not those with :eval no or never, nor those under a COMMENT heading. */
export const runnable = (doc: Doc, blocks: SrcBlock[]): SrcBlock[] => blocks.filter(b => b.code.trim() && !/^(no|never)/.test(blockArgs(doc, b).eval ?? '') && !commented(doc, b.start));

/** The Python block whose code a line is in, not its #+begin_src and #+end_src lines. */
export function pythonAt(doc: Doc, line: number): SrcBlock | undefined {
  const b = doc.blocks().find(b => b.name === 'src' && line > b.start && line < b.end);
  return b && pythonBlocks(doc, b.start, b.start + 1)[0];
}

/** IPython's own lines (%matplotlib inline, !pip install), which aren't Python. Only at the start of a line and outside of long strings. */
function magics(lines: string[]): Set<number> {
  const out = new Set<number>(); let quote: string | undefined;
  if (/^%%[A-Za-z]/.test(lines.find(l => l.trim()) ?? '')) return new Set(lines.keys()); // a cell magic takes the whole block
  lines.forEach((l, i) => {
    if (!quote && /^(%[A-Za-z]|![^=\s])/.test(l)) { out.add(i); return; }
    // Go through the line for a long string that starts or ends on it, passing over short strings and comments.
    for (const m of l.matchAll(/\\.|"""|'''|"(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*'|#.*/g)) {
      if (quote) { if (m[0] === quote) quote = undefined; else if (m[0].includes(quote)) quote = undefined; }
      else if (m[0] === '"""' || m[0] === "'''") quote = m[0];
    }
  });
  return out;
}

// ---- The file as Python, line for line -------------------------------------------

/** Python with the notes' line numbers: every line that isn't Python code is empty. */
export interface Shadow {
  text: string;
  /** What was taken off the start of each line of code (the block's indentation, org's comma), or -1 where there is no code. */
  cut: number[];
}
export function shadow(doc: Doc): Shadow {
  const out: string[] = doc.lines.map(() => ''), cut: number[] = doc.lines.map(() => -1);
  for (const b of pythonBlocks(doc)) {
    const code = b.code.split('\n'), own = magics(code);
    for (let i = b.start + 1; i < b.end; i++) { const c = code[i - b.start - 1]; cut[i] = doc.lines[i].length - c.length; out[i] = own.has(i - b.start - 1) ? '#' + c.slice(1) : c; }
  }
  return { text: out.join('\n') + '\n', cut };
}

// ---- Tangling --------------------------------------------------------------------

export interface Tangled { /** As written after :tangle, or undefined for the file's own script. */ target?: string; language: string; text: string; blocks: number }

/** How a line comment starts, for languages whose text around the code can be kept. */
const COMMENT: Record<string, string> = { python: '#', sh: '#', bash: '#', zsh: '#', fish: '#', ruby: '#', perl: '#', R: '#', julia: '#', elixir: '#', yaml: '#', toml: '#', conf: '#', make: '#', javascript: '//', typescript: '//', c: '//', cpp: '//', 'C++': '//', java: '//', rust: '//', go: '//', swift: '//', php: '//', lua: '--', sql: '--', haskell: '--' };
export const TANGLED = /^\S+ Tangled from .* by Org Workbench\b/m;

const commented = (doc: Doc, line: number) => { for (let h = doc.headingAt(line); h; h = h.parent) if (/^COMMENT(?:[ \t]|$)/.test(h.title)) return true; return false; };
/** Links as words: the description, with the address after it when it leads out of the notes. */
const readable = (s: string) => s.replace(/\[\[([^\]]+)\](?:\[([^\]]+)\])?\]/g, (_, to: string, words?: string) => !words ? to : /^\w[\w+.-]*:/.test(to) && !/^(id|file):/.test(to) ? `${words} (${to})` : words);

/** A heading and the text under it, as lines for a comment. */
interface Section { title?: string; level: number; lines: string[] }
/** The text between two blocks, by heading. Bookkeeping (drawers, dates, clocks, #+ lines, results) is left out. */
function prose(doc: Doc, from: number, to: number, skip: (line: number) => boolean): Section[] {
  const out: Section[] = [{ level: 0, lines: [] }];
  for (let i = from; i < to; i++) {
    const l = doc.lines[i];
    if (skip(i) || commented(doc, i)) continue;
    const h = doc.headingAt(i);
    if (h?.line === i) out.push({ title: readable(plainTitle(h)).trim(), level: h.level, lines: [] });
    else if (!/^[ \t]*#(\+|[ \t]|$)/.test(l)) out[out.length - 1].lines.push(readable(l.trimEnd()));
  }
  // The text's common indentation goes, and blank lines at the ends and in a row.
  for (const s of out) {
    const common = Math.min(...s.lines.filter(Boolean).map(l => indentOf(l).length), Infinity), kept: string[] = [];
    for (const l of s.lines) if (l || kept[kept.length - 1]) kept.push(l && l.slice(common));
    while (kept.length && !kept[kept.length - 1]) kept.pop();
    s.lines = kept;
  }
  return out.filter(s => s.title !== undefined || s.lines.length);
}

/** The comments above a block. Its nearest heading names the cell; headings and text from before that go above the cell's marker. */
function around(mark: string | undefined, sections: Section[], cell: boolean, name?: string): string[] {
  if (!mark) return [];
  const write = (l: string) => (l ? `${mark} ${l}` : mark), own = sections[sections.length - 1], out: string[] = [];
  for (const s of sections.slice(0, -1)) out.push(...(s.title === undefined ? [] : [write(`${'*'.repeat(s.level)} ${s.title}`)]), ...s.lines.map(write), '');
  const title = own?.title || name;
  if (cell) out.push(`# %%${title ? ` ${title}` : ''}`); else if (own?.title) out.push(write(`${'*'.repeat(own.level)} ${own.title}`));
  return [...out, ...(own?.lines ?? []).map(write)];
}

/**
 * The scripts a file of notes stands for. Every Python block goes into the file's own script, unless it says otherwise:
 * ":tangle no" leaves it out and ":tangle other.py" puts it in another file. Blocks in other languages are only written
 * where they say so. The text before a block goes along with it as comments, unless it has ":comments no".
 */
export function tangle(doc: Doc, name: string): Tangled[] {
  interface Out { target?: string; language: string; parts: string[]; blocks: number }
  const files = new Map<string, Out>(), blocks = srcBlocks(doc), hidden = new Set<number>();
  const hide = (a: number, z: number) => { for (let i = a; i <= z; i++) hidden.add(i); };
  for (const b of blocks) { hide(b.first, b.end); if (b.results) hide(b.results.start, b.results.end); }
  for (const b of doc.blocks()) if (/^(clocktable|columnview|comment|export)$/.test(b.name)) hide(b.start, b.end);
  for (const h of doc.headings) { const p = doc.planningLine(h); if (p !== undefined) hidden.add(p); for (const d of doc.drawers(h)) hide(d.start, d.end); for (const c of doc.clocks(h)) hidden.add(c.line); }
  const skip = (i: number) => hidden.has(i);

  let from = 0, last: { out: Out; args: Args } | undefined;
  for (const b of blocks) {
    const args = blockArgs(doc, b), language = normaliseLanguage(b.language), set = args.tangle, python = language === 'python';
    const no = set === 'no' || (!python && (set === undefined || set === '')) || commented(doc, b.start);
    if (no || !b.code.trim()) continue; // the text before it goes on to the next block
    if (set === 'yes' && !python) throw new OrgError(`Line ${b.start + 1}: ":tangle yes" only works for Python. Give the ${b.language} block a file name`);
    const target = set === undefined || set === 'yes' || set === '' ? undefined : set, key = target ?? '';
    let out = files.get(key);
    if (!out) files.set(key, out = { target, language, parts: [], blocks: 0 });
    const code = b.code.split('\n'), own = python ? magics(code) : new Set<number>();
    while (code.length && !code[code.length - 1].trim()) code.pop();
    out.parts.push([...around(COMMENT[language], args.comments === 'no' ? [] : prose(doc, from, b.start, skip), python, b.name), ...code.map((l, i) => (own.has(i) ? `# ${l}` : l))].join('\n'));
    out.blocks++; from = b.end + 1; last = { out, args };
  }
  if (last && last.args.comments !== 'no') {
    const after = around(COMMENT[last.out.language], prose(doc, from, doc.end, skip), last.out.language === 'python');
    if (after.length > 1) last.out.parts.push(after.join('\n'));
  }
  const docTitle = doc.lines.map(l => /^#\+title:[ \t]*(.+?)[ \t]*$/i.exec(l)?.[1]).find(Boolean);
  return [...files.values()].map(f => {
    const mark = COMMENT[f.language], top = mark ? [...(docTitle && !f.target ? [`${mark} ${docTitle}`] : []), `${mark} Tangled from ${name} by Org Workbench. Changes made here are lost the next time.`, ''] : [];
    return { target: f.target, language: f.language, blocks: f.blocks, text: [...top, f.parts.join('\n\n')].join('\n') + '\n' };
  });
}
