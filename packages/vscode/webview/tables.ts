import * as org from '../../core/src';
import { esc, niceStamp } from './app';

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
