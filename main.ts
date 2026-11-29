// Rubik's Cube solver — Kociemba two-phase, written from scratch.
// Half-turn metric. Deterministic: every search budget is a node count,
// never a wall-clock cutoff. No randomness, no Date, no network.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const FACES = 'URFDLB';

// Corner positions in order URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB.
// Each entry lists the three facelet indices of that corner (Kociemba order).
const CORNER_FACELET = [
  [8, 9, 20], [6, 18, 38], [0, 36, 47], [2, 45, 11],
  [29, 26, 15], [27, 44, 24], [33, 53, 42], [35, 17, 51],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
// Edge positions in order UR, UF, UL, UB, DR, DF, DL, DB, FR, FL, BL, BR.
const EDGE_FACELET = [
  [5, 10], [7, 19], [3, 37], [1, 46], [32, 16], [28, 25],
  [30, 43], [34, 52], [23, 12], [21, 41], [50, 39], [48, 14],
];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export const SOLVED_FACELETS = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';

// Facelet string -> cubie state {cp, co, ep, eo} (Kociemba convention:
// cp[i] = cubie at corner position i, co[i] its twist; same for edges).
export function faceletToCubie(s) {
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) throw new Error('bad corner at ' + i);
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const first = s[CORNER_FACELET[i][ori]];
    const j = CORNER_COLOR.findIndex((cc) => cc[0] === first && cc[1] === col1 && cc[2] === col2);
    if (j < 0) throw new Error('bad corner colors at ' + i);
    cp[i] = j; co[i] = ori;
  }
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]]; const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) { j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a); o = 1; }
    if (j < 0) throw new Error('bad edge colors at ' + i);
    ep[i] = j; eo[i] = o;
  }
  return { cp, co, ep, eo };
}

// Cubie state -> facelet string.
export function cubieToFacelets(st) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) for (let n = 0; n < 3; n++)
    out[CORNER_FACELET[i][(n + st.co[i]) % 3]] = CORNER_COLOR[st.cp[i]][n];
  for (let i = 0; i < 12; i++) for (let n = 0; n < 2; n++)
    out[EDGE_FACELET[i][(n + st.eo[i]) % 2]] = EDGE_COLOR[st.ep[i]][n];
  return out.join('');
}

// --- Deriving the 18 moves from facelet geometry (no hand-typed move tables) ---
// A facelet is (face f, row r, col c), f in U,R,F,D,L,B order. Its 3D position
// and outward normal follow the Kociemba net: U on top with F at its bottom
// edge, F/R/L/B in a row, D below F with F at its top edge.
function faceletGeom(f, r, c) {
  switch (f) {
    case 0: return { p: [c - 1, 1, r - 1], n: [0, 1, 0] };   // U
    case 1: return { p: [1, 1 - r, 1 - c], n: [1, 0, 0] };   // R
    case 2: return { p: [c - 1, 1 - r, 1], n: [0, 0, 1] };   // F
    case 3: return { p: [c - 1, -1, 1 - r], n: [0, -1, 0] }; // D
    case 4: return { p: [-1, 1 - r, c - 1], n: [-1, 0, 0] }; // L
    default: return { p: [1 - c, 1 - r, -1], n: [0, 0, -1] };// B
  }
}
const GEOM_KEY = new Map();
for (let f = 0; f < 6; f++) for (let r = 0; r < 3; r++) for (let c = 0; c < 3; c++) {
  const g = faceletGeom(f, r, c);
  GEOM_KEY.set(g.p.join(',') + '|' + g.n.join(','), 9 * f + 3 * r + c);
}
// A clockwise quarter turn as seen from outside is -90 degrees about the
// face's outward normal (right-hand rule).
const ROT = [
  (v) => [-v[2], v[1], v[0]],  // U (+y)
  (v) => [v[0], v[2], -v[1]],  // R (+x)
  (v) => [v[1], -v[0], v[2]],  // F (+z)
  (v) => [v[2], v[1], -v[0]],  // D (-y)
  (v) => [v[0], -v[2], v[1]],  // L (-x)
  (v) => [-v[1], v[0], v[2]],  // B (-z)
];
const AXIS = [[0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1]];

// perm[i] = index of the sticker that moves INTO position i under one
// clockwise quarter turn of face f.
function quarterFaceletPerm(f) {
  const perm = new Array(54);
  const ax = AXIS[f];
  for (let j = 0; j < 54; j++) {
    const g = faceletGeom((j / 9) | 0, ((j % 9) / 3) | 0, j % 3);
    let p = g.p; let n = g.n;
    if (g.p[0] * ax[0] + g.p[1] * ax[1] + g.p[2] * ax[2] === 1) {
      p = ROT[f](g.p); n = ROT[f](g.n);
    }
    perm[GEOM_KEY.get(p.join(',') + '|' + n.join(','))] = j;
  }
  return perm;
}
function applyPermStr(s, perm) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[i] = s[perm[i]];
  return out.join('');
}

// The 18 moves: move m = face*3 + power (0 quarter, 1 half, 2 counter-quarter).
// Each move's cubie effect is derived by turning the solved cube's facelets
// and reading the resulting cubie state back.
export const MOVES = [];
{
  for (let f = 0; f < 6; f++) {
    const q = quarterFaceletPerm(f);
    let s = SOLVED_FACELETS;
    for (let pw = 0; pw < 3; pw++) {
      s = applyPermStr(s, q);
      const st = faceletToCubie(s);
      MOVES.push({ cp: st.cp, co: st.co, ep: st.ep, eo: st.eo });
    }
  }
}
export function moveName(m) { return FACES[(m / 3) | 0] + ['', '2', "'"][m % 3]; }

// Apply move m to cubie state st, returning a new state.
export function applyMove(st, m) {
  const M = MOVES[m];
  const cp = new Array(8); const co = new Array(8);
  const ep = new Array(12); const eo = new Array(12);
  for (let to = 0; to < 8; to++) { cp[to] = st.cp[M.cp[to]]; co[to] = (st.co[M.cp[to]] + M.co[to]) % 3; }
  for (let to = 0; to < 12; to++) { ep[to] = st.ep[M.ep[to]]; eo[to] = (st.eo[M.ep[to]] + M.eo[to]) % 2; }
  return { cp, co, ep, eo };
}
export function applyMoves(st, moves) {
  let cur = st;
  for (const m of moves) cur = applyMove(cur, m);
  return cur;
}

// --- Coordinates (Kociemba) ---
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];
// Binomial coefficients C(n,k) for n <= 12, k <= 4 (Pascal).
const CNK = Array.from({ length: 13 }, () => new Array(5).fill(0));
for (let n = 0; n <= 12; n++) {
  CNK[n][0] = 1;
  for (let k = 1; k <= 4 && k <= n; k++) CNK[n][k] = (CNK[n - 1][k - 1] || 0) + (CNK[n - 1][k] || 0);
}

// Corner orientation as a base-3 number over the first 7 corners (0..2186).
export function twistOf(co) { let t = 0; for (let i = 0; i < 7; i++) t = t * 3 + co[i]; return t; }
export function coFromTwist(t) {
  const co = new Array(8).fill(0); let s = 0;
  for (let i = 6; i >= 0; i--) { co[i] = t % 3; s += co[i]; t = (t / 3) | 0; }
  co[7] = (3 - (s % 3)) % 3; return co;
}
// Edge orientation as a base-2 number over the first 11 edges (0..2047).
export function flipOf(eo) { let f = 0; for (let i = 0; i < 11; i++) f = f * 2 + eo[i]; return f; }
export function eoFromFlip(f) {
  const eo = new Array(12).fill(0); let s = 0;
  for (let i = 10; i >= 0; i--) { eo[i] = f % 2; s += eo[i]; f = (f / 2) | 0; }
  eo[11] = s % 2; return eo;
}
// Positions of the 4 E-slice edges (ep values 8..11) as a combination index 0..494.
export function sliceOf(ep) {
  let idx = 0; let j = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) { idx += CNK[i][j + 1]; j++; }
  return idx;
}
export function epFromSlice(s) {
  const pos = [];
  for (let k = 4; k >= 1; k--) {
    let p = k - 1;
    while (p + 1 <= 11 && CNK[p + 1][k] <= s) p++;
    pos.push(p); s -= CNK[p][k];
  }
  pos.sort((a, b) => a - b);
  const ep = new Array(12); let e = 8; let o = 0;
  for (let i = 0; i < 12; i++) ep[i] = pos.includes(i) ? e++ : o++;
  return ep;
}
// Lehmer (factorial) code for a permutation of 0..n-1.
export function permIndex(p) {
  const n = p.length; let idx = 0;
  for (let i = 0; i < n; i++) {
    let c = 0;
    for (let j = i + 1; j < n; j++) if (p[j] < p[i]) c++;
    idx += c * FACT[n - 1 - i];
  }
  return idx;
}
export function permFromIndex(idx, n) {
  const avail = [];
  for (let i = 0; i < n; i++) avail.push(i);
  const p = [];
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i]; const q = (idx / f) | 0; idx %= f;
    p.push(avail.splice(q, 1)[0]);
  }
  return p;
}

// --- Move tables, computed at startup from the derived moves ---
// Phase-1 tables: [coord * 18 + move].
export const twistMove = new Uint16Array(2187 * 18);
export const flipMove = new Uint16Array(2048 * 18);
export const sliceMove = new Uint16Array(495 * 18);
for (let t = 0; t < 2187; t++) {
  const co = coFromTwist(t);
  for (let m = 0; m < 18; m++) {
    const M = MOVES[m]; const nc = new Array(8);
    for (let to = 0; to < 8; to++) nc[to] = (co[M.cp[to]] + M.co[to]) % 3;
    twistMove[t * 18 + m] = twistOf(nc);
  }
}
for (let f = 0; f < 2048; f++) {
  const eo = eoFromFlip(f);
  for (let m = 0; m < 18; m++) {
    const M = MOVES[m]; const ne = new Array(12);
    for (let to = 0; to < 12; to++) ne[to] = (eo[M.ep[to]] + M.eo[to]) % 2;
    flipMove[f * 18 + m] = flipOf(ne);
  }
}
for (let s = 0; s < 495; s++) {
  const ep = epFromSlice(s);
  for (let m = 0; m < 18; m++) {
    const M = MOVES[m]; const ne = new Array(12);
    for (let to = 0; to < 12; to++) ne[to] = ep[M.ep[to]];
    sliceMove[s * 18 + m] = sliceOf(ne);
  }
}
// Phase-2 moves (subgroup G1): U,U2,U',D,D2,D',R2,L2,F2,B2.
export const G1MOVES = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
// Phase-2 tables: [coord * 10 + g1move].
export const cpMove = new Uint16Array(40320 * 10);
export const epMove = new Uint16Array(40320 * 10);
export const slice2Move = new Uint16Array(24 * 10);
for (let idx = 0; idx < 40320; idx++) {
  const cp = permFromIndex(idx, 8);
  const ep8 = permFromIndex(idx, 8);
  for (let gi = 0; gi < 10; gi++) {
    const M = MOVES[G1MOVES[gi]];
    const nc = new Array(8); const ne = new Array(8);
    for (let to = 0; to < 8; to++) { nc[to] = cp[M.cp[to]]; ne[to] = ep8[M.ep[to]]; }
    cpMove[idx * 10 + gi] = permIndex(nc);
    epMove[idx * 10 + gi] = permIndex(ne);
  }
}
for (let idx = 0; idx < 24; idx++) {
  const e4 = permFromIndex(idx, 4).map((v) => v + 8);
  for (let gi = 0; gi < 10; gi++) {
    const M = MOVES[G1MOVES[gi]];
    const ne = new Array(4);
    for (let to = 0; to < 4; to++) ne[to] = e4[M.ep[to + 8] - 8];
    slice2Move[idx * 10 + gi] = permIndex(ne.map((v) => v - 8));
  }
}

// --- Pruning tables: BFS distance from solved in each coordinate ---
// NOTE: the slice coordinate of the SOLVED cube is 494, not 0 (the combination
// index counts E-slice-edge positions, and solved puts them at 8,9,10,11), so
// its BFS starts at 494. Every other coordinate has solved == 0.
export const SLICE_SOLVED = 494;
function buildPrun(size, nMoves, moveTable, start) {
  const prun = new Int8Array(size).fill(-1);
  prun[start] = 0;
  let frontier = [start]; let depth = 0;
  while (frontier.length > 0) {
    const next = [];
    for (const s of frontier) {
      const base = s * nMoves;
      for (let m = 0; m < nMoves; m++) {
        const t = moveTable[base + m];
        if (prun[t] === -1) { prun[t] = depth + 1; next.push(t); }
      }
    }
    frontier = next; depth++;
  }
  return prun;
}
export const slicePrun = buildPrun(495, 18, sliceMove, SLICE_SOLVED);

// Combined tables give much stronger (still admissible) heuristics: each is
// the exact BFS distance in a PAIR of coordinates, so it dominates the max of
// the two separate tables. All are built at startup (about 1s total) and live
// only in memory, so they cost nothing against the 1 MiB repo cap.
// twist x flip (index tw*2048+fl), max depth 9.
export const twistFlipPrun = (() => {
  const N = 2187 * 2048;
  const prun = new Int8Array(N).fill(-1);
  prun[0] = 0;
  let frontier = [0]; let depth = 0;
  while (frontier.length > 0) {
    const next = [];
    for (const s of frontier) {
      const tw = (s / 2048) | 0; const fl = s % 2048;
      const tb = tw * 18; const fb = fl * 18;
      for (let m = 0; m < 18; m++) {
        const t = twistMove[tb + m] * 2048 + flipMove[fb + m];
        if (prun[t] === -1) { prun[t] = depth + 1; next.push(t); }
      }
    }
    frontier = next; depth++;
  }
  return prun;
})();
// corner-perm x E-slice-perm and edge-perm x E-slice-perm (index a*24+b),
// max depths 14 and 12 (vs 13 and 8 for the separate tables).
function buildPrun2(sizeA, moveA, moveB) {
  const N = sizeA * 24;
  const prun = new Int8Array(N).fill(-1);
  prun[0] = 0;
  let frontier = [0]; let depth = 0;
  while (frontier.length > 0) {
    const next = [];
    for (const s of frontier) {
      const a = (s / 24) | 0; const b = s % 24;
      const ab = a * 10; const bb = b * 10;
      for (let m = 0; m < 10; m++) {
        const t = moveA[ab + m] * 24 + moveB[bb + m];
        if (prun[t] === -1) { prun[t] = depth + 1; next.push(t); }
      }
    }
    frontier = next; depth++;
  }
  return prun;
}
export const cpSlicePrun = buildPrun2(40320, cpMove, slice2Move);
export const epSlicePrun = buildPrun2(40320, epMove, slice2Move);

// --- Search ---
// Node-count budgets live in module globals so the hot loop stays cheap:
// gNodes counts every DFS node visit, gCap is the operative node limit,
// gAbort is set when it is passed. Deterministic: no clock is ever read.
// gCap is lowered for a single phase-2 search (per-candidate cap) and restored
// after; whether the GLOBAL budget is out is judged from gNodes itself.
let gNodes = 0;
let gCap = 0;
let gAbort = false;
// One scratch move sequence shared by both searches (never live at once:
// phase-1 solutions are copied out before any phase-2 search runs).
const SEQ = new Array(24);
// Face of each move, and the face opposite each face (U<->D, R<->L, F<->B).
const MFACE = [];
for (let m = 0; m < 18; m++) MFACE.push((m / 3) | 0);
const G1FACE = [];
for (const m of G1MOVES) G1FACE.push((m / 3) | 0);
const OPP = [3, 4, 5, 0, 1, 2];

// Phase 1: enumerate solutions of exactly `rem` moves reaching subgroup G1.
// Collects up to `cap` solutions (as fresh arrays) into sols.
export function dfsP1(tw, fl, sl, rem, lastFace, depth, sols, cap) {
  if (gAbort) return;
  if (++gNodes > gCap) { gAbort = true; return; }
  const h = Math.max(twistFlipPrun[tw * 2048 + fl], slicePrun[sl]);
  if (h > rem) return;
  if (rem === 0) { if (h === 0) sols.push(SEQ.slice(0, depth)); return; }
  for (let m = 0; m < 18; m++) {
    const f = MFACE[m];
    if (f === lastFace) continue;
    if (lastFace !== -1 && OPP[f] === lastFace && f < lastFace) continue;
    SEQ[depth] = m;
    dfsP1(
      twistMove[tw * 18 + m], flipMove[fl * 18 + m], sliceMove[sl * 18 + m],
      rem - 1, f, depth + 1, sols, cap,
    );
    if (gAbort || sols.length >= cap) return;
  }
}

// Phase 2: IDA* inside G1. Returns the move list, or null (none within
// maxDepth, or the node cap aborted the search).
function dfsP2(cpI, epI, slI, rem, lastFace, depth) {
  if (gAbort) return null;
  if (++gNodes > gCap) { gAbort = true; return null; }
  const h = Math.max(cpSlicePrun[cpI * 24 + slI], epSlicePrun[epI * 24 + slI]);
  if (h > rem) return null;
  if (rem === 0) return h === 0 ? SEQ.slice(0, depth) : null;
  for (let gi = 0; gi < 10; gi++) {
    const f = G1FACE[gi];
    if (f === lastFace) continue;
    if (lastFace !== -1 && OPP[f] === lastFace && f < lastFace) continue;
    SEQ[depth] = G1MOVES[gi];
    const r = dfsP2(
      cpMove[cpI * 10 + gi], epMove[epI * 10 + gi], slice2Move[slI * 10 + gi],
      rem - 1, f, depth + 1,
    );
    if (r) return r;
    if (gAbort) return null;
  }
  return null;
}
export function solveP2(cpI, epI, slI, maxDepth) {
  const h = Math.max(cpSlicePrun[cpI * 24 + slI], epSlicePrun[epI * 24 + slI]);
  for (let d = h; d <= maxDepth; d++) {
    const r = dfsP2(cpI, epI, slI, d, -1, 0);
    if (r) return r;
    if (gAbort) return null;
  }
  return null;
}

// Test hooks (unused by the driver): let a test harness drive the searches
// directly with its own node cap.
export function setSearchCap(cap) { gCap = cap; gAbort = false; }
export function getSearchNodes() { return gNodes; }
export function resetSearchNodes() { gNodes = 0; }

// --- Solve one cube, with length optimization ---
// Node budgets (deterministic; the wall clock is never consulted).
const P1_SOLS_PER_DEPTH = 5000; // phase-1 solutions tried per depth
const P2_NODE_CAP = 20000000;   // phase-2 nodes allowed per phase-1 candidate
// Per-cube node cap: 150M lets even the slowest practice cube (129M) finish
// its improvement loop. A run-wide throttle (below) bounds the TOTAL time:
// if the cubes so far have burned too many nodes, the remaining cubes get a
// small budget, so a pathological set can never push the run past the wall.
const CUBE_NODE_BUDGET = 150000000;
const GLOBAL_NODE_LIMIT = 800000000;
const SMALL_CUBE_BUDGET = 20000000;
let cubeBudget = CUBE_NODE_BUDGET;
let totalNodesUsed = 0;
const MAX_P1_DEPTH = 12;        // phase-1 depth never needs more than this

export function solveCube(state) {
  const tw0 = twistOf(state.co);
  const fl0 = flipOf(state.eo);
  const sl0 = sliceOf(state.ep);
  let best = Infinity;
  let bestMoves = null;
  const budget = cubeBudget;
  gNodes = 0; gCap = budget; gAbort = false;
  const h1 = Math.max(twistFlipPrun[tw0 * 2048 + fl0], slicePrun[sl0]);
  for (let d1 = h1; d1 <= MAX_P1_DEPTH && d1 < best && gNodes <= budget; d1++) {
    const sols = [];
    dfsP1(tw0, fl0, sl0, d1, -1, 0, sols, P1_SOLS_PER_DEPTH);
    if (gAbort) break;
    for (const s1 of sols) {
      if (d1 >= best) break;
      const st1 = applyMoves(state, s1);
      const cpI = permIndex(st1.cp);
      const epI = permIndex(st1.ep.slice(0, 8));
      const slI = permIndex(st1.ep.slice(8).map((v) => v - 8));
      // A candidate can only improve the total if its phase-2 lower bound fits.
      const h2 = Math.max(cpSlicePrun[cpI * 24 + slI], epSlicePrun[epI * 24 + slI]);
      if (best !== Infinity && d1 + h2 >= best) continue;
      const p2limit = best === Infinity ? 18 : best - 1 - d1;
      gCap = Math.min(budget, gNodes + P2_NODE_CAP);
      gAbort = false;
      const s2 = solveP2(cpI, epI, slI, p2limit);
      gCap = budget;
      gAbort = false;
      if (gNodes > budget) break;
      if (s2) {
        const total = d1 + s2.length;
        if (total < best) { best = total; bestMoves = s1.concat(s2); }
      }
    }
    if (gNodes > budget) break;
  }
  if (bestMoves) return bestMoves;
  // Emergency fallback (should not trigger): one more pass with a fresh
  // allowance on top of what the main loop used, first complete solution
  // found, any length. Never emit a non-solving answer when one exists.
  const fbStart = gNodes;
  const fbCap = fbStart + 1000000;
  gCap = fbCap; gAbort = false;
  for (let d1 = h1; d1 <= MAX_P1_DEPTH && gNodes <= fbCap; d1++) {
    const sols = [];
    dfsP1(tw0, fl0, sl0, d1, -1, 0, sols, 1);
    if (gAbort) break;
    for (const s1 of sols) {
      const st1 = applyMoves(state, s1);
      const cpI = permIndex(st1.cp);
      const epI = permIndex(st1.ep.slice(0, 8));
      const slI = permIndex(st1.ep.slice(8).map((v) => v - 8));
      gCap = Math.min(fbCap, gNodes + 500000);
      gAbort = false;
      const s2 = solveP2(cpI, epI, slI, 18);
      gCap = fbCap;
      gAbort = false;
      if (s2) return s1.concat(s2);
      if (gNodes > fbCap) break;
    }
  }
  return null;
}

// --- I/O: one run answers all 10 instances of a set ---
function main() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  for (const id of readdirSync(I).sort()) {
    const s = readFileSync(join(I, id, 'cube.txt'), 'utf8').trim();
    const state = faceletToCubie(s);
    const moves = solveCube(state) ?? [];
    totalNodesUsed += gNodes;
    if (totalNodesUsed > GLOBAL_NODE_LIMIT) cubeBudget = SMALL_CUBE_BUDGET;
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}
// Run the driver only when executed directly (importing this file for tests
// must not run it).
if (process.argv[1] && /main\.ts$/.test(process.argv[1])) main();
