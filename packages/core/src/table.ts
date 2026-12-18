import { Buffer, Edit } from './buffer';
import { indentOf } from './parse';

const NUMBER = /^(?:[<>]?[-+^.0-9]*[0-9][-+^.0-9eEdDx()%:]*|[<>]?[-+]?0[xX][0-9a-fA-F.]+|[<>]?[-+]?[0-9]+#[0-9a-zA-Z.]+|nan|[-+u]?inf)$/;
const WIDE = /[\u1100-\u115f\u2e80-\u303e\u3041-\ua4cf\uac00-\ud7a3\uf900-\ufaff\ufe30-\ufe6f\uff00-\uff60\uffe0-\uffe6]|[\u{1f300}-\u{1faff}\u{20000}-\u{3fffd}]/u;
const ZERO = /[\p{Mn}\p{Me}\u200b-\u200f\ufe00-\ufe0f]/u;

/** Columns a cell takes up on screen. Links count as their description. */
export function displayWidth(s: string): number {
  if (/^[ -Z\\-~]*$/.test(s)) return s.length; // plain ASCII without "["
  let n = 0;
  for (const c of s.replace(/\[\[([^\]]+)\](?:\[([^\]]+)\])?\]/g, (_, a, d) => d ?? a)) n += ZERO.test(c) ? 0 : WIDE.test(c) ? 2 : 1;
  return n;
}

export type Row = string[] | 'rule';
export const isTable = (l: string | undefined) => l !== undefined && /^[ \t]*\|/.test(l);

export function readRow(line: string): Row {
  const t = line.trim();
  if (/^\|-/.test(t)) return 'rule';
  return t.replace(/^\|/, '').replace(/\|$/, '').split('|').map(c => c.trim());
}

export function formatTable(rows: Row[], indent = ''): string[] {
  const data = rows.filter((r): r is string[] => r !== 'rule');
  const n = Math.max(1, ...data.map(r => r.length));
  const width: number[] = [], align: string[] = [];
  for (let i = 0; i < n; i++) {
    let w = 1, filled = 0, numbers = 0, fixed = '';
    for (const r of data) {
      const c = r[i] ?? '';
      w = Math.max(w, displayWidth(c));
      if (fixed || !c) continue;
      const m = /^<([lrc])\d*>$/.exec(c);
      if (m) fixed = m[1]; else { filled++; if (NUMBER.test(c)) numbers++; }
    }
    width.push(w);
    align.push(fixed || (numbers >= 0.5 * filled ? 'r' : 'l'));
  }
  return rows.map(r => {
    if (r === 'rule') return `${indent}|${width.map(w => '-'.repeat(w + 2)).join('+')}|`;
    return `${indent}|${width.map((w, i) => {
      const c = r[i] ?? '', gap = w - displayWidth(c);
      const left = align[i] === 'r' ? gap : align[i] === 'c' ? gap >> 1 : 0;
      return ` ${' '.repeat(left)}${c}${' '.repeat(gap - left)} `;
    }).join('|')}|`;
  });
}

export function alignTable(lines: readonly string[], line: number): Edit[] {
  let a = line, z = line;
  while (isTable(lines[a - 1])) a--;
  while (isTable(lines[z + 1])) z++;
  const b = new Buffer(lines);
  formatTable(lines.slice(a, z + 1).map(readRow), indentOf(lines[a])).forEach((t, i) => b.set(a + i, t));
  return b.edits();
}
