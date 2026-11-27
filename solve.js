// solve.js — fast drop-in for makefun-diff 1.0.0.
//
// Same answer as makefun-diff 1.0.0's diffPatch for every input, by the rule in
// the house baseline's header: lines cut after every "\n"; common prefix, then
// common suffix; between them Myers's greedy search with the deletion winning
// ties, no edge pruning, snakes followed as far as they go; patch with 3 lines
// of context, hunks merged when at most 6 kept lines apart.
//
// Speed: lines are interned to small integer ids once (one Map pass), the
// search runs over Int32Arrays, one V snapshot per d is kept in chunked flat
// storage (snapshot d starts at global offset d*d, so no offset table and no
// copying on growth), and the script is recovered by backtracking instead of
// by copying linked path objects at every step (the reference's cost).
// Undefined diagonals read as the sentinel UNDEF, which fails every guard.

const KEEP = 0;
const DEL = 1;
const INS = 2;

/** Diagonals that hold no path. Larger than any line count, so it fails canRem/canAdd and loses the tie-break. */
const UNDEF = 1e9;

/** Snapshots in blocks of CHUNK d-values: block c holds d in [c*CHUNK, (c+1)*CHUNK); snapshot d sits at d*d - (c*CHUNK)^2 inside its block. */
const CHUNK = 512;
const chunks = [];
let chunkCap = 0; // d-values covered by allocated blocks

/** Block holding snapshot d, allocating blocks up to d as needed; returns [block, local base of snapshot d]. */
function blockFor(d) {
  while (chunkCap <= d) {
    const c = chunkCap / CHUNK;
    const size = (chunkCap + CHUNK) * (chunkCap + CHUNK) - chunkCap * chunkCap;
    const blk = new Int32Array(size);
    blk.fill(UNDEF);
    chunks[c] = blk;
    chunkCap += CHUNK;
  }
  const c = (d / CHUNK) | 0;
  const start = c * CHUNK;
  return [chunks[c], d * d - start * start];
}

/** Number of lines of a text split on '\n' (parts from split, last part '' means it ends in a newline). */
function lineCount(parts) {
  return parts[parts.length - 1] === '' ? parts.length - 1 : parts.length;
}

/** Fill ids[i] for lines 0..n-1 of parts: (interned part id)*2 + (has '\n' ? 1 : 0). */
function fillIds(parts, n, ids, out) {
  const lastWithNL = parts.length - 1;
  for (let i = 0; i < n; i++) {
    const p = parts[i];
    let base = ids.get(p);
    if (base === undefined) {
      base = ids.size;
      ids.set(p, base);
    }
    out[i] = base * 2 + (i < lastWithNL ? 1 : 0);
  }
}

/** The middle edit runs of a (old ids) into b (new ids): [{ kind, count }], in order. */
function editRuns(a, b) {
  const N = a.length;
  const M = b.length;

  // d = 0: the initial snake from (0, 0).
  let x = 0;
  let y = 0;
  while (x < N && a[x] === b[y]) {
    x++;
    y++;
  }
  let curBlk;
  let curBase;
  [curBlk, curBase] = blockFor(0);
  curBlk[curBase] = x;
  if (x === N && y === M) return backtrack(a, b, 0, 0, N, M);

  let D = -1;
  let kEnd = 0;
  for (let d = 1; ; d++) {
    const [prevBlk, prevBase] = blockFor(d - 1);
    [curBlk, curBase] = blockFor(d);
    let done = false;
    // k = -d: only the insertion from diagonal -d+1 is in range.
    {
      const k = -d;
      const add = prevBlk[prevBase];
      if (add - k <= M) {
        x = add;
        y = x - k;
        while (x < N && a[x] === b[y]) {
          x++;
          y++;
        }
        curBlk[curBase] = x;
        if (x === N && y === M) {
          D = d;
          kEnd = k;
          done = true;
        }
      } else {
        curBlk[curBase] = UNDEF; // no path: the slot must not keep a stale value from an earlier case
      }
    }
    // k = -(d-2) .. d-2: both neighbours in range, no index checks. Each
    // iteration reads one V value: this k's add is the next k's rem.
    if (!done && d >= 2) {
      let rem = prevBlk[prevBase]; // V_{d-1}[k-1] for k = -(d-2)
      let ai = prevBase + 2; // V_{d-1}[k+1]
      let ci = curBase + 2; // V_d[k]
      let Mk = M - (d - 2); // M + k
      for (let k = -(d - 2); k <= d - 2; k += 2) {
        const add = prevBlk[ai];
        ai += 2;
        const canRem = rem < N;
        const canAdd = add <= Mk;
        Mk += 2;
        if (!canRem && !canAdd) {
          curBlk[ci] = UNDEF; // no path: the slot must not keep a stale value from an earlier case
          ci += 2;
          rem = add;
          continue;
        }
        if (canRem && (!canAdd || rem + 1 >= add)) {
          x = rem + 1; // deletion: the deletion wins ties
        } else {
          x = add; // insertion
        }
        y = x - k;
        while (x < N && a[x] === b[y]) {
          x++;
          y++;
        }
        curBlk[ci] = x;
        ci += 2;
        rem = add;
        if (x === N && y === M) {
          D = d;
          kEnd = k;
          done = true;
          break;
        }
      }
    }
    // k = d: only the deletion from diagonal d-1 is in range.
    if (!done) {
      const k = d;
      const rem = prevBlk[prevBase + 2 * d - 2];
      if (rem < N) {
        x = rem + 1;
        y = x - k;
        while (x < N && a[x] === b[y]) {
          x++;
          y++;
        }
        curBlk[curBase + 2 * d] = x;
        if (x === N && y === M) {
          D = d;
          kEnd = k;
          done = true;
        }
      } else {
        curBlk[curBase + 2 * d] = UNDEF; // no path: the slot must not keep a stale value from an earlier case
      }
    }
    if (done) break;
  }
  return backtrack(a, b, D, kEnd, N, M);
}

/** Recover the script from the snapshots: runs in order, adjacent same-kind runs merged. */
function backtrack(a, b, D, kEnd, N, M) {
  const rev = []; // [kind, count] in reverse order
  const pushRev = (kind, count) => {
    if (count <= 0) return;
    const last = rev[rev.length - 1];
    if (last !== undefined && last[0] === kind) last[1] += count;
    else rev.push([kind, count]);
  };
  let X = N;
  let k = kEnd;
  for (let d = D; d >= 1; d--) {
    const [prevBlk, prevBase] = blockFor(d - 1);
    const ri = k + d - 2;
    const ai = k + d;
    const rem = ri >= 0 && ri <= 2 * d - 2 ? prevBlk[prevBase + ri] : UNDEF;
    const add = ai >= 0 && ai <= 2 * d - 2 ? prevBlk[prevBase + ai] : UNDEF;
    const canRem = rem < N;
    const canAdd = add - k <= M;
    let prevX;
    let prevK;
    let landX;
    let del;
    if (canRem && (!canAdd || rem + 1 >= add)) {
      del = true;
      prevK = k - 1;
      prevX = rem;
      landX = rem + 1;
    } else {
      del = false;
      prevK = k + 1;
      prevX = add;
      landX = add;
    }
    pushRev(KEEP, X - landX); // the snake after this edit
    pushRev(del ? DEL : INS, 1);
    X = prevX;
    k = prevK;
  }
  pushRev(KEEP, X); // the initial snake
  const runs = [];
  for (let i = rev.length - 1; i >= 0; i--) runs.push({ kind: rev[i][0], count: rev[i][1] });
  return runs;
}

/** A line as the patch writes it: op, the line, a newline, and "%" on its own line when it had none. */
function written(op, parts, i) {
  const p = parts[i];
  if (i < parts.length - 1) return `${op}${p}\n`;
  return `${op}${p}\n%\n`;
}

/** makefun-diff 1.0.0's answer for one case's input. */
export function run(input) {
  if (input === null || typeof input !== 'object' || typeof input.old !== 'string' || typeof input.new !== 'string') {
    throw new TypeError('makefun-diff: the input is { old, new }, two strings');
  }
  const aParts = input.old.split('\n');
  const bParts = input.new.split('\n');
  const n = lineCount(aParts);
  const m = lineCount(bParts);

  const ids = new Map();
  const A = new Int32Array(n);
  const B = new Int32Array(m);
  fillIds(aParts, n, ids, A);
  fillIds(bParts, m, ids, B);

  // The common prefix, then the common suffix of what is left.
  let prefix = 0;
  while (prefix < n && prefix < m && A[prefix] === B[prefix]) prefix++;
  let suffix = 0;
  while (suffix < n - prefix && suffix < m - prefix && A[n - 1 - suffix] === B[m - 1 - suffix]) suffix++;

  const runs = [];
  if (prefix > 0) runs.push({ kind: KEEP, count: prefix });
  runs.push(...editRuns(A.subarray(prefix, n - suffix), B.subarray(prefix, m - suffix)));
  if (suffix > 0) runs.push({ kind: KEEP, count: suffix });

  // The change runs: each a stretch of deletions and insertions between two kept lines, at old line o and new line p.
  const changes = [];
  let o = 0;
  let p = 0;
  let deleted = 0;
  let inserted = 0;
  for (const r of runs) {
    if (r.kind === KEEP) {
      o += r.count;
      p += r.count;
      continue;
    }
    let c = changes[changes.length - 1];
    if (c === undefined || c.o + c.dels !== o || c.p + c.ins !== p) {
      c = { o, p, dels: 0, ins: 0 };
      changes.push(c);
    }
    if (r.kind === DEL) {
      c.dels += r.count;
      o += r.count;
      deleted += r.count;
    } else {
      c.ins += r.count;
      p += r.count;
      inserted += r.count;
    }
  }

  // The hunks: change runs at most 2 * CONTEXT kept lines apart share one.
  const CONTEXT = 3;
  const hunks = [];
  for (const c of changes) {
    const h = hunks[hunks.length - 1];
    const prev = h !== undefined ? h[h.length - 1] : undefined;
    if (prev !== undefined && c.o - (prev.o + prev.dels) <= 2 * CONTEXT) h.push(c);
    else hunks.push([c]);
  }
  const out = [`makefun-diff/1 old=${n} new=${m} hunks=${hunks.length} deleted=${deleted} inserted=${inserted}\n`];
  for (const h of hunks) {
    const first = h[0];
    const last = h[h.length - 1];
    const oldStart = Math.max(0, first.o - CONTEXT);
    const newStart = first.p - (first.o - oldStart);
    const after = Math.min(CONTEXT, n - (last.o + last.dels));
    const oldEnd = last.o + last.dels + after;
    const newEnd = last.p + last.ins + after;
    out.push(`@ ${oldStart + 1} ${oldEnd - oldStart} ${newStart + 1} ${newEnd - newStart}\n`);
    let at = oldStart;
    for (const c of h) {
      for (; at < c.o; at++) out.push(written('=', aParts, at));
      for (let i = 0; i < c.dels; i++) out.push(written('-', aParts, c.o + i));
      for (let i = 0; i < c.ins; i++) out.push(written('+', bParts, c.p + i));
      at = c.o + c.dels;
    }
    for (; at < oldEnd; at++) out.push(written('=', aParts, at));
  }
  return out.join('');
}
