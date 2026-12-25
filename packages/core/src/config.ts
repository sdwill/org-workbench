import { OrgError } from './buffer';
import { AgendaGroup, groupProblem } from './agenda';
import { CaptureTemplate, templateProblem } from './capture';
import type { BackdateTo } from './backdate';

export interface OrgConfig {
  /** Files and folders searched for clocks, and by clock tables with `:scope agenda`. */
  agendaFiles: string[];
  /** Emacs syntax: "TODO(t)", with "|" before the finished states. `!` logs a time, `@` a note. */
  todoKeywords: string[][];
  /** Add a CLOSED date when a task is finished: false, "time" or "note". */
  logDone: false | 'time' | 'note';
  /** Record completions of repeating tasks. */
  logRepeat: boolean;
  /** Drawer for state changes and clocks. */
  logDrawer: string;
  /** Templates for log entries: %t time, %s new state, %S old state. */
  logHeadings: { state: string; done: string };
  /**
   * When a task is finished late, record the time it really ended. Each finished state goes back to its last clocked time;
   * failing that, "end" goes back to the scheduled end (or start) of its planned time, "start" to the scheduled start.
   * "clock" uses clocked time only, "now" never goes back. A state not named here is "clock". false: never.
   */
  backdate: Record<string, BackdateTo> | false;
  /** Refuse to finish a task that has unfinished children. */
  enforceTodoDependencies: boolean;
  startupFolded: 'overview' | 'content' | 'showall';
  /** "toggle" opens one level, as Doom does; "cycle" is org's folded → children → all. */
  tab: 'toggle' | 'cycle';
  blankLineBeforeHeading: boolean;
  clock: {
    /** Delete entries of 0:00 when clocking out. */
    removeZero: boolean;
    /** Stop the clock when its task is finished. */
    outWhenDone: boolean;
    /** Save a file after clocking if it had no other unsaved changes. */
    save: boolean;
  };
  /** Default parameters for new clock tables, in org syntax. */
  clockTable: string;
  /** A CSS file for rendered notes. A relative path starts from the folder of the settings file. */
  stylesheet: string;
  agenda: {
    /** Named groups, as with org-super-agenda. An item goes in the first one that it fits. */
    groups: AgendaGroup[];
    /** How much the agenda shows when it opens. */
    span: 'day' | 'weekdays' | 'week';
    weekStart: 'monday' | 'sunday';
    /** Days before a deadline that it starts to show. */
    warningDays: number;
    /** Leave out finished tasks with a date. */
    skipDone: boolean;
    /** Options for the clock report. The agenda files and the days shown are filled in. */
    clockReport: string;
    /** Clock entries move in steps of this many minutes. */
    snap: number;
  };
  /** Capture (SPC X). */
  capture: {
    /** Where entries go when a template names no file. */
    file: string;
    /** "panel": write the entry in the capture view in VS Code's panel, a rendered page with every org key; "buffer": write it in an editor tab of its own. */
    window: 'panel' | 'buffer';
    templates: CaptureTemplate[];
  };
  /** Refile (SPC m s r): headings down to this level in this file and the agenda files are offered. */
  refile: { maxLevel: number };
  /** Running source blocks. */
  run: {
    /** Program for each language: a command, a folder holding bin/<program> (a conda environment or virtualenv), or "conda:NAME". */
    interpreters: Record<string, string>;
    /** Where conda is installed, for :conda NAME. Empty: look in the usual places. */
    conda: string;
    /** Seconds a block may run before it is stopped. 0: no limit. */
    timeout: number;
    /** Where C-c C-c runs a Python block: "jupyter", in Jupyter's Interactive Window; "results", as a program whose output goes under #+RESULTS:, like other languages. */
    python: 'jupyter' | 'results';
  };
}

export const defaultConfig: OrgConfig = {
  agendaFiles: [],
  todoKeywords: [['TODO(t)', '|', 'DONE(d)']],
  logDone: false,
  logRepeat: true,
  logDrawer: 'LOGBOOK',
  logHeadings: { state: 'State %-12s from %-12S %t', done: 'CLOSING NOTE %t' },
  backdate: { ENDED: 'end', SKIPPED: 'start', CANCELED: 'start', CANCELLED: 'start' },
  enforceTodoDependencies: true,
  startupFolded: 'overview',
  tab: 'toggle',
  blankLineBeforeHeading: true,
  clock: { removeZero: true, outWhenDone: true, save: true },
  clockTable: ':scope file :maxlevel 3',
  stylesheet: 'org.css',
  agenda: { groups: [], span: 'day', weekStart: 'monday', warningDays: 14, skipDone: true, clockReport: ':maxlevel 3 :fileskip0 t', snap: 5 },
  capture: {
    file: '~/Documents/notes/inbox.org',
    window: 'panel',
    templates: [
      { key: 't', name: 'Todo', template: '* TODO %?\n%<<%Y-%m-%d %a +1d>>\n%U', emptyLines: 1 },
      { key: 'W', name: 'Work (interrupt)', template: '* %<%m%d> %?\n%U', emptyLines: 1, clockIn: true, clockKeep: true, jumpToCaptured: true },
    ],
  },
  refile: { maxLevel: 3 },
  run: { interpreters: {}, conda: '', timeout: 0, python: 'jupyter' },
};

/** JSON with comments and trailing commas. */
export function parseJsonc(text: string): unknown {
  let out = '';
  for (let i = 0; i < text.length;) {
    const c = text[i];
    if (c === '"') {
      let j = i + 1;
      while (j < text.length && text[j] !== '"') j += text[j] === '\\' ? 2 : 1;
      out += text.slice(i, j + 1);
      i = j + 1;
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++;
    } else if (c === '/' && text[i + 1] === '*') {
      const j = text.indexOf('*/', i + 2);
      const end = j < 0 ? text.length : j + 2;
      out += text.slice(i, end).replace(/[^\n]/g, ' ');
      i = end;
    } else if (c === ',' && /^,(?:\s|\/\/[^\n]*|\/\*[\s\S]*?\*\/)*[}\]]/.test(text.slice(i, i + 4000))) {
      i++;
    } else { out += c; i++; }
  }
  return JSON.parse(out);
}

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);

function merge(base: Obj, over: Obj, path: string, problems: string[]): Obj {
  const out: Obj = { ...base };
  for (const [k, v] of Object.entries(over)) {
    if (k === '$schema' || (path === '' && k === 'machines')) continue;
    const was = base[k];
    if (path === '' && k === 'backdate') { // any state may be named
      if (v === false) out[k] = false;
      else if (isObj(v) && Object.values(v).every(x => ['clock', 'end', 'start', 'now'].includes(x as string))) out[k] = { ...(was as Obj), ...v };
      else problems.push('"backdate" should give each finished state "clock", "end", "start" or "now", as in { "ENDED": "end" }, or be false');
      continue;
    }
    if (path === 'run.' && k === 'interpreters') { // any language may be named
      if (isObj(v) && Object.values(v).every(x => typeof x === 'string')) out[k] = { ...(was as Obj), ...v };
      else problems.push('"run.interpreters" should name a program for each language, as in { "python": "~/miniconda3/envs/data" }');
      continue;
    }
    if (!(k in base)) { problems.push(`Unknown setting "${path}${k}"`); continue; }
    if (isObj(was)) {
      if (isObj(v)) out[k] = merge(was, v, `${path}${k}.`, problems);
      else problems.push(`"${path}${k}" should be a group of settings in { }`);
      continue;
    }
    const ok = Array.isArray(was) ? Array.isArray(v)
      : k === 'logDone' ? v === false || v === 'time' || v === 'note'
      : k === 'tab' ? v === 'toggle' || v === 'cycle'
      : path === 'agenda.' && k === 'span' ? ['day', 'weekdays', '3days', 'week'].includes(v as string)
      : path === 'capture.' && k === 'window' ? v === 'panel' || v === 'popup' || v === 'buffer'
      : path === 'run.' && k === 'python' ? v === 'jupyter' || v === 'results'
      : path === 'agenda.' && k === 'weekStart' ? v === 'monday' || v === 'sunday'
      : k === 'snap' || k === 'warningDays' || k === 'timeout' || k === 'maxLevel' ? typeof v === 'number' && v >= (k === 'snap' || k === 'maxLevel' ? 1 : 0)
      : k === 'startupFolded' ? ['overview', 'content', 'showall'].includes(v as string)
      : typeof v === typeof was;
    // "3days" is from before the weekdays replaced the three days, and capture's "popup" from before the panel replaced it.
    if (ok) out[k] = path === 'agenda.' && k === 'span' && v === '3days' ? 'weekdays' : path === 'capture.' && k === 'window' && v === 'popup' ? 'panel' : v; else problems.push(`"${path}${k}" has a value that isn't allowed: ${JSON.stringify(v)}`);
  }
  return out;
}

/**
 * Read the settings file. `machines` holds overrides by host name. Mistakes are
 * reported in `problems` and the default is kept, so one typo never disables everything.
 */
export function readConfig(text: string, host = ''): { config: OrgConfig; problems: string[] } {
  const problems: string[] = [];
  let raw: unknown;
  try { raw = parseJsonc(text); } catch (e) {
    return { config: defaultConfig, problems: [`The settings file isn't valid JSON: ${(e as Error).message}`] };
  }
  if (!isObj(raw)) return { config: defaultConfig, problems: ['The settings file should contain { }'] };
  let config = merge(defaultConfig as unknown as Obj, raw, '', problems);
  const machines = raw.machines;
  if (isObj(machines)) {
    const short = host.toLowerCase().split('.')[0];
    for (const [name, over] of Object.entries(machines)) {
      if (name.toLowerCase().split('.')[0] === short && isObj(over)) config = merge(config, over, '', problems);
    }
  }
  const c = config as unknown as OrgConfig;
  const bad = (v: unknown) => !Array.isArray(v) || v.some(x => typeof x !== 'string');
  if (bad(c.agendaFiles)) { problems.push('"agendaFiles" should be a list of paths'); c.agendaFiles = []; }
  if (c.todoKeywords.some(bad)) { problems.push('"todoKeywords" should be a list of lists'); c.todoKeywords = defaultConfig.todoKeywords; }
  const wrong = c.agenda.groups.map(g => groupProblem(g)).find(Boolean);
  if (wrong) { problems.push(wrong); c.agenda.groups = []; }
  const badTemplate = c.capture.templates.map(t => templateProblem(t)).find(Boolean);
  if (badTemplate) { problems.push(badTemplate); c.capture.templates = defaultConfig.capture.templates; }
  else if (new Set(c.capture.templates.map(t => t.key)).size < c.capture.templates.length) { problems.push('Two capture templates use the same key'); c.capture.templates = defaultConfig.capture.templates; }
  return { config: c, problems };
}

export interface Keyword { name: string; key?: string; done: boolean; sequence: number; onEnter?: '!' | '@'; onLeave?: '!' | '@' }

const KEYWORD = /^(.*?)(?:\(([^!@/])?([!@])?(?:\/([!@]))?\))?$/;

/** "ACTIVE (a@)" means "ACTIVE(a@)". A bracket with no word before it is dropped. */
function joinKeys(seq: string[]): string[] {
  const out: string[] = [];
  for (const w of seq) {
    if (!/^\(.*\)$/.test(w)) { out.push(w); continue; }
    const last = out[out.length - 1];
    if (last && last !== '|' && !last.endsWith(')')) out[out.length - 1] += w;
  }
  return out;
}

export function keywordsOf(sequences: string[][]): Keyword[] {
  const out: Keyword[] = [];
  sequences.forEach((written, sequence) => {
    const seq = joinKeys(written);
    const bar = seq.indexOf('|');
    const words = seq.filter(w => w !== '|');
    const firstDone = bar >= 0 ? bar : words.length - 1;
    words.forEach((w, i) => {
      const m = KEYWORD.exec(w)!;
      if (!m[1]) throw new OrgError(`"${w}" isn't a usable TODO keyword`);
      out.push({
        name: m[1], key: m[2], done: i >= firstDone, sequence,
        onEnter: m[3] as Keyword['onEnter'], onLeave: m[4] as Keyword['onLeave'],
      });
    });
  });
  return out;
}
