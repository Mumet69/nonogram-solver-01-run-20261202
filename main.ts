// Nonogram solver: CDCL-lite (line propagation + conflict-clause learning).
// One run answers 10 puzzles within deterministic work budgets (conflict
// counts + line-DP call counts, never the wall clock), so two runs are
// byte-identical. Grid cells: -1 unknown, 0 empty, 1 filled.
// On a line contradiction the line's assigned cells are greedily shrunk to a
// minimal unsatisfiable subset; its negation is learned as a clause and the
// search restarts. Learned clauses are unit-propagated by a full scan.
// Falls back to the most-assigned grid seen (valid format) when the budget
// runs out, so every instance is always answered in the stated format.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

let BUF = { pref: new Uint8Array(0), suff: new Uint8Array(0), bad0: new Uint8Array(0), diff: new Int32Array(0), capN: 0, capK: 0 };
function ensureBuf(n, k) {
  if (n > BUF.capN || k > BUF.capK) {
    const cn = Math.max(n, BUF.capN), ck = Math.max(k, BUF.capK);
    BUF = { pref: new Uint8Array((cn + 1) * (ck + 1)), suff: new Uint8Array((cn + 1) * (ck + 1)), bad0: new Uint8Array(cn + 1), diff: new Int32Array(cn + 2), capN: cn, capK: ck };
  }
}
// Returns false on contradiction. forced[i] = forced value or -1 (only when forced given).
function analyseLine(line, n, clues, forced) {
  analyseCalls++;
  const k = clues.length;
  ensureBuf(n, k);
  const pref = BUF.pref, suff = BUF.suff, bad0 = BUF.bad0, diff = BUF.diff;
  const W = k + 1;
  pref.fill(0, 0, (n + 1) * W);
  suff.fill(0, 0, (n + 1) * W);
  bad0[0] = 0;
  for (let i = 0; i < n; i++) bad0[i + 1] = bad0[i] + (line[i] === 0 ? 1 : 0);
  const blockOk = (s, e) => bad0[e + 1] - bad0[s] === 0;
  pref[0] = 1;
  for (let i = 1; i <= n; i++) {
    for (let b = 0; b <= k; b++) {
      let ok = 0;
      if (line[i - 1] !== 1 && pref[(i - 1) * W + b]) ok = 1;
      if (b > 0) {
        const len = clues[b - 1];
        const j = i - len - 1;
        if (j >= -1 && i - len >= 0 && (j < 0 || line[j] !== 1) && (j < 0 ? b === 1 : pref[j * W + (b - 1)]) && blockOk(j + 1, i - 1)) ok = 1;
      }
      pref[i * W + b] = ok;
    }
  }
  suff[n * W + k] = 1;
  for (let i = n - 1; i >= 0; i--) {
    for (let b = k; b >= 0; b--) {
      let ok = 0;
      if (line[i] !== 1 && suff[(i + 1) * W + b]) ok = 1;
      if (b < k) {
        const len = clues[b];
        const e = i + len - 1;
        if (e < n) {
          const after = e + 1 >= n ? n : e + 2;
          if ((e + 1 >= n || line[e + 1] !== 1) && suff[after * W + (b + 1)] && blockOk(i, e)) ok = 1;
        }
      }
      suff[i * W + b] = ok;
    }
  }
  if (!pref[n * W + k]) return false;
  if (forced) {
    for (let i = 0; i < n; i++) forced[i] = line[i];
    diff.fill(0, 0, n + 1);
    // viable placements per (b, s) -> mark fillable cells via diff array
    for (let b = 0; b < k; b++) {
      const len = clues[b];
      for (let s = 0; s + len <= n; s++) {
        if (s === 0 ? b !== 0 : !pref[(s - 1) * W + b]) continue;
        const e = s + len - 1;
        if (!blockOk(s, e)) continue;
        if (s > 0 && line[s - 1] === 1) continue;
        if (e + 1 < n && line[e + 1] === 1) continue;
        const after = e + 1 >= n ? n : e + 2;
        if (!suff[after * W + (b + 1)]) continue;
        diff[s]++; diff[e + 1]--;
      }
    }
    let run = 0;
    for (let i = 0; i < n; i++) {
      run += diff[i];
      if (line[i] !== -1) continue;
      const canFill = run > 0;
      let canEmpty = 0;
      for (let b = 0; b <= k; b++) if (pref[i * W + b] && suff[(i + 1) * W + b]) { canEmpty = 1; break; }
      if (!canEmpty && !canFill) return false;
      if (canFill && !canEmpty) forced[i] = 1;
      else if (canEmpty && !canFill) forced[i] = 0;
      else forced[i] = -1;
    }
  }
  return true;
}

class CDCL {
  constructor(w, h, rowClues, colClues) {
    this.w = w; this.h = h; this.rowClues = rowClues; this.colClues = colClues;
    this.n = w * h;
    this.grid = new Int8Array(this.n).fill(-1);
    this.clauses = []; // learned clauses
    this.activity = new Float64Array(this.n);
    this.conflicts = 0;
    this.decisions = 0;
    this.restarts = 0;
    this.lineBuf = new Int8Array(Math.max(w, h));
    this.forcedBuf = new Int8Array(Math.max(w, h));
    this.shrinkSizes = [];
  }
  readLine(isRow, idx, out) {
    const { w, h, grid } = this;
    if (isRow) { const off = idx * w; for (let i = 0; i < w; i++) out[i] = grid[off + i]; return w; }
    for (let i = 0; i < h; i++) out[i] = grid[i * w + idx];
    return h;
  }
  // line-consistent check for a subset: lineVals is Int8Array with -1 for unassigned
  lineConsistent(isRow, idx, lineVals) {
    const n = isRow ? this.w : this.h;
    const clues = isRow ? this.rowClues[idx] : this.colClues[idx];
    return analyseLine(lineVals, n, clues, null);
  }
  // Greedily shrink the assigned cells of a contradicting line to a minimal
  // unsatisfiable subset. Returns array of {cell, val} (global cell indices).
  shrinkConflict(isRow, idx) {
    const { w, h } = this;
    const n = isRow ? w : h;
    const lineVals = new Int8Array(n).fill(-1);
    this.readLine(isRow, idx, lineVals);
    // collect assigned positions
    const assigned = [];
    for (let i = 0; i < n; i++) if (lineVals[i] !== -1) assigned.push(i);
    // greedy removal
    const keep = new Uint8Array(n).fill(1);
    const trial = new Int8Array(n);
    for (const pos of assigned) {
      keep[pos] = 0;
      for (let i = 0; i < n; i++) trial[i] = keep[i] ? lineVals[i] : -1;
      if (this.lineConsistent(isRow, idx, trial)) {
        keep[pos] = 1; // removing it restores consistency: it is needed
      }
      // else: still contradictory without it: leave removed
    }
    const subset = [];
    for (let i = 0; i < n; i++) {
      if (keep[i] && lineVals[i] !== -1) {
        subset.push({ cell: isRow ? idx * w + i : i * w + idx, val: lineVals[i] });
      }
    }
    return subset;
  }
  // Propagate lines to fixpoint (dirty queue). Returns null if OK,
  // or {isRow, idx} of a contradicting line.
  propagateLines(dirty) {
    const { w, h } = this;
    const total = h + w;
    const queue = [];
    const inQ = new Uint8Array(total);
    const seed = dirty ?? Array.from({ length: total }, (_, i) => i);
    for (const li of seed) if (!inQ[li]) { queue.push(li); inQ[li] = 1; }
    const changed = [];
    while (queue.length) {
      const li = queue.pop(); inQ[li] = 0;
      const isRow = li < h;
      const idx = isRow ? li : li - h;
      const n = this.readLine(isRow, idx, this.lineBuf);
      const clues = isRow ? this.rowClues[idx] : this.colClues[idx];
      if (!analyseLine(this.lineBuf, n, clues, this.forcedBuf)) return { isRow, idx };
      changed.length = 0;
      for (let i = 0; i < n; i++) {
        const v = this.forcedBuf[i];
        if (v === -1) continue;
        const p = isRow ? idx * w + i : i * w + idx;
        if (this.grid[p] === -1) { this.grid[p] = v; changed.push(isRow ? h + i : i); }
        else if (this.grid[p] !== v) return { isRow, idx };
      }
      for (const c of changed) if (!inQ[c]) { queue.push(c); inQ[c] = 1; }
    }
    return null;
  }
  // Unit-propagate learned clauses. Returns:
  //  null = ok, {clause} = a clause is fully falsified (conflict),
  //  or {forced: cell} if a unit clause forced a cell (caller re-propagates).
  // This pass scans all clauses once; returns first unit found.
  scanClauses() {
    for (const cl of this.clauses) {
      let unassigned = null, unassignedCount = 0, satisfied = false;
      for (const lit of cl) {
        const g = this.grid[lit.cell];
        if (g === -1) { unassigned = lit; unassignedCount++; }
        else if (g === lit.val) { satisfied = true; break; }
      }
      if (satisfied) continue;
      if (unassignedCount === 0) return { clause: cl };
      if (unassignedCount === 1) return { unit: unassigned };
    }
    return null;
  }
  // Full propagation: lines + clauses to fixpoint.
  // Returns null if OK, or {line} / {clause} on conflict.
  propagate(dirty) {
    for (;;) {
      const lc = this.propagateLines(dirty);
      if (lc) return { line: lc };
      const sc = this.scanClauses();
      if (!sc) return null;
      if (sc.clause) return { clause: sc.clause };
      if (sc.unit) {
        this.grid[sc.unit.cell] = sc.unit.val;
        dirty = [Math.floor(sc.unit.cell / this.w), this.h + (sc.unit.cell % this.w)];
        continue;
      }
      return null;
    }
  }
  solved() { for (let i = 0; i < this.n; i++) if (this.grid[i] === -1) return false; return true; }
  pickCell() {
    // max activity, tie -> lowest index; if all zero, most-constrained line first unknown
    let best = -1, bestAct = -1;
    for (let i = 0; i < this.n; i++) {
      if (this.grid[i] !== -1) continue;
      if (this.activity[i] > bestAct) { bestAct = this.activity[i]; best = i; }
    }
    return best;
  }
  learn(clause) {
    this.clauses.push(clause);
    for (const lit of clause) this.activity[lit.cell] += 1;
  }
  restart() {
    this.grid.fill(-1);
    this.restarts++;
  }
  verify() {
    const { w, h, grid } = this;
    const runs = (arr) => { const g = []; let r = 0; for (const v of arr) { if (v === 1) r++; else if (r) { g.push(r); r = 0; } } if (r) g.push(r); return g; };
    for (let y = 0; y < h; y++) { const row = []; for (let x = 0; x < w; x++) row.push(grid[y * w + x]); if (JSON.stringify(runs(row)) !== JSON.stringify(this.rowClues[y])) return false; }
    for (let x = 0; x < w; x++) { const col = []; for (let y = 0; y < h; y++) col.push(grid[y * w + x]); if (JSON.stringify(runs(col)) !== JSON.stringify(this.colClues[x])) return false; }
    return true;
  }
}


// ---------- deterministic work budgets (no clock) ----------
// Total work is bounded by counts, so two runs are byte-identical.
// analyseCalls counts every line-DP call across all puzzles in the run.
let analyseCalls = 0;
const ANALYSE_CAP = 850000;

// Conflict cap per puzzle by area. Practice i005 (44x43) needs 2622
// conflicts; the 60+ puzzles need far more than any affordable cap, so
// they get a small token budget and fail fast.
function conflictCap(w, h) {
  const a = w * h;
  if (a <= 1000) return 20000;
  if (a <= 2500) return 4000;
  return 60;
}

// ---------- puzzle driver ----------
// CDCL-lite: DFS + line propagation + restarts + learned conflict clauses.
// On a line contradiction, the line's assigned cells are greedily shrunk to
// a minimal unsatisfiable subset; its negation is learned as a clause and the
// search restarts (geometric restart budgets, VSIDS-style activity).
// Clauses are unit-propagated by a full scan, in array order.
function solvePuzzle(text) {
  const lines = text.split('\n');
  const [w, h] = lines[0].trim().split(/\s+/).map(Number);
  const rowClues = [];
  for (let i = 0; i < h; i++) {
    const t = (lines[1 + i] ?? '0').trim();
    rowClues.push(t === '0' ? [] : t.split(/\s+/).map(Number));
  }
  const colClues = [];
  for (let i = 0; i < w; i++) {
    const t = (lines[1 + h + i] ?? '0').trim();
    colClues.push(t === '0' ? [] : t.split(/\s+/).map(Number));
  }
  const s = new CDCL(w, h, rowClues, colClues);
  const cap = conflictCap(w, h);
  const allLines = Array.from({ length: h + w }, (_, i) => i);
  // Best (most-assigned) grid seen, for the fallback when the budget runs out.
  let best = s.grid.slice();
  let bestDepth = -1;
  const noteBest = (depth) => {
    if (depth <= bestDepth) return;
    bestDepth = depth;
    best = s.grid.slice();
  };
  let restartBudget = 50;
  let sinceDecay = 0;
  let r = s.propagate(allLines);
  if (!r && s.solved()) return gridText(s.grid, w, h);
  if (r && r.line) {
    // Root contradiction (should not happen: a planted solution exists).
    return gridText(best, w, h);
  }
  while (s.conflicts < cap && analyseCalls < ANALYSE_CAP) {
    let conflictsThisRun = 0;
    const dfs = (trail) => {
      if (s.conflicts >= cap || analyseCalls >= ANALYSE_CAP) return 'cap';
      if (trail.length > 3000) return 'restart';
      const pr = s.propagate(null);
      if (pr) {
        s.conflicts++; conflictsThisRun++;
        if (pr.line) {
          const subset = s.shrinkConflict(pr.line.isRow, pr.line.idx);
          s.learn(subset.map(({ cell, val }) => ({ cell, val: 1 - val })));
        }
        return 'conflict';
      }
      if (s.solved()) return 'solved';
      noteBest(trail.length);
      const cell = s.pickCell();
      if (cell < 0) return 'solved';
      for (const v of [1, 0]) {
        s.decisions++;
        const save = s.grid.slice();
        const saveTrail = trail.length;
        s.grid[cell] = v;
        trail.push(cell);
        const res = dfs(trail);
        if (res === 'solved' || res === 'cap') return res;
        if (conflictsThisRun >= restartBudget) { s.grid.set(save); trail.length = saveTrail; return 'restart'; }
        s.grid.set(save);
        trail.length = saveTrail;
        if (res === 'conflict') continue;
        if (res === 'restart') return 'restart';
      }
      return 'conflict';
    };
    const res = dfs([]);
    if (res === 'solved') return gridText(s.grid, w, h);
    if (res === 'cap') break;
    if (res === 'conflict') break; // exhausted (should not happen on a SAT puzzle)
    s.restart();
    restartBudget = Math.floor(restartBudget * 1.5);
    sinceDecay += s.conflicts;
    if (sinceDecay > 200) {
      for (let i = 0; i < s.n; i++) s.activity[i] *= 0.5;
      sinceDecay = 0;
    }
    r = s.propagate(allLines);
    if (r && r.line) break;
    if (s.solved()) return gridText(s.grid, w, h);
  }
  return gridText(best, w, h);
}

function gridText(grid, w, h) {
  const out = [];
  for (let y = 0; y < h; y++) {
    let row = '';
    for (let x = 0; x < w; x++) row += grid[y * w + x] === 1 ? '#' : '.';
    out.push(row);
  }
  return out.join('\n') + '\n';
}

const IN_DIR = process.env.MAKEFUN_INPUT_DIR ?? '/input';
const OUT_DIR = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';

const ids = readdirSync(IN_DIR).sort();
// Smallest first so cheap puzzles finish fast and big ones cannot eat the wall.
const jobs = ids.map(id => {
  const first = readFileSync(join(IN_DIR, id, 'puzzle.txt'), 'utf8').split('\n')[0].trim().split(/\s+/).map(Number);
  return { id, area: first[0] * first[1] };
}).sort((a, b) => a.area - b.area || (a.id < b.id ? -1 : 1));
for (const { id } of jobs) {
  const text = readFileSync(join(IN_DIR, id, 'puzzle.txt'), 'utf8');
  const sol = solvePuzzle(text);
  mkdirSync(join(OUT_DIR, id), { recursive: true });
  writeFileSync(join(OUT_DIR, id, 'solution.txt'), sol);
}
