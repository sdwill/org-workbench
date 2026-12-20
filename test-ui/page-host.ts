// Stands in for VS Code, so the page can be tested alone: a document, a delay, and the same messages.
import * as org from '../packages/core/src';
import { commands } from '../packages/vscode/keys.mjs';
const w = window as any;
const H: any = { text: '', seq: 1, delay: 4, sent: [], clip: '', edits: 0, config: { ...org.defaultConfig, startupFolded: 'showall', clockTable: ':scope file :maxlevel 3 :block thisweek', enforceTodoDependencies: false }, settings: { leader: true, systemClipboard: true, mac: true, vimKeys: [{ before: ['j', 'k'], after: ['<Esc>'], mode: 'insert', recursive: true }], fontFamily: '', fontSize: 14, lineHeight: 1.5, width: 860 } };
w.H = H; w.org = org; w.keyList = commands;
const toPage = (m: any) => setTimeout(() => window.postMessage(m, '*'), H.delay);
const at = (t: string, p: any) => { let n = 0; for (let i = 0; i < p.line; i++) { const x = t.indexOf('\n', n); if (x < 0) return t.length; n = x + 1; } return n + p.ch; };
H.put = (changes: any[]) => { for (const c of [...changes].sort((a, b) => b.start.line - a.start.line || b.start.ch - a.start.ch)) H.text = H.text.slice(0, at(H.text, c.start)) + c.text + H.text.slice(at(H.text, c.end)); H.seq++; };
H.change = (edits: any[]) => { if (!edits.length) return; H.put(edits); toPage({ type: 'change', seq: H.seq, changes: [...edits].sort((a, b) => b.start.line - a.start.line || b.start.ch - a.start.ch), undoable: true }); };
H.open = (text: string, more = {}) => { H.text = text; H.seq++; window.postMessage({ type: 'open', text, seq: H.seq, config: H.config, settings: H.settings, readonly: false, ...more }, '*'); };
const doc = () => new org.Doc(H.text.split('\n'), H.config);
const cx = () => ({ doc: doc(), now: new Date(), name: 'a.org', agenda: () => [], open: (f: string): never => { throw new org.OrgError(`There's no file "${f}"`); } });
w.acquireVsCodeApi = () => ({ getState: () => undefined, setState: () => {}, postMessage: (m: any) => setTimeout(() => {
  H.sent.push(m);
  try {
    if (m.type === 'edit') { if (m.seq !== H.seq) return; H.edits++; H.put(m.changes); toPage({ type: 'ack', seq: H.seq }); }
    if (m.type === 'code') toPage({ type: 'code', id: m.id, tokens: m.text.split('\n').map((l: string) => [...l.matchAll(/\w+/g)].map(x => [x.index, x.index + x[0].length, /^\d/.test(x[0]) ? '#ff0000' : '#00aa00', 0])) });
    if (m.type === 'clipboard') H.clip = m.text;
    if (m.type === 'clock') {
      const d = doc(), o = d.openClocks()[0], now = new Date(), id = m.id === 'org.clockToggleLast' ? (o ? 'org.clockOut' : 'org.clockInLast') : m.id;
      if (id === 'org.clockIn') H.change(org.clockIn(d, m.line, now).edits);
      if (id === 'org.clockInLast') H.change(org.clockIn(d, org.lastClocked(d)!.heading.line, now).edits);
      if (id === 'org.clockOut') H.change(org.clockOut(d, o.clock, now).edits);
      if (id === 'org.clockCancel') H.change(org.clockCancel(d, o.clock));
      if (id === 'org.clockGoto') toPage({ type: 'reveal', line: o.heading.line });
    }
    if (m.type === 'table') {
      if (m.what === 'insert') { const l = doc().lines, empty = !l[m.line].trim(), n = empty ? m.line : m.line + 1; H.change([{ start: { line: m.line, ch: empty ? 0 : l[m.line].length }, end: { line: m.line, ch: l[m.line].length }, text: (empty ? '' : '\n') + org.newClockTable(H.config.clockTable).join('\n') }]); H.change(org.updateBlock(cx(), n).edits); toPage({ type: 'reveal', line: n }); }
      if (m.what === 'update') H.change(org.updateBlock(cx(), m.line).edits);
    }
    if (m.type === 'headlines') toPage({ type: 'headlines', items: doc().headings.map(h => ({ label: h.title, more: 'a.org', path: '/a.org', line: h.line })) });
    if (m.type === 'open') toPage({ type: 'reveal', line: m.line });
  } catch (e) { toPage({ type: 'say', text: (e as Error).message }); }
}, H.delay) });
