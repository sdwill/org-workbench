// Which lines changed against an older version of the text, as VS Code's gutter shows changes against git.

/**
 * Lines added, modified (lines that replace others), or deleted. For added and modified, `start` to `end` (inclusive) are
 * lines of the new text. For deleted, both are the line of the new text that the deleted lines came after: -1 for the top.
 */
export interface LineChange { kind: 'added' | 'modified' | 'deleted'; start: number; end: number }

/** Past this many lines added or deleted in a row of changes, the rest is shown as modified instead of worked out. */
const MOST = 1000;

/** Myers' diff of the middle part, after the lines that stay at both ends are taken off. */
export function lineChanges(old: readonly string[], now: readonly string[]): LineChange[] {
  let p = 0; const most = Math.min(old.length, now.length);
  while (p < most && old[p] === now[p]) p++;
  let s = 0; while (s < most - p && old[old.length - 1 - s] === now[now.length - 1 - s]) s++;
  const n = old.length - p - s, m = now.length - p - s;
  if (!n && !m) return [];
  if (!n) return [{ kind: 'added', start: p, end: p + m - 1 }];
  if (!m) return [{ kind: 'deleted', start: p - 1, end: p - 1 }];
  // Lines as numbers, so that comparing them is cheap.
  const ids = new Map<string, number>(), id = (t: string) => { let k = ids.get(t); if (k === undefined) ids.set(t, k = ids.size); return k; };
  const a = new Int32Array(n), b = new Int32Array(m);
  for (let i = 0; i < n; i++) a[i] = id(old[p + i]);
  for (let j = 0; j < m; j++) b[j] = id(now[p + j]);
  const gone = new Uint8Array(n), added = new Uint8Array(m);
  if (!myers(a, b, gone, added)) return [{ kind: 'modified', start: p, end: p + m - 1 }];
  const out: LineChange[] = [];
  for (let i = 0, j = 0; i < n || j < m;) {
    if (i < n && j < m && !gone[i] && !added[j]) { i++; j++; continue; }
    const j0 = j; let x = 0;
    while ((i < n && gone[i]) || (j < m && added[j])) { while (i < n && gone[i]) { i++; x++; } while (j < m && added[j]) j++; }
    const y = j - j0;
    out.push(!y ? { kind: 'deleted', start: p + j0 - 1, end: p + j0 - 1 } : { kind: x ? 'modified' : 'added', start: p + j0, end: p + j - 1 });
  }
  return out;
}

/** Marks the lines of a that are gone and the lines of b that are new. False when there are too many changes to work out. */
function myers(a: Int32Array, b: Int32Array, gone: Uint8Array, added: Uint8Array): boolean {
  const n = a.length, m = b.length, max = Math.min(n + m, MOST), off = max + 1, v = new Int32Array(2 * max + 3), trace: Int32Array[] = [];
  let found = -1;
  for (let d = 0; d <= max && found < 0; d++) {
    for (let k = -d; k <= d; k += 2) {
      let x = k === -d || (k !== d && v[off + k - 1] < v[off + k + 1]) ? v[off + k + 1] : v[off + k - 1] + 1, y = x - k;
      while (x < n && y < m && a[x] === b[y]) { x++; y++; }
      v[off + k] = x;
      if (x >= n && y >= m) { found = d; break; }
    }
    trace.push(v.slice(off - d, off + d + 1));
  }
  if (found < 0) return false;
  let x = n, y = m;
  for (let d = found; d > 0; d--) {
    const was = trace[d - 1], k = x - y, at = (k: number) => was[k + d - 1];
    const down = k === -d || (k !== d && at(k - 1) < at(k + 1)), pk = down ? k + 1 : k - 1, px = at(pk), py = px - pk;
    if (down) added[py] = 1; else gone[px] = 1;
    x = px; y = py;
  }
  return true;
}
