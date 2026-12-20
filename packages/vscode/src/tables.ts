import * as vscode from 'vscode';
import * as path from 'node:path';
import * as core from '../../core/src';
import { Files } from './files';
import { expand } from './settings';

/** Work out a clock table in a file's text, reading the other files that it covers. */
async function fill(files: Files, d: vscode.TextDocument, doc: core.Doc, line: number): Promise<core.Edit[]> {
  const params = core.dynamicBlockAt(doc.lines, line)?.params ?? '', here = d.uri.fsPath, folder = path.dirname(here);
  const source = (f: { path: string; doc: core.Doc }) => ({ name: path.basename(f.path), path: f.path, doc: f.doc });
  const wide = /:scope\s+agenda\b/.test(params), agenda = wide ? (await files.agenda()).map(source) : [];
  if (wide && !agenda.length) throw new core.OrgError('No agenda files are set. Add them to "agendaFiles" in the Org settings file');
  const named = new Map<string, core.TableSource>();
  for (const m of /:scope\s+'?\(([^)]*)\)/.exec(params)?.[1].matchAll(/"([^"]+)"/g) ?? []) {
    const p = path.resolve(folder, expand(m[1])), f = await files.read(p);
    if (!f) throw new core.OrgError(`There's no file "${m[1]}" in ${path.dirname(p)}`);
    named.set(m[1], source(f));
  }
  return core.updateBlock({
    doc, now: new Date(), name: path.basename(here), path: here, agenda: () => agenda,
    open: p => { const f = named.get(p); if (!f) throw new core.OrgError(`Can't read "${p}"`); return f; },
  }, line).edits;
}
export const updateTable = (files: Files, d: vscode.TextDocument, line: number) => fill(files, d, files.parse(d), line);

/** A new clock table, filled in, as one change. An empty line is used up; otherwise the table goes below the line. */
export async function newTable(files: Files, d: vscode.TextDocument, line: number, params: string): Promise<{ edits: core.Edit[]; line: number }> {
  const doc = files.parse(d), empty = !doc.lines[line].trim(), at = empty ? line : line + 1, rest = doc.lines.slice(line + 1);
  const start = core.newClockTable(params), all = new core.Doc([...doc.lines.slice(0, at), ...start, ...rest], doc.config);
  const b = all.lines.slice(at, at + start.length);
  let text = b.join('\n');
  for (const e of (await fill(files, d, all, at)).reverse()) {
    const pos = (p: core.Pos) => { let n = p.ch; for (let i = at; i < p.line; i++) n += all.lines[i].length + 1; return n; };
    text = text.slice(0, pos(e.start)) + e.text + text.slice(pos(e.end));
  }
  const end = { line, ch: doc.lines[line].length };
  return { edits: [{ start: empty ? { line, ch: 0 } : end, end, text: (empty ? '' : '\n') + text }], line: at };
}
export const tableLines = (files: Files, d: vscode.TextDocument) => files.parse(d).blocks().filter(b => b.name === 'clocktable').map(b => b.start).reverse();
