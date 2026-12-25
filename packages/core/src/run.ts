// Running source blocks, in the spirit of org-babel: what to run, with which program, and where its output goes.
// Running it is up to the host; this file only reads and writes org text.
import { Buffer, Edit, OrgError } from './buffer';
import { Doc, Heading, indentOf } from './parse';
import { formatTable, Row } from './table';

/** Header arguments, by name without the colon. */
export type Args = Record<string, string>;

export interface SrcBlock {
  /** The #+begin_src line. */
  start: number;
  /** The #+end_src line. */
  end: number;
  /** First of the #+name and #+header lines above it, or `start`. */
  first: number;
  language: string;
  /** The #+begin_src line, trimmed. */
  header: string;
  name?: string;
  indent: string;
  /** The code, without the block's indentation and with org's commas taken out. */
  code: string;
  /** Where its #+RESULTS: are, if it has any. */
  results?: { start: number; end: number };
}

/** How a block's program was chosen. A conda environment, or a command that is one folder, is left to the host to turn into a program. */
export interface Interpreter { from: 'block' | 'settings' | 'default'; kind: 'command' | 'conda'; value: string }

export interface RunPlan {
  block: SrcBlock;
  args: Args;
  /** The words of :results, after merging. */
  results: Set<string>;
  /** Normalised language. */
  language: string;
  interpreter: Interpreter;
  /** File extension for the code, so that the program knows what it is reading. */
  extension: string;
}

// ---- Languages -------------------------------------------------------------

const ALIASES: Record<string, string> = { py: 'python', python3: 'python', ipython: 'python', 'jupyter-python': 'python', shell: 'sh', js: 'javascript', node: 'javascript', ts: 'typescript', r: 'R', rscript: 'R', jl: 'julia', rb: 'ruby', pl: 'perl', osascript: 'applescript' };
/** Programs used when neither the block nor the settings name one. `{file}` is the code; without it, the file goes last. */
export const DEFAULT_INTERPRETERS: Record<string, string> = {
  python: 'python3', sh: 'sh', bash: 'bash', zsh: 'zsh', fish: 'fish', javascript: 'node', typescript: 'node', ruby: 'ruby', perl: 'perl',
  lua: 'lua', julia: 'julia', R: 'Rscript', php: 'php', applescript: 'osascript', swift: 'swift', elixir: 'elixir', racket: 'racket',
};
const EXTENSIONS: Record<string, string> = { python: 'py', sh: 'sh', bash: 'sh', zsh: 'zsh', fish: 'fish', javascript: 'mjs', typescript: 'ts', ruby: 'rb', perl: 'pl', lua: 'lua', julia: 'jl', R: 'R', php: 'php', applescript: 'applescript', swift: 'swift', elixir: 'exs', racket: 'rkt' };

export const normaliseLanguage = (l: string) => ALIASES[l.toLowerCase()] ?? (l.toLowerCase() === 'r' ? 'R' : l);

// ---- Header arguments --------------------------------------------------------

/** Read ":key value :other more words" into { key: 'value', other: 'more words' }. Quotes keep spaces together and are taken off. */
export function parseArgs(text: string): Args {
  const out: Args = {};
  let key: string | undefined, words: string[] = [];
  const done = () => { if (key) out[key] = words.length === 1 ? unquote(words[0]) : words.join(' '); };
  for (const m of text.matchAll(/"(?:[^"\\]|\\.)*"|'[^']*'|\S+/g)) {
    const w = m[0];
    if (/^:[^\s:]/.test(w) && w[0] === ':') { done(); key = w.slice(1).toLowerCase(); words = []; }
    else if (key) words.push(w);
  }
  done();
  return out;
}
const unquote = (s: string) => /^"(.*)"$/s.test(s) ? s.slice(1, -1).replace(/\\(.)/g, '$1') : /^'(.*)'$/s.test(s) ? s.slice(1, -1) : s;
const quote = (s: string) => /^[^\s"']+$/.test(s) ? s : `"${s.replace(/["\\]/g, '\\$&')}"`;

/** Words of :results, each in one of these groups. A later word replaces an earlier one of the same group, as in org. */
const RESULT_GROUPS = [['output', 'value'], ['table', 'verbatim', 'scalar', 'list'], ['raw', 'drawer', 'org', 'code'], ['replace', 'silent', 'none', 'append']];
const INTERPRETER_KEYS = ['interpreter', 'python', 'conda'];

function mergeArgs(into: Args, layer: Args, language: string): void {
  // One layer's way of naming the program replaces a lower layer's, whichever way that was.
  const names = Object.keys(layer).filter(k => k === 'interpreter' || k === 'conda' || (k === 'python' && language === 'python'));
  if (names.length) for (const k of INTERPRETER_KEYS) delete into[k];
  for (const [k, v] of Object.entries(layer)) {
    if (k !== 'results' || !into.results) { into[k] = v; continue; }
    const words = into.results.split(/\s+/).filter(Boolean);
    for (const w of v.split(/\s+/).filter(Boolean)) {
      const group = RESULT_GROUPS.find(g => g.includes(w));
      const keep = words.filter(x => !(group ?? [w]).includes(x));
      words.length = 0; words.push(...keep, w);
    }
    into.results = words.join(' ');
  }
}

/** File-wide header arguments: #+PROPERTY: header-args[:lang] … */
function fileArgs(doc: Doc, language: string): Args[] {
  const general: Args[] = [], own: Args[] = [];
  for (let i = 0; i < doc.end; i++) {
    const l = doc.lines[i];
    if (l.charCodeAt(0) !== 35 && !/^[ \t]+#\+/.test(l)) continue;
    const m = /^[ \t]*#\+PROPERTY:[ \t]+header-args(?::(\S+?))?\+?[ \t]+(.*)$/i.exec(l);
    if (!m) continue;
    if (!m[1]) general.push(parseArgs(m[2]));
    else if (normaliseLanguage(m[1]) === language) own.push(parseArgs(m[2]));
  }
  return [...general, ...own];
}

/** :header-args: properties of the block's heading and those above it, outermost first. */
function headingArgs(doc: Doc, line: number, language: string, written: string): Args[] {
  const chain: Heading[] = [];
  for (let h = doc.headingAt(line); h; h = h.parent) chain.unshift(h);
  const out: Args[] = [];
  for (const h of chain) {
    for (const name of ['header-args', `header-args:${written}`, ...(written !== language ? [`header-args:${language}`] : [])]) {
      const v = doc.property(h, name) ?? doc.property(h, name + '+');
      if (v) out.push(parseArgs(v));
    }
  }
  return out;
}

// ---- Finding blocks ----------------------------------------------------------

const BEGIN = /^([ \t]*)#\+begin_src(?:[ \t]+([^\s:]\S*))?(.*)$/i;
const ABOVE = /^[ \t]*#\+(name|headers?):[ \t]*(.*)$/i;
const RESULTS = /^[ \t]*#\+RESULTS(?:\[[^\]]*\])?:[ \t]*(.*?)[ \t]*$/i;

function readBlock(doc: Doc, start: number, end: number): SrcBlock {
  const m = BEGIN.exec(doc.lines[start])!;
  let first = start, name: string | undefined;
  while (first > 0 && ABOVE.test(doc.lines[first - 1])) {
    first--;
    const a = ABOVE.exec(doc.lines[first])!;
    if (a[1].toLowerCase() === 'name' && name === undefined) name = a[2].trim();
  }
  const indent = m[1], body = doc.lines.slice(start + 1, end);
  const common = Math.min(...body.filter(l => l.trim()).map(l => indentOf(l).length), Infinity);
  const cut = common === Infinity ? 0 : common;
  const code = body.map(l => l.slice(Math.min(cut, indentOf(l).length)).replace(/^([ \t]*),(?=,*(\*|#\+))/, '$1')).join('\n');
  return { start, end, first, language: m[2] ?? '', header: doc.lines[start].trim(), name, indent, code, results: findResults(doc, end) };
}

/** The #+RESULTS: that belong to a block ending at `end`, and how far they go. */
function findResults(doc: Doc, end: number): { start: number; end: number } | undefined {
  let i = end + 1;
  while (i < doc.end && !doc.lines[i].trim()) i++;
  if (i >= doc.end || !RESULTS.test(doc.lines[i])) return undefined;
  return { start: i, end: resultsEnd(doc, i) };
}
function resultsEnd(doc: Doc, at: number): number {
  const lines = doc.lines, next = at + 1, l = lines[next];
  if (next >= doc.end || !l.trim() || /^\*+[ \t]/.test(l)) return at;
  let m: RegExpExecArray | null;
  if ((m = /^[ \t]*#\+begin_(\S+)/i.exec(l))) {
    const close = new RegExp(`^[ \\t]*#\\+end_${m[1].replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[ \\t]*$`, 'i');
    for (let j = next + 1; j < doc.end; j++) { if (close.test(lines[j])) return j; if (/^\*+[ \t]/.test(lines[j])) break; }
    return next;
  }
  if (/^[ \t]*:[\w-]+:[ \t]*$/.test(l)) {
    for (let j = next + 1; j < doc.end; j++) { if (/^[ \t]*:END:[ \t]*$/i.test(lines[j])) return j; if (/^\*+[ \t]/.test(lines[j])) break; }
    return next;
  }
  const same = /^[ \t]*:(?:[ \t]|$)/.test(l) ? (s: string) => /^[ \t]*:(?:[ \t]|$)/.test(s)
    : /^[ \t]*\|/.test(l) ? (s: string) => /^[ \t]*(\||#\+TBLFM:)/i.test(s)
    : (s: string) => !!s.trim() && !/^\*+[ \t]/.test(s); // raw: up to a blank line
  let j = next;
  while (j + 1 < doc.end && same(lines[j + 1])) j++;
  return j;
}

/** Every source block, top to bottom. */
export function srcBlocks(doc: Doc, from = 0, to = doc.end): SrcBlock[] {
  return doc.blocks().filter(b => b.name === 'src' && b.start >= from && b.start < to).map(b => readBlock(doc, b.start, b.end));
}

/** The source block at a line: in it, on a #+name or #+header line above it, or in its results. */
export function srcBlockAt(doc: Doc, line: number): SrcBlock | undefined {
  for (const b of doc.blocks()) {
    if (b.name !== 'src') continue;
    if (b.start > line + 20) break; // in order, and only a few #+header lines can come before one
    if (line > b.end) {
      const r = findResults(doc, b.end);
      if (r && line >= r.start && line <= r.end) return readBlock(doc, b.start, b.end);
      continue;
    }
    if (line >= b.start) return readBlock(doc, b.start, b.end);
    const r = readBlock(doc, b.start, b.end);
    if (line >= r.first) return r;
  }
  return undefined;
}

/** The same block after the text has changed: same header line and code, as near as possible to where it was. */
export function findAgain(doc: Doc, was: SrcBlock): SrcBlock | undefined {
  let best: SrcBlock | undefined;
  for (const b of srcBlocks(doc)) {
    if (b.code !== was.code || b.header !== was.header) continue;
    if (!best || Math.abs(b.start - was.start) < Math.abs(best.start - was.start)) best = b;
  }
  return best;
}

// ---- Planning a run ------------------------------------------------------------

export interface RunSettings { interpreters: Record<string, string> }

/** Everything needed to run the block at a line, apart from running it. */
export function planRun(doc: Doc, line: number, settings: RunSettings): RunPlan {
  const block = srcBlockAt(doc, line);
  if (!block) throw new OrgError('No source block here');
  return planBlock(doc, block, settings);
}

/** A block's header arguments: those for the file, its headings, #+header lines and its own, where a later one wins. */
export function blockArgs(doc: Doc, block: SrcBlock): Args {
  const written = block.language, language = normaliseLanguage(written), args: Args = { results: 'output replace' };
  const layers = [...fileArgs(doc, language), ...headingArgs(doc, block.start, language, written)];
  for (let i = block.first; i < block.start; i++) { const a = ABOVE.exec(doc.lines[i])!; if (a[1].toLowerCase() !== 'name') layers.push(parseArgs(a[2])); }
  layers.push(parseArgs(BEGIN.exec(doc.lines[block.start])![3]));
  for (const l of layers) mergeArgs(args, l, language);
  return args;
}

export function planBlock(doc: Doc, block: SrcBlock, settings: RunSettings): RunPlan {
  const written = block.language;
  if (!written) throw new OrgError('This block has no language. Write it after #+begin_src');
  const language = normaliseLanguage(written), args = blockArgs(doc, block);
  const results = new Set(args.results.split(/\s+/).filter(Boolean));
  return { block, args, results, language, interpreter: interpreterOf(args, language, written, settings), extension: EXTENSIONS[language] ?? 'txt' };
}

function interpreterOf(args: Args, language: string, written: string, settings: RunSettings): Interpreter {
  if (args.conda) return { from: 'block', kind: 'conda', value: args.conda };
  const own = args.interpreter ?? (language === 'python' ? args.python : undefined);
  if (own) return { from: 'block', kind: 'command', value: own };
  const set = settings.interpreters[written] ?? settings.interpreters[language] ?? settings.interpreters[language.toLowerCase()];
  if (set) return /^conda:/.test(set) ? { from: 'settings', kind: 'conda', value: set.slice(6).trim() } : { from: 'settings', kind: 'command', value: set };
  const def = DEFAULT_INTERPRETERS[language];
  if (!def) throw new OrgError(`No program is known for "${written}" blocks. Give one with :interpreter, or under "run" → "interpreters" in the Org settings file`);
  return { from: 'default', kind: 'command', value: def };
}

/** Split a command line into words, as a shell would for plain words and quotes (nothing else). */
export function splitCommand(s: string): string[] {
  const out: string[] = [];
  for (const m of s.trim().matchAll(/(?:"(?:[^"\\]|\\.)*"|'[^']*'|[^\s"']+)+/g)) {
    out.push(m[0].replace(/"((?:[^"\\]|\\.)*)"|'([^']*)'/g, (_, d, q) => d !== undefined ? d.replace(/\\(.)/g, '$1') : q));
  }
  return out;
}

// ---- Results -----------------------------------------------------------------

/** Fewer lines than this are written as ": " lines; more go in an example block. */
const MIN_BLOCK = 10;

/** Output as the lines that go under #+RESULTS:. */
export function resultLines(output: string, results: Set<string>, indent = ''): string[] {
  const text = output.replace(/\r\n?/g, '\n').replace(/\n+$/, '');
  let body: string[];
  if (results.has('table')) body = toTable(text);
  else if (results.has('raw') || results.has('org') || results.has('drawer')) body = text ? text.split('\n') : [];
  else if (!text) body = [];
  else {
    const lines = text.split('\n');
    body = lines.length < MIN_BLOCK && !results.has('code')
      ? lines.map(l => (l ? ': ' + l : ':'))
      : [results.has('code') ? '#+begin_src' : '#+begin_example', ...lines.map(l => (/^[ \t]*,*(\*|#\+)/.test(l) ? ',' + l : l)), results.has('code') ? '#+end_src' : '#+end_example'];
  }
  if (results.has('drawer')) body = [':RESULTS:', ...body, ':END:'];
  return body.map(l => (l ? indent + l : l));
}

/** Tab-separated or comma-separated output as an org table. A line of dashes becomes a rule. */
function toTable(text: string): string[] {
  if (!text) return [];
  const lines = text.split('\n');
  if (lines.every(l => /^[ \t]*\|/.test(l) || !l.trim())) return formatTable(lines.filter(l => l.trim()).map(l => (/^\s*\|-/.test(l) ? 'rule' : l.trim().replace(/^\||\|$/g, '').split('|').map(c => c.trim()))));
  const sep = lines.some(l => l.includes('\t')) ? '\t' : lines.some(l => l.includes(',')) ? ',' : /\s+/;
  const rows: Row[] = lines.filter(l => l.trim()).map(l => (/^-{3,}$/.test(l.trim()) ? 'rule' : l.split(sep).map(c => c.trim().replace(/\|/g, '\\vert{}'))));
  return formatTable(rows);
}

/** Write a block's results, replacing those it had. `null` takes them away. */
export function setResults(doc: Doc, block: SrcBlock, body: string[] | null): Edit[] {
  const b = new Buffer(doc.lines), r = block.results;
  if (body === null) {
    if (!r) return [];
    let from = r.start;
    while (from - 1 > block.end && !doc.lines[from - 1].trim()) from--; // the blank line in between goes too
    b.remove(from, r.end - from + 1);
    return b.edits();
  }
  const head = `${block.indent}#+RESULTS:${block.name ? ' ' + block.name : ''}`;
  if (r) {
    b.remove(r.start, r.end - r.start + 1);
    b.insert(r.start, head, ...body);
  } else {
    const after = block.end + 1, next = doc.lines[after];
    const gap = after < doc.end && next !== undefined && next.trim() !== '' ? [''] : [];
    b.insert(after, '', head, ...body, ...gap);
  }
  return b.edits();
}

/** Set or take away a header argument on a #+begin_src line (or a #+PROPERTY line), keeping the rest as written. */
export function withArg(line: string, key: string, value: string | undefined, drop: string[] = []): string {
  const m = /^([ \t]*#\+(?:begin_src(?:[ \t]+\S+)?|PROPERTY:[ \t]+header-args(?::\S+)?))(.*)$/i.exec(line);
  if (!m) throw new OrgError('Not a #+begin_src line');
  const parts: [string, string][] = [];
  let k: string | undefined, words: string[] = [];
  const done = () => { if (k !== undefined) parts.push([k, words.join(' ')]); };
  for (const w of m[2].matchAll(/"(?:[^"\\]|\\.)*"|'[^']*'|\S+/g)) {
    if (/^:[^\s:]/.test(w[0])) { done(); k = w[0].slice(1); words = []; } else if (k !== undefined) words.push(w[0]);
  }
  done();
  const gone = new Set([key, ...drop].map(x => x.toLowerCase()));
  const kept = parts.filter(([n]) => !gone.has(n.toLowerCase()));
  if (value !== undefined) kept.push([key, quote(value)]);
  return m[1] + kept.map(([n, v]) => ` :${n}${v ? ' ' + v : ''}`).join('');
}

/** Set :key for every block of one language in a file, with a #+PROPERTY line at the top. */
export function setFileArg(doc: Doc, language: string, key: string, value: string, drop: string[] = []): Edit[] {
  const b = new Buffer(doc.lines);
  const re = new RegExp(`^[ \\t]*#\\+PROPERTY:[ \\t]+header-args:${language.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}[ \\t]`, 'i');
  const at = doc.lines.findIndex((l, i) => i < doc.end && re.test(l));
  if (at >= 0) { b.set(at, withArg(doc.lines[at], key, value, drop)); return b.edits(); }
  let i = 0;
  while (i < doc.end && /^#\+|^[ \t]*$/.test(doc.lines[i]) && !/^#\+begin/i.test(doc.lines[i])) i++;
  while (i > 0 && !doc.lines[i - 1].trim()) i--; // after the last keyword, before the blank lines
  b.insert(i, withArg(`#+PROPERTY: header-args:${language}`, key, value));
  return b.edits();
}
