// Colours for the rendered pages, read from the theme that VS Code is using. VS Code hands a page the colours of its
// windows but not those of code and text, so the theme file is read here and matched as VS Code's own highlighter does it.
import * as vscode from 'vscode';
import * as fs from 'node:fs/promises';
import * as path from 'node:path';
import { createOnigScanner, createOnigString, loadWASM } from 'vscode-oniguruma';
import { IGrammar, INITIAL, IRawGrammar, parseRawGrammar, Registry, StateStack } from 'vscode-textmate';
import { parse } from 'jsonc-parser/lib/esm/main.js';

type Rule = { scope?: string | string[]; settings: { foreground?: string; background?: string; fontStyle?: string } };
interface Theme { name: string; colors: Record<string, string>; rules: Rule[] }
/** A coloured stretch of a line: from, to, colour, and style (1 italic, 2 bold, 4 underlined). */
export type Token = [number, number, string, number];

/** What each part of a note takes its colour from. Headings and markup go by the names Markdown uses, because themes know those. */
const MARKDOWN = 'text.html.markdown';
const PARTS: Record<string, string> = {
  ...Object.fromEntries([1, 2, 3, 4, 5, 6].map(n => [`h${n}`, `markup.heading.markdown heading.${n}.markdown entity.name.section.markdown`])),
  bold: 'markup.bold.markdown', italic: 'markup.italic.markdown', code: 'markup.inline.raw.string.markdown', quote: 'markup.quote.markdown', strike: 'markup.strikethrough.markdown',
  link: 'markup.underline.link.markdown', 'link-text': 'string.other.link.title.markdown', bullet: 'markup.list.unnumbered.markdown punctuation.definition.list.begin.markdown',
  date: 'constant.numeric', comment: 'comment.line', keyword: 'keyword.control', string: 'string.quoted.double', function: 'entity.name.function', type: 'entity.name.type', constant: 'constant.language', variable: 'variable.other', tag: 'entity.name.tag',
};
/** When a theme leaves headings as plain as the text: the colours it has for code, one for each level. */
const SPARE = ['function', 'keyword', 'string', 'type', 'constant', 'date'];

/** Languages by the name they have after #+begin_src, where that isn't a name VS Code knows. */
const NAMES: Record<string, string> = {
  'jupyter-python': 'python', ipython: 'python', py: 'python', sh: 'shellscript', bash: 'shellscript', zsh: 'shellscript', shell: 'shellscript', conf: 'ini', 'conf-unix': 'ini', js: 'javascript', ts: 'typescript', 'c++': 'cpp', d: 'd',
  // No Lisp comes with VS Code. Clojure is close enough for comments, strings, numbers and brackets.
  'emacs-lisp': 'emacs-lisp|elisp|lisp|clojure', elisp: 'emacs-lisp|elisp|lisp|clojure', lisp: 'lisp|clojure', scheme: 'scheme|clojure', latex: 'latex', tex: 'latex', 'jupyter-julia': 'julia', f90: 'fortran-modern|FortranFreeForm|fortran', fortran: 'fortran-modern|FortranFreeForm|fortran',
};

/** With comments and stray commas, and as much as can be read of a file with mistakes in it. */
const readJson = async (file: string) => (parse((await fs.readFile(file, 'utf8')).replace(/^\uFEFF/, ''), [], { allowTrailingComma: true }) ?? {}) as Record<string, any>;
/** The older kind of theme file, an XML property list. */
function readPlist(xml: string): any {
  const tags = [...xml.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<(\/?)(dict|array|key|string|integer|real|true|false)\s*(\/?)>([^<]*)/g)]; let i = 0;
  const text = (s: string) => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&amp;/g, '&');
  const value = (): any => {
    const [, , tag, empty, body] = tags[i++];
    if (tag === 'dict') { const o: any = {}; if (empty) return o; while (i < tags.length && !(tags[i][1] && tags[i][2] === 'dict')) { const k = text(tags[i][4]); i += 2; o[k] = value(); } i++; return o; }
    if (tag === 'array') { const a: any[] = []; if (empty) return a; while (i < tags.length && !(tags[i][1] && tags[i][2] === 'array')) a.push(value()); i++; return a; }
    if (tag === 'true' || tag === 'false') return tag === 'true';
    if (!empty) i++; return text(body);
  };
  return value();
}
async function readTheme(file: string, depth = 0): Promise<{ colors: Record<string, string>; rules: Rule[] }> {
  if (!/\.jsonc?$/i.test(file)) return { colors: {}, rules: (readPlist(await fs.readFile(file, 'utf8')).settings ?? []) as Rule[] };
  const t = await readJson(file), dir = path.dirname(file), base = t.include && depth < 8 ? await readTheme(path.resolve(dir, t.include), depth + 1) : { colors: {}, rules: [] };
  const own: Rule[] = typeof t.tokenColors === 'string' ? (await readTheme(path.resolve(dir, t.tokenColors), depth + 1)).rules : Array.isArray(t.tokenColors) ? t.tokenColors : [];
  return { colors: { ...base.colors, ...(t.colors ?? {}) }, rules: [...base.rules, ...own.filter(r => r?.settings)] };
}

/** The name of the theme in use, also when VS Code follows the system between light and dark. */
export function themeName(): string {
  const w = vscode.workspace.getConfiguration('workbench'), kind = vscode.window.activeColorTheme.kind, K = vscode.ColorThemeKind;
  const auto = vscode.workspace.getConfiguration('window');
  if ((kind === K.HighContrast || kind === K.HighContrastLight) && auto.get('autoDetectHighContrast')) { const n = w.get<string>(kind === K.HighContrast ? 'preferredHighContrastColorTheme' : 'preferredHighContrastLightColorTheme'); if (n) return n; }
  if (auto.get('autoDetectColorScheme')) { const n = w.get<string>(kind === K.Light || kind === K.HighContrastLight ? 'preferredLightColorTheme' : 'preferredDarkColorTheme'); if (n) return n; }
  return w.get<string>('colorTheme') ?? '';
}
type Look = Record<string, string>;
const rgb = (c: string | undefined) => { const h = /^#([\da-f]{3,8})$/i.exec(c?.trim() ?? '')?.[1], f = /^rgba?\(([^)]+)\)$/.exec(c?.trim() ?? '')?.[1]; if (f) return f.split(/[\s,\/]+/).slice(0, 3).map(Number).join(); if (!h) return undefined; const x = h.length < 6 ? [...h].map(d => d + d).join('') : h; return [0, 2, 4].map(i => parseInt(x.slice(i, i + 2), 16)).join(); };
async function currentTheme(name: string, look: Look): Promise<Theme> { let found = { colors: {} as Record<string, string>, rules: [] as Rule[] };
  const all = vscode.extensions.all.flatMap(x => ((x.packageJSON.contributes?.themes ?? []) as { id?: string; label?: string; path: string }[]).map(t => ({ ...t, file: path.join(x.extensionPath, t.path) })));
  // The setting holds a theme's id, or its label when it has none. One theme's id can be another one's label.
  const exact = all.filter(t => (t.id ?? t.label) === name), same = exact.length ? exact : all.filter(t => t.label === name);
  // Two extensions can both have a theme of this name. The right one has the colours that the page was given.
  let best = -1;
  for (const t of same) try { const r = await readTheme(t.file), n = Object.entries(look).filter(([k, c]) => rgb(r.colors[k]) !== undefined && rgb(r.colors[k]) === rgb(c)).length; if (n > best) { best = n; found = r; } } catch (e) { console.error('Org: the theme could not be read', e); }
  // The person's own changes to the theme, for every theme and for this one.
  const custom = vscode.workspace.getConfiguration('editor').get<Record<string, any>>('tokenColorCustomizations') ?? {}, rules = [...found.rules];
  const GROUPS: Record<string, string[]> = { comments: ['comment'], strings: ['string'], keywords: ['keyword', 'storage'], numbers: ['constant.numeric'], types: ['entity.name.type', 'entity.name.class', 'support.type', 'support.class'], functions: ['entity.name.function', 'support.function'], variables: ['variable'] };
  const own = [custom, ...Object.entries(custom).filter(([k]) => /^\[/.test(k) && [...k.matchAll(/\[([^\]]+)\]/g)].some(m => m[1] === name || (m[1].includes('*') && new RegExp(`^${m[1].replace(/[.+?^${}()|\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(name)))).map(([, v]) => v)];
  for (const c of own) {
    for (const [k, scope] of Object.entries(GROUPS)) if (c?.[k]) rules.push({ scope, settings: typeof c[k] === 'string' ? { foreground: c[k] } : c[k] });
    if (Array.isArray(c?.textMateRules)) rules.push(...c.textMateRules.filter((r: Rule) => r?.settings));
  }
  return { name, colors: found.colors, rules };
}

export class Colours implements vscode.Disposable {
  /** The theme that a page says it is drawn in. Only a page knows, while someone moves through the list of themes to try them. */
  private seen?: string;
  private look: Look = {};
  private used = '';
  private readonly changed = new vscode.EventEmitter<void>();
  readonly onDidChange = this.changed.event;
  private readonly subs: vscode.Disposable[];
  private registry?: Promise<{ registry: Registry; theme: Theme; plain: string }>;
  private wasm?: Promise<void>;
  private timer?: NodeJS.Timeout;

  constructor(private readonly dist: string) {
    const again = () => this.again();
    this.subs = [
      vscode.window.onDidChangeActiveColorTheme(again), vscode.extensions.onDidChange(again),
      vscode.workspace.onDidChangeConfiguration(e => { if (['workbench.colorTheme', 'workbench.preferredDarkColorTheme', 'workbench.preferredLightColorTheme', 'window.autoDetectColorScheme', 'editor.tokenColorCustomizations'].some(k => e.affectsConfiguration(k))) { this.seen = undefined; again(); } }),
    ];
  }
  private again() { clearTimeout(this.timer); this.timer = setTimeout(() => { this.registry = undefined; this.changed.fire(); }, 60); }
  /** From a page: the theme's id, and some of its colours. Nothing when the page is closed. */
  report(id?: string, look: Look = {}) { const other = JSON.stringify(look) !== JSON.stringify(this.look); this.seen = id || undefined; this.look = look; if (id && (id !== this.used || other)) this.again(); }
  dispose() { clearTimeout(this.timer); this.subs.forEach(s => s.dispose()); this.changed.dispose(); }

  private load() {
    return this.registry ??= (async () => {
      await (this.wasm ??= fs.readFile(path.join(this.dist, 'onig.wasm')).then(b => loadWASM(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength) as ArrayBuffer)));
      const theme = await currentTheme(this.used = this.seen ?? themeName(), this.look), dark = [vscode.ColorThemeKind.Dark, vscode.ColorThemeKind.HighContrast].includes(vscode.window.activeColorTheme.kind);
      // A rule without a scope is the theme's colour for plain text, which goes by the editor's colour when there is none.
      const base = theme.rules.filter(r => !r.scope).reduce((s, r) => ({ ...s, ...r.settings }), {} as Rule['settings']);
      const plain = (theme.colors['editor.foreground'] ?? base.foreground ?? (dark ? '#d4d4d4' : '#333333')).toUpperCase();
      const registry = new Registry({
        onigLib: Promise.resolve({ createOnigScanner, createOnigString }),
        theme: { name: theme.name, settings: [{ settings: { foreground: plain, background: theme.colors['editor.background'] ?? '#000000' } }, ...theme.rules.filter(r => r.scope)] as any },
        loadGrammar: scope => this.grammarFile(scope),
      });
      return { registry, theme, plain };
    })();
  }
  private async grammarFile(scope: string): Promise<IRawGrammar | null> {
    for (const x of vscode.extensions.all) for (const g of x.packageJSON.contributes?.grammars ?? []) if (g.scopeName === scope) {
      const file = path.join(x.extensionPath, g.path); try { return parseRawGrammar(await fs.readFile(file, 'utf8'), file); } catch { return null; }
    }
    return null;
  }

  /** The theme's colour for each part of a note, for use as CSS variables. */
  async parts(): Promise<Record<string, string>> {
    const { theme, plain } = await this.load(), out: Record<string, string> = {}, styles: Record<string, number> = {};
    // A grammar made for the purpose, with one line for each part, so that the real matching rules give the answer.
    const names = Object.keys(PARTS), raw = { scopeName: MARKDOWN, patterns: names.map((n, i) => ({ match: `^#${i}$`, name: PARTS[n] })), repository: {} } as unknown as IRawGrammar;
    const probe = new Registry({ onigLib: Promise.resolve({ createOnigScanner, createOnigString }), loadGrammar: async () => raw, theme: { name: theme.name, settings: [{ settings: { foreground: plain, background: '#000000' } }, ...theme.rules.filter(r => r.scope)] as any } });
    const g = (await probe.loadGrammar(MARKDOWN))!, map = probe.getColorMap();
    names.forEach((n, i) => { const t = g.tokenizeLine2(`#${i}`, INITIAL).tokens; out[n] = map[(t[1] >>> 15) & 0x1ff]; styles[n] = (t[1] >>> 11) & 15; });
    probe.dispose();
    const same = (a: string) => a.toUpperCase() === plain.toUpperCase();
    const spare = SPARE.map(n => out[n]).filter((c, i, a) => !same(c) && a.indexOf(c) === i);
    if ([1, 2, 3, 4, 5, 6].every(n => same(out[`h${n}`])) && spare.length) for (let n = 1; n <= 6; n++) out[`h${n}`] = spare[(n - 1) % spare.length];
    if (same(out.date) && spare.length) out.date = spare[0];
    const css: Record<string, string> = {};
    for (const n of names) if (!same(out[n]) || /^h\d$|^date$/.test(n)) css[`--c-${n}`] = out[n];
    return css;
  }

  private names?: Map<string, string[]>;
  private languages() {
    if (this.names) return this.names;
    const m = this.names = new Map<string, string[]>(), add = (k: string, scope: string) => { const l = m.get(k.toLowerCase()) ?? []; if (!l.includes(scope)) l.push(scope); m.set(k.toLowerCase(), l); };
    const scopes = new Map<string, string>(), all = vscode.extensions.all.map(x => x.packageJSON.contributes ?? {});
    for (const c of all) for (const g of c.grammars ?? []) if (g.language && !scopes.has(g.language)) { scopes.set(g.language, g.scopeName); add(g.language, g.scopeName); }
    for (const c of all) for (const l of c.languages ?? []) { const s = scopes.get(l.id); if (s) for (const a of [...(l.aliases ?? []), ...(l.extensions ?? []).map((e: string) => e.slice(1))]) add(a, s); }
    return m;
  }
  /** Colours for a block of code, line by line. Undefined when there is nothing to go by. */
  async code(language: string, text: string): Promise<Token[][] | undefined> {
    const want = language.toLowerCase(), m = this.languages(), scope = [...(NAMES[want]?.split('|') ?? []), want].map(n => m.get(n.toLowerCase())?.[0]).find(Boolean); if (!scope) return undefined;
    const { registry, plain } = await this.load(); let g: IGrammar | null;
    try { g = await registry.loadGrammar(scope); } catch { return undefined; } if (!g) return undefined;
    const map = registry.getColorMap(), out: Token[][] = []; let state: StateStack = INITIAL; const end = Date.now() + 1500;
    for (const line of text.split('\n')) {
      if (line.length > 5000 || Date.now() > end) { out.push([]); continue; }
      const r = g.tokenizeLine2(line, state, 200), row: Token[] = []; state = r.ruleStack;
      for (let i = 0; i < r.tokens.length; i += 2) {
        const from = r.tokens[i], to = r.tokens[i + 2] ?? line.length, meta = r.tokens[i + 1], colour = map[(meta >>> 15) & 0x1ff], style = (meta >>> 11) & 7;
        if (to > from && (colour !== plain || style)) row.push([from, to, colour, style]);
      }
      out.push(row);
    }
    return out;
  }
}
