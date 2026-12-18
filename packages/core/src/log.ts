import { Buffer } from './buffer';
import { OrgConfig } from './config';
import { Doc, Heading, indentOf } from './parse';

/** A Doc over a Buffer that is still changing. Re-parse after each structural change. */
export const reparse = (b: Buffer, config: OrgConfig) => new Doc(b.lines(), config);

/** Indentation for a new drawer: that of the planning line or property drawer above it. */
export function metaIndent(doc: Doc, h: Heading): string {
  const d = doc.propertyDrawer(h);
  const p = d ? d[0] : doc.planningLine(h);
  return p === undefined ? '' : indentOf(doc.lines[p]);
}

/** Find or create the log drawer and return the line just inside it, with its indentation. */
export function openDrawer(b: Buffer, config: OrgConfig, headingLine: number): { line: number; indent: string } {
  const doc = reparse(b, config);
  const h = doc.headingAt(headingLine)!;
  const found = doc.drawers(h).find(d => d.name.toLowerCase() === config.logDrawer.toLowerCase());
  if (found) return { line: found.start + 1, indent: indentOf(doc.lines[found.start]) };
  const at = doc.afterMeta(h);
  const indent = metaIndent(doc, h);
  b.insert(at, `${indent}:${config.logDrawer}:`, `${indent}:END:`);
  return { line: at + 1, indent };
}

/** Remove the log drawer if nothing but blank lines is left in it. */
export function dropEmptyDrawer(b: Buffer, config: OrgConfig, headingLine: number): void {
  const doc = reparse(b, config);
  for (const d of doc.drawers(doc.headingAt(headingLine)!).reverse()) {
    if (d.name.toLowerCase() !== config.logDrawer.toLowerCase()) continue;
    if (doc.lines.slice(d.start + 1, d.end).every(l => !l.trim())) b.remove(d.start, d.end - d.start + 1);
  }
}

/** Fill a log template. Padding such as %-12s works as in Emacs. */
export function logHeading(template: string, values: { t: string; s?: string; S?: string }): string {
  return template.replace(/%(-?\d+)?([tsS])/g, (_, width: string | undefined, key: 't' | 's' | 'S') => {
    const v = key === 't' ? values.t : values[key] === undefined ? '' : `"${values[key]}"`;
    if (!width) return v;
    const n = Number(width);
    return n < 0 ? v.padEnd(-n) : v.padStart(n);
  });
}

export function addLog(b: Buffer, config: OrgConfig, headingLine: number, text: string, note?: string): void {
  const { line, indent } = openDrawer(b, config, headingLine);
  const body = (note ?? '').trim();
  const lines = [`${indent}- ${text}${body ? ' \\\\' : ''}`];
  if (body) for (const l of body.split('\n')) lines.push(l.trim() ? `${indent}  ${l}` : '');
  b.insert(line, ...lines);
}

/** Set a property, creating the drawer when there is none. */
export function setProperty(b: Buffer, config: OrgConfig, headingLine: number, name: string, value: string): void {
  const doc = reparse(b, config);
  const h = doc.headingAt(headingLine)!;
  const text = `${`:${name}:`.padEnd(10)} ${value}`;
  const d = doc.propertyDrawer(h);
  if (d) {
    for (let i = d[0] + 1; i < d[1]; i++) {
      if (new RegExp(`^[ \\t]*:${name}:`, 'i').test(doc.lines[i])) { b.set(i, indentOf(doc.lines[i]) + text); return; }
    }
    b.insert(d[1], indentOf(doc.lines[d[0]]) + text);
    return;
  }
  const p = doc.planningLine(h);
  const indent = p === undefined ? '' : indentOf(doc.lines[p]);
  b.insert((p ?? h.line) + 1, `${indent}:PROPERTIES:`, indent + text, `${indent}:END:`);
}
