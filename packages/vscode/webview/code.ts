// Colours inside code blocks. VS Code works them out, with the grammars and theme it uses itself, and the page draws them.
import { StateEffect } from '@codemirror/state';
import { app } from './app';

/** from, to, colour, style (1 italic, 2 bold, 4 underlined) */
export type Token = [number, number, string, number];
export const coloured = StateEffect.define<null>();
interface Done { lines: string[]; tokens: Token[][] }
const known = new Map<string, Token[][]>(), last = new Map<string, Done>(), next = new Map<number, { language: string; lines: string[]; key: string }>();
let busy: { key: string; place: string; lines: string[] } | undefined, count = 0;

/** Colours for a block. Until new ones arrive, the old ones are kept where the text is still the same, so typing doesn't flicker. */
export function colours(start: number, language: string, lines: string[]): Token[][] {
  const key = `${language}\n${lines.join('\n')}`, place = `${language}:${start}`, done = known.get(key);
  if (done) { last.set(place, { lines, tokens: done }); return done; }
  if (busy?.key !== key) { next.set(start, { language, lines, key }); send(); }
  const was = last.get(place) ?? [...last.entries()].find(([k, v]) => k.startsWith(`${language}:`) && v.lines[0] === lines[0] && v.lines[v.lines.length - 1] === lines[lines.length - 1])?.[1];
  return was ? fit(was, lines) : [];
}
function fit(was: Done, lines: string[]): Token[][] {
  let a = 0; while (a < lines.length && a < was.lines.length && lines[a] === was.lines[a]) a++;
  const off = was.lines.length - lines.length;
  return lines.map((l, i) => {
    if (i < a) return was.tokens[i] ?? [];
    const j = i + off, k = off !== 0 && j >= a && was.lines[j] === l ? j : i, old = was.lines[k]; if (old === undefined) return [];
    if (old === l) return was.tokens[k] ?? [];
    let p = 0, z = 0; while (p < l.length && l[p] === old[p]) p++; while (z < l.length - p && z < old.length - p && l[l.length - 1 - z] === old[old.length - 1 - z]) z++;
    const d = l.length - old.length, move = (n: number) => n <= p ? n : n >= old.length - z ? n + d : p;
    return (was.tokens[k] ?? []).map(([from, to, c, s]): Token => [move(from), to >= p && from <= p && d > 0 && to < old.length - z ? to + d : move(to), c, s]).filter(([from, to]) => to > from && to <= l.length);
  });
}
function send() {
  if (busy || !next.size) return;
  const [start, job] = [...next][next.size - 1]; next.delete(start);
  if (known.has(job.key)) return send();
  busy = { key: job.key, place: `${job.language}:${start}`, lines: job.lines }; app.post({ type: 'code', id: ++count, language: job.language, text: job.lines.join('\n') });
}
export function receive(id: number, tokens: Token[][]) {
  if (id !== count || !busy) return;
  if (known.size > 300) known.clear();
  known.set(busy.key, tokens); last.set(busy.place, { lines: busy.lines, tokens }); busy = undefined;
  app.view.dispatch({ effects: coloured.of(null) }); send();
}
/** Another theme: ask for everything again. */
export function forget() { known.clear(); last.clear(); next.clear(); busy = undefined; count++; app.view?.dispatch({ effects: coloured.of(null) }); }
