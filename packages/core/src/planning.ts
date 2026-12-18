import { Buffer, Edit } from './buffer';
import { reparse } from './log';
import { Doc, indentOf } from './parse';
import { formatTimestamp, Timestamp } from './time';
import { OrgConfig } from './config';

export type Planning = 'SCHEDULED' | 'DEADLINE' | 'CLOSED';

/** Add, replace or remove planning entries. New entries go first on the line, as in Emacs. */
export function planInBuffer(b: Buffer, config: OrgConfig, headingLine: number, add: [Planning, Timestamp] | undefined, remove: Planning[]): void {
  const doc = reparse(b, config);
  const h = doc.headingAt(headingLine)!;
  const p = doc.planningLine(h);
  const drop = add ? [add[0], ...remove] : remove;
  const text = add ? `${add[0]}: ${formatTimestamp(add[1])}` : '';
  if (p === undefined) { if (add) b.insert(h.line + 1, text); return; }
  let rest = doc.lines[p].slice(indentOf(doc.lines[p]).length);
  const indent = indentOf(doc.lines[p]);
  for (const what of drop) {
    const m = new RegExp(`${what}:[ \\t]*[<\\[][^>\\]]*[>\\]]`).exec(rest);
    if (!m) continue;
    const next = /\b(?:SCHEDULED|DEADLINE|CLOSED):/.exec(rest.slice(m.index + 1));
    rest = rest.slice(0, m.index) + (next ? rest.slice(m.index + 1 + next.index) : '');
  }
  rest = rest.trimEnd();
  const line = [text, rest].filter(Boolean).join(' ');
  if (line) b.set(p, indent + line); else b.remove(p);
}

/** Set a schedule or deadline. The repeater of the old date is kept unless the new one has its own. */
export function setPlanning(doc: Doc, line: number, what: 'SCHEDULED' | 'DEADLINE', when: Timestamp | undefined): Edit[] {
  const h = doc.needHeading(line);
  const b = new Buffer(doc.lines);
  if (!when) { planInBuffer(b, doc.config, h.line, undefined, [what]); return b.edits(); }
  const old = doc.planning(h)[what];
  const kept = /[.+-]+\d+[hdwmy](?:[/ ][-+]?\d+[hdwmy])?/.exec(old?.cookies ?? '')?.[0] ?? '';
  planInBuffer(b, doc.config, h.line, [what, { ...when, active: true, cookies: when.cookies || kept }], ['CLOSED']);
  return b.edits();
}
