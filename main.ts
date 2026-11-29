// Rubik's Cube solver — Kociemba two-phase, written from scratch.
//
// A 3x3x3 cube in cubie form (corner permutation + orientation, edge
// permutation + orientation). The 18 face turns are derived at startup from
// 3D facelet geometry, never hand-typed: each face turn is a permutation of
// the 54 facelets (rotate the face's layer by -90 degrees about the face's
// outward normal, as seen from outside the face), applied to a solved cube
// and read back as a cubie state through the facelet-to-cubie mapping of the
// competition's subject (Kociemba order, faces U,R,F,D,L,B).
//
// Phase 1 reaches the subgroup G1 (all corners and edges oriented, the four
// E-slice edges in the E slice). Phase 2 solves inside G1 using only
// U,D quarter turns and R,L,F,B half turns. Both phases are IDA* over
// coordinates with BFS pruning tables built at startup. After a first
// solution is found, the search keeps looking for strictly shorter totals
// under a fixed per-cube NODE budget, so the output is deterministic:
// no clock, no randomness, no time-based decision anywhere.
//
// Half-turn metric: U, U2 and U' each count one move.
import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';

export const FACES = 'URFDLB';

// ---------------------------------------------------------------------------
// 3D facelet geometry
// ---------------------------------------------------------------------------
// Axes: +x = R (east), +y = U (up), +z = F (south/front). A facelet is
// (face, row, col) in the net: rows top-to-bottom as the face is seen from
// outside with U up (F at the bottom of U's picture, F at the top of D's).
function faceletPos(f, row, col) {
  switch (f) {
    case 0: return [col - 1, 1, row - 1];      // U: row 0 = north (B side)
    case 1: return [1, 1 - row, 1 - col];      // R: col 0 = south (F side)
    case 2: return [col - 1, 1 - row, 1];      // F
    case 3: return [col - 1, -1, 1 - row];     // D: row 0 = south (F side)
    case 4: return [-1, 1 - row, col - 1];     // L: col 0 = north (B side)
    default: return [1 - col, 1 - row, -1];    // B: col 0 = east (R side)
  }
}
const FACE_NORMAL = [
  [0, 1, 0], [1, 0, 0], [0, 0, 1], [0, -1, 0], [-1, 0, 0], [0, 0, -1],
];

// Rotate vector v by -90 degrees about unit axis a (right-hand rule):
// v' = -(a x v) + a (a.v). A clockwise quarter turn of a face, seen from
// outside it, is exactly this rotation about its outward normal.
function rotNeg90(v, a) {
  const cx = a[1] * v[2] - a[2] * v[1];
  const cy = a[2] * v[0] - a[0] * v[2];
  const cz = a[0] * v[1] - a[1] * v[0];
  const d = a[0] * v[0] + a[1] * v[1] + a[2] * v[2];
  return [-cx + a[0] * d, -cy + a[1] * d, -cz + a[2] * d];
}

// (position, normal) -> facelet index, for looking up where a rotation lands.
const FACELET_BY_POS = new Map();
for (let f = 0; f < 6; f++) {
  for (let row = 0; row < 3; row++) {
    for (let col = 0; col < 3; col++) {
      const p = faceletPos(f, row, col);
      FACELET_BY_POS.set(p.join(',') + '|' + FACE_NORMAL[f].join(','), f * 9 + row * 3 + col);
    }
  }
}

// Facelet permutation for a clockwise quarter turn of face f:
// perm[newIdx] = oldIdx, i.e. newFacelets[newIdx] = oldFacelets[perm[newIdx]].
function faceTurnPerm(f) {
  const n = FACE_NORMAL[f];
  const perm = new Array(54);
  for (let g = 0; g < 6; g++) {
    for (let row = 0; row < 3; row++) {
      for (let col = 0; col < 3; col++) {
        const idx = g * 9 + row * 3 + col;
        const p = faceletPos(g, row, col);
        if (p[0] * n[0] + p[1] * n[1] + p[2] * n[2] !== 1) continue; // not in the layer
        const p2 = rotNeg90(p, n);
        const n2 = rotNeg90(FACE_NORMAL[g], n);
        perm[FACELET_BY_POS.get(p2.join(',') + '|' + n2.join(','))] = idx;
      }
    }
  }
  for (let i = 0; i < 54; i++) if (perm[i] === undefined) perm[i] = i;
  return perm;
}

function applyPermToFacelets(s, perm) {
  const out = new Array(54);
  for (let i = 0; i < 54; i++) out[i] = s[perm[i]];
  return out.join('');
}

// ---------------------------------------------------------------------------
// Cubie model and the facelet <-> cubie mapping (Kociemba order)
// ---------------------------------------------------------------------------
// Corners URF, UFL, ULB, UBR, DFR, DLF, DBL, DRB; edges UR, UF, UL, UB, DR,
// DF, DL, DB, FR, FL, BL, BR. Facelet numbers are 1..9 per face, row by row.
const F = (face, n) => 9 * FACES.indexOf(face) + n - 1;
const CORNER_FACELET = [
  [F('U', 9), F('R', 1), F('F', 3)], [F('U', 7), F('F', 1), F('L', 3)],
  [F('U', 1), F('L', 1), F('B', 3)], [F('U', 3), F('B', 1), F('R', 3)],
  [F('D', 3), F('F', 9), F('R', 7)], [F('D', 1), F('L', 9), F('F', 7)],
  [F('D', 7), F('B', 9), F('L', 7)], [F('D', 9), F('R', 9), F('B', 7)],
];
const EDGE_FACELET = [
  [F('U', 6), F('R', 2)], [F('U', 8), F('F', 2)], [F('U', 4), F('L', 2)], [F('U', 2), F('B', 2)],
  [F('D', 6), F('R', 8)], [F('D', 2), F('F', 8)], [F('D', 4), F('L', 8)], [F('D', 8), F('B', 8)],
  [F('F', 6), F('R', 4)], [F('F', 4), F('L', 6)], [F('B', 6), F('L', 4)], [F('B', 4), F('R', 6)],
];
const CORNER_COLOR = ['URF', 'UFL', 'ULB', 'UBR', 'DFR', 'DLF', 'DBL', 'DRB'];
const EDGE_COLOR = ['UR', 'UF', 'UL', 'UB', 'DR', 'DF', 'DL', 'DB', 'FR', 'FL', 'BL', 'BR'];

export function fromFacelets(s) {
  if (typeof s !== 'string' || !/^[URFDLB]{54}$/.test(s)) return null;
  for (let i = 0; i < 6; i++) if (s[9 * i + 4] !== FACES[i]) return null;
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  const seenC = new Set();
  for (let i = 0; i < 8; i++) {
    let ori = 0;
    while (ori < 3 && s[CORNER_FACELET[i][ori]] !== 'U' && s[CORNER_FACELET[i][ori]] !== 'D') ori++;
    if (ori === 3) return null;
    const col1 = s[CORNER_FACELET[i][(ori + 1) % 3]];
    const col2 = s[CORNER_FACELET[i][(ori + 2) % 3]];
    const j = CORNER_COLOR.findIndex(
      (cc) => cc[0] === s[CORNER_FACELET[i][ori]] && cc[1] === col1 && cc[2] === col2,
    );
    if (j < 0 || seenC.has(j)) return null;
    seenC.add(j);
    cp[i] = j;
    co[i] = ori;
  }
  const seenE = new Set();
  for (let i = 0; i < 12; i++) {
    const a = s[EDGE_FACELET[i][0]];
    const b = s[EDGE_FACELET[i][1]];
    let j = EDGE_COLOR.findIndex((ec) => ec[0] === a && ec[1] === b);
    let o = 0;
    if (j < 0) {
      j = EDGE_COLOR.findIndex((ec) => ec[0] === b && ec[1] === a);
      o = 1;
    }
    if (j < 0 || seenE.has(j)) return null;
    seenE.add(j);
    ep[i] = j;
    eo[i] = o;
  }
  return { cp, co, ep, eo };
}

export function toFacelets(c) {
  const out = new Array(54);
  for (let i = 0; i < 6; i++) out[9 * i + 4] = FACES[i];
  for (let i = 0; i < 8; i++) {
    for (let n = 0; n < 3; n++) {
      out[CORNER_FACELET[i][(n + c.co[i]) % 3]] = CORNER_COLOR[c.cp[i]][n];
    }
  }
  for (let i = 0; i < 12; i++) {
    for (let n = 0; n < 2; n++) {
      out[EDGE_FACELET[i][(n + c.eo[i]) % 2]] = EDGE_COLOR[c.ep[i]][n];
    }
  }
  return out.join('');
}

const IDENTITY = {
  cp: [0, 1, 2, 3, 4, 5, 6, 7],
  co: [0, 0, 0, 0, 0, 0, 0, 0],
  ep: [0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
  eo: [0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0, 0],
};

export function cloneCube(c) {
  return { cp: c.cp.slice(), co: c.co.slice(), ep: c.ep.slice(), eo: c.eo.slice() };
}

// Apply move m (a cubie table) to cube c, in place. Convention: the move's
// tables list, per destination position, the source position and the
// orientation change of the cubie that lands there.
export function applyMoveTo(c, m) {
  const ncp = new Array(8);
  const nco = new Array(8);
  const nep = new Array(12);
  const neo = new Array(12);
  for (let to = 0; to < 8; to++) {
    const from = m.cp[to];
    ncp[to] = c.cp[from];
    nco[to] = (c.co[from] + m.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = m.ep[to];
    nep[to] = c.ep[from];
    neo[to] = (c.eo[from] + m.eo[to]) % 2;
  }
  c.cp = ncp;
  c.co = nco;
  c.ep = nep;
  c.eo = neo;
  return c;
}

// Cubie state after move a followed by move b.
function composeMoves(a, b) {
  const cp = new Array(8);
  const co = new Array(8);
  const ep = new Array(12);
  const eo = new Array(12);
  for (let to = 0; to < 8; to++) {
    const from = b.cp[to];
    cp[to] = a.cp[from];
    co[to] = (a.co[from] + b.co[to]) % 3;
  }
  for (let to = 0; to < 12; to++) {
    const from = b.ep[to];
    ep[to] = a.ep[from];
    eo[to] = (a.eo[from] + b.eo[to]) % 2;
  }
  return { cp, co, ep, eo };
}

// The 18 moves: move number face*3+power, power 0 = quarter, 1 = half,
// 2 = counter-quarter. Derived, not typed: each quarter turn comes from the
// facelet permutation above; half and prime are compositions of it.
export const MOVES = [];
{
  const SOLVED_FACELETS = 'UUUUUUUUURRRRRRRRRFFFFFFFFFDDDDDDDDDLLLLLLLLLBBBBBBBBB';
  for (let f = 0; f < 6; f++) {
    const quarter = fromFacelets(applyPermToFacelets(SOLVED_FACELETS, faceTurnPerm(f)));
    const half = composeMoves(quarter, quarter);
    const prime = composeMoves(half, quarter);
    MOVES.push(quarter, half, prime);
  }
}

export const moveName = (m) => FACES[(m / 3) | 0] + ['', '2', "'"][m % 3];

// ---------------------------------------------------------------------------
// Coordinates
// ---------------------------------------------------------------------------
const FACT = [1, 1, 2, 6, 24, 120, 720, 5040, 40320];

function permRank(p) {
  let r = 0;
  for (let i = 0; i < p.length; i++) {
    let c = 0;
    for (let j = i + 1; j < p.length; j++) if (p[j] < p[i]) c++;
    r = r * (p.length - i) + c;
  }
  return r;
}

function permFromRank(r, n) {
  const avail = [0, 1, 2, 3, 4, 5, 6, 7].slice(0, n);
  const p = new Array(n);
  for (let i = 0; i < n; i++) {
    const f = FACT[n - 1 - i];
    const q = (r / f) | 0;
    r -= q * f;
    p[i] = avail.splice(q, 1)[0];
  }
  return p;
}

// Corner orientation, 0..2186: base-3 digits co[0..6] (co[7] is determined).
function twistIdx(co) {
  let t = 0;
  for (let i = 0; i < 7; i++) t = t * 3 + co[i];
  return t;
}
function twistFromIdx(t) {
  const co = new Array(8);
  let s = 0;
  for (let i = 6; i >= 0; i--) {
    co[i] = t % 3;
    s += co[i];
    t = (t / 3) | 0;
  }
  co[7] = (3 - (s % 3)) % 3;
  return co;
}

// Edge orientation, 0..2047: base-2 digits eo[0..10] (eo[11] is determined).
function flipIdx(eo) {
  let f = 0;
  for (let i = 0; i < 11; i++) f = f * 2 + eo[i];
  return f;
}
function flipFromIdx(f) {
  const eo = new Array(12);
  let s = 0;
  for (let i = 10; i >= 0; i--) {
    eo[i] = f % 2;
    s += eo[i];
    f = (f / 2) | 0;
  }
  eo[11] = s % 2;
  return eo;
}

// E-slice coordinate, 0..494: which 4 of the 12 edge positions hold the
// E-slice edges (FR, FL, BL, BR = edges 8..11). Enumerated in lexicographic
// order of the sorted position list, so encode/decode are one table lookup.
const SLICE_MASKS = [];
const SLICE_INDEX = new Map();
{
  const pos = [0, 1, 2, 3];
  const gen = (start, k) => {
    if (k === 4) {
      const mask = pos.reduce((m, p) => m | (1 << p), 0);
      SLICE_INDEX.set(mask, SLICE_MASKS.length);
      SLICE_MASKS.push(mask);
      return;
    }
    for (let p = start; p <= 12 - (4 - k); p++) {
      pos[k] = p;
      gen(p + 1, k + 1);
    }
  };
  gen(0, 0);
}
function sliceIdx(ep) {
  let mask = 0;
  for (let i = 0; i < 12; i++) if (ep[i] >= 8) mask |= 1 << i;
  return SLICE_INDEX.get(mask);
}
function epFromSliceMask(mask) {
  const ep = new Array(12);
  let ei = 8;
  let ui = 0;
  for (let i = 0; i < 12; i++) {
    if (mask & (1 << i)) ep[i] = ei++;
    else ep[i] = ui++;
  }
  return ep;
}

// Phase-2 coordinates: corner permutation (0..40319), permutation of the 8
// U/D-slice edges (0..40319), permutation of the 4 E-slice edges (0..23).
const cpIdx = (cp) => permRank(cp);
const epIdxUD = (ep) => permRank(ep.slice(0, 8));
const spIdx = (ep) => permRank([ep[8] - 8, ep[9] - 8, ep[10] - 8, ep[11] - 8]);

// ---------------------------------------------------------------------------
// Move tables and pruning tables (built once at startup)
// ---------------------------------------------------------------------------
let tablesReady = false;
let twMove;
let flMove;
let slMove;
let cpMove2;
let epMove2;
let spMove2;
let twPrun;
let flPrun;
let slPrun;
let twSlPrun; // combined twist x slice pruning table (2187*495 states)
let cpPrun;
let epPrun;
let spPrun;
let cpSpPrun; // combined corner-perm x E-slice-perm table (40320*24 states)
let epSpPrun; // combined edge-perm x E-slice-perm table (40320*24 states)

function applyMoveCorners(cp, co, m) {
  const ncp = new Array(8);
  const nco = new Array(8);
  for (let to = 0; to < 8; to++) {
    const from = m.cp[to];
    ncp[to] = cp[from];
    nco[to] = (co[from] + m.co[to]) % 3;
  }
  return [ncp, nco];
}
function applyMoveEdges(ep, eo, m) {
  const nep = new Array(12);
  const neo = new Array(12);
  for (let to = 0; to < 12; to++) {
    const from = m.ep[to];
    nep[to] = ep[from];
    neo[to] = (eo[from] + m.eo[to]) % 2;
  }
  return [nep, neo];
}

// Phase-2 moves: U, U2, U', D, D2, D', R2, L2, F2, B2.
const P2 = [0, 1, 2, 9, 10, 11, 4, 13, 7, 16];
// Opposite face of each face (U<->D, R<->L, F<->B).
const OPP = [3, 4, 5, 0, 1, 2];

// BFS pruning table: shortest distance from `start` over the given moves.
// -1 means unreachable (must not happen for these coordinates).
function buildPrune(moveTable, nStates, nMoves, start) {
  const prun = new Int8Array(nStates).fill(-1);
  prun[start] = 0;
  let frontier = [start];
  let depth = 0;
  while (frontier.length > 0) {
    depth++;
    const next = [];
    for (let s = 0; s < frontier.length; s++) {
      const base = frontier[s] * nMoves;
      for (let m = 0; m < nMoves; m++) {
        const ns = moveTable[base + m];
        if (prun[ns] < 0) {
          prun[ns] = depth;
          next.push(ns);
        }
      }
    }
    frontier = next;
  }
  return prun;
}

export function initTables() {
  if (tablesReady) return;
  const idCp = IDENTITY.cp;
  const idEp = IDENTITY.ep;
  const zeroCo = IDENTITY.co;
  const zeroEo = IDENTITY.eo;

  twMove = new Uint16Array(2187 * 18);
  for (let t = 0; t < 2187; t++) {
    const co = twistFromIdx(t);
    for (let m = 0; m < 18; m++) {
      const [, nco] = applyMoveCorners(idCp, co, MOVES[m]);
      twMove[t * 18 + m] = twistIdx(nco);
    }
  }
  flMove = new Uint16Array(2048 * 18);
  for (let f = 0; f < 2048; f++) {
    const eo = flipFromIdx(f);
    for (let m = 0; m < 18; m++) {
      const [, neo] = applyMoveEdges(idEp, eo, MOVES[m]);
      flMove[f * 18 + m] = flipIdx(neo);
    }
  }
  slMove = new Uint16Array(495 * 18);
  for (let s = 0; s < 495; s++) {
    const ep = epFromSliceMask(SLICE_MASKS[s]);
    for (let m = 0; m < 18; m++) {
      const [nep] = applyMoveEdges(ep, zeroEo, MOVES[m]);
      slMove[s * 18 + m] = sliceIdx(nep);
    }
  }
  cpMove2 = new Uint16Array(40320 * 10);
  for (let r = 0; r < 40320; r++) {
    const cp = permFromRank(r, 8);
    for (let mi = 0; mi < 10; mi++) {
      const [ncp] = applyMoveCorners(cp, zeroCo, MOVES[P2[mi]]);
      cpMove2[r * 10 + mi] = permRank(ncp);
    }
  }
  epMove2 = new Uint16Array(40320 * 10);
  for (let r = 0; r < 40320; r++) {
    const ep = permFromRank(r, 8).concat([8, 9, 10, 11]);
    for (let mi = 0; mi < 10; mi++) {
      const [nep] = applyMoveEdges(ep, zeroEo, MOVES[P2[mi]]);
      epMove2[r * 10 + mi] = permRank(nep.slice(0, 8));
    }
  }
  spMove2 = new Uint8Array(24 * 10);
  for (let r = 0; r < 24; r++) {
    const ep = [0, 1, 2, 3, 4, 5, 6, 7].concat(permFromRank(r, 4).map((x) => x + 8));
    for (let mi = 0; mi < 10; mi++) {
      const [nep] = applyMoveEdges(ep, zeroEo, MOVES[P2[mi]]);
      spMove2[r * 10 + mi] = permRank([nep[8] - 8, nep[9] - 8, nep[10] - 8, nep[11] - 8]);
    }
  }

  twPrun = buildPrune(twMove, 2187, 18, 0);
  flPrun = buildPrune(flMove, 2048, 18, 0);
  slPrun = buildPrune(slMove, 495, 18, sliceIdx(IDENTITY.ep));
  cpPrun = buildPrune(cpMove2, 40320, 10, 0);
  epPrun = buildPrune(epMove2, 40320, 10, 0);
  spPrun = buildPrune(spMove2, 24, 10, 0);

  // Combined phase-2 tables: the exact distance in the (corner-perm,
  // E-slice-perm) and (edge-perm, E-slice-perm) subspaces. Fixing a
  // permutation and the E-slice order together takes longer than fixing each
  // alone, so max(cpSp, epSp) is a much stronger admissible heuristic than
  // max(cp, ep, sp), which makes phase-2 searches far cheaper.
  cpSpPrun = new Int8Array(40320 * 24).fill(-1);
  epSpPrun = new Int8Array(40320 * 24).fill(-1);
  for (const [table, moveA, moveB] of [
    [cpSpPrun, cpMove2, spMove2],
    [epSpPrun, epMove2, spMove2],
  ]) {
    table[0] = 0;
    let frontier = [0];
    let depth = 0;
    while (frontier.length > 0) {
      depth++;
      const next = [];
      for (let s = 0; s < frontier.length; s++) {
        const state = frontier[s];
        const a = (state / 24) | 0;
        const b = state % 24;
        const aBase = a * 10;
        const bBase = b * 10;
        for (let mi = 0; mi < 10; mi++) {
          const ns = moveA[aBase + mi] * 24 + moveB[bBase + mi];
          if (table[ns] < 0) {
            table[ns] = depth;
            next.push(ns);
          }
        }
      }
      frontier = next;
    }
  }

  // Combined twist x slice table: the exact distance to G1 in the
  // (twist, slice) subspace, ignoring flip. Fixing twist and slice together
  // takes longer than fixing each alone, so this is a much stronger
  // admissible heuristic than max(twist, slice) -- it is what makes the
  // phase-1 search affordable on hard cubes. Indexed by tw*495+sl; built
  // from the single-coordinate move tables, no extra move table needed.
  twSlPrun = new Int8Array(2187 * 495).fill(-1);
  {
    const start = sliceIdx(IDENTITY.ep); // tw = 0
    twSlPrun[start] = 0;
    let frontier = [start];
    let depth = 0;
    while (frontier.length > 0) {
      depth++;
      const next = [];
      for (let s = 0; s < frontier.length; s++) {
        const state = frontier[s];
        const tw = (state / 495) | 0;
        const sl = state % 495;
        const twBase = tw * 18;
        const slBase = sl * 18;
        for (let m = 0; m < 18; m++) {
          const ns = twMove[twBase + m] * 495 + slMove[slBase + m];
          if (twSlPrun[ns] < 0) {
            twSlPrun[ns] = depth;
            next.push(ns);
          }
        }
      }
      frontier = next;
    }
  }
  tablesReady = true;
}

// ---------------------------------------------------------------------------
// Search. All budgets are node counts, never wall-clock, so two runs of the
// program write identical bytes.
// ---------------------------------------------------------------------------
const MISS = 0;
const STOP = 1;
const ABORT = 2; // global node budget exhausted
const P2_ABORT = 3; // single phase-2 call exceeded its own node cap

// Tunables (fixed constants: determinism).
const NODE_BUDGET = 100000000; // search nodes per cube, all stages together
const P2_CAP = 1000000; // nodes allowed for one phase-2 call
const ENUM_PER_D1 = 2000; // phase-1 solutions tried per phase-1 depth
const MAX_FIRST_TOTAL = 22;
const PHASE1_MAX_DEPTH = 12;

let nodes = 0;
let nodeBudget = NODE_BUDGET;
let p2nodes = 0;

// A move is allowed after prevFace when it is not the same face, and not the
// opposite face in the non-canonical order (D after U, L after R, B after F
// are the same cube state as the reverse order, since opposite faces
// commute, so only one order is ever generated).
function allowedMove(face, prevFace) {
  if (face === prevFace) return false;
  if (prevFace >= 0 && OPP[prevFace] === face && face < prevFace) return false;
  return true;
}

// Move orders for phase-1 enumeration: the same face order rotated, so each
// depth's search starts from a different face and finds different G1 states
// (a fixed order keeps returning the same states, whose phase-2 depths are
// all similar). Each order lists the 18 moves face by face.
const FACE_ORDERS = [
  [0, 1, 2, 3, 4, 5],
  [1, 2, 3, 4, 5, 0],
  [2, 3, 4, 5, 0, 1],
  [5, 4, 3, 2, 1, 0],
];
const MOVE_ORDERS = FACE_ORDERS.map((faces) => faces.flatMap((f) => [f * 3, f * 3 + 1, f * 3 + 2]));

// Phase-1 DFS. When the state reaches G1 (heuristic 0) the callback runs
// with the path so far; returning true from it stops the whole enumeration.
// `order` is the order moves are tried in: rotating it per depth makes the
// search find different G1 states (different phase-2 depths) instead of the
// same ones the fixed order keeps returning.
function dfs1(tw, fl, sl, depth, prevFace, path, onSolution, order) {
  nodes++;
  if (nodes >= nodeBudget) return ABORT;
  const h = Math.max(twSlPrun[tw * 495 + sl], flPrun[fl]);
  if (h > depth) return MISS;
  if (h === 0) return onSolution(path) ? STOP : MISS;
  for (let oi = 0; oi < 18; oi++) {
    const m = order[oi];
    const face = (m / 3) | 0;
    if (!allowedMove(face, prevFace)) continue;
    path.push(m);
    const r = dfs1(
      twMove[tw * 18 + m],
      flMove[fl * 18 + m],
      slMove[sl * 18 + m],
      depth - 1,
      face,
      path,
      onSolution,
      order,
    );
    if (r === MISS) {
      path.pop();
      continue;
    }
    return r;
  }
  return MISS;
}

// Phase-2 DFS (IDA*, moves restricted to P2). Returns STOP with the path
// filled when solved.
function dfs2(cp, ep, sp, depth, prevFace, path) {
  nodes++;
  p2nodes++;
  if (nodes >= nodeBudget) return ABORT;
  if (p2nodes >= P2_CAP) return P2_ABORT;
  const h = Math.max(cpSpPrun[cp * 24 + sp], epSpPrun[ep * 24 + sp]);
  if (h > depth) return MISS;
  if (h === 0) return STOP;
  for (let mi = 0; mi < 10; mi++) {
    const m = P2[mi];
    const face = (m / 3) | 0;
    if (!allowedMove(face, prevFace)) continue;
    path.push(m);
    const r = dfs2(
      cpMove2[cp * 10 + mi],
      epMove2[ep * 10 + mi],
      spMove2[sp * 10 + mi],
      depth - 1,
      face,
      path,
    );
    if (r === MISS) {
      path.pop();
      continue;
    }
    return r;
  }
  return MISS;
}

function searchPhase2(cp, ep, sp, maxDepth) {
  const h0 = Math.max(cpSpPrun[cp * 24 + sp], epSpPrun[ep * 24 + sp]);
  for (let d = h0; d <= maxDepth; d++) {
    const path = [];
    p2nodes = 0;
    const r = dfs2(cp, ep, sp, d, -1, path);
    if (r === STOP) return path;
    if (r === ABORT) return null; // global budget gone; caller checks `nodes`
    if (r === P2_ABORT) return null; // deeper d needs at least as many nodes
  }
  return null;
}

function applyPath(cube, path) {
  const c = cloneCube(cube);
  for (let i = 0; i < path.length; i++) applyMoveTo(c, MOVES[path[i]]);
  return c;
}

// Merge consecutive moves on the same face (powers add mod 4; 0 cancels).
// The phase-1/phase-2 boundary can produce these (e.g. F followed by F2).
function compressMoves(moves) {
  const out = [];
  for (const m of moves) {
    const face = (m / 3) | 0;
    const q = (m % 3) + 1; // quarter turns: 1, 2 or 3
    if (out.length > 0 && ((out[out.length - 1] / 3) | 0) === face) {
      const last = out.pop();
      const total = ((last % 3) + 1 + q) % 4;
      if (total === 1) out.push(face * 3 + 0);
      else if (total === 2) out.push(face * 3 + 1);
      else if (total === 3) out.push(face * 3 + 2);
    } else {
      out.push(m);
    }
  }
  return out;
}

function phase2Coords(c) {
  return [permRank(c.cp), permRank(c.ep.slice(0, 8)), permRank([c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8])];
}

export function solveCube(cube, budget) {
  initTables();
  nodes = 0;
  nodeBudget = budget === undefined ? NODE_BUDGET : budget;
  const tw0 = twistIdx(cube.co);
  const fl0 = flipIdx(cube.eo);
  const sl0 = sliceIdx(cube.ep);
  let best = null;
  let bestLen = Infinity;

  // Single pass over phase-1 depths, shallow first. For each phase-1
  // solution, run phase 2 with the tightest bound that could still improve
  // the best total found so far (22 while nothing is found yet, so the
  // first solution found is a valid <=22 answer and no cube is left
  // unsolved). Phase 2 returns the minimal depth for that state, so one
  // call per phase-1 solution is enough, and as the best total drops the
  // bound tightens and later phase-2 calls get cheaper. The node budget
  // caps the whole search, so the output is deterministic.
  // G1 states reached before (the depth-11 search re-finds depth-10
  // solutions through the early-G1 trigger) are skipped unless reached by
  // a strictly shorter path: the same state can never give a better total
  // through a longer phase 1.
  const lb = Math.max(twSlPrun[tw0 * 495 + sl0], flPrun[fl0]);
  const seen = new Map();
  for (let d1 = lb; d1 <= PHASE1_MAX_DEPTH; d1++) {
    let tried = 0;
    const order = MOVE_ORDERS[(d1 - lb) % MOVE_ORDERS.length];
    const r = dfs1(tw0, fl0, sl0, d1, -1, [], (p) => {
      tried++;
      const maxD2 = (bestLen === Infinity ? MAX_FIRST_TOTAL : bestLen - 1) - p.length;
      if (maxD2 >= 0) {
        const [cp, ep, sp] = phase2Coords(applyPath(cube, p));
        const key = cp + ',' + ep + ',' + sp;
        const prevLen = seen.get(key);
        if (prevLen === undefined || prevLen > p.length) {
          seen.set(key, p.length);
          const p2 = searchPhase2(cp, ep, sp, maxD2);
          if (p2) {
            best = compressMoves(p.slice().concat(p2));
            bestLen = best.length;
          }
        }
      }
      if (nodes >= nodeBudget) return true;
      return tried >= ENUM_PER_D1;
    }, order);
    if (r === ABORT || nodes >= nodeBudget) break;
  }
  return best;
}

// How many search nodes the last solveCube call used (for tuning only).
export function lastNodes() {
  return nodes;
}

// Diagnostic helpers (not used by the entry point): expose coordinates,
// tables and the two phases so tests can check them against real cubes.
export function coordsOf(c) {
  return {
    tw: twistIdx(c.co),
    fl: flipIdx(c.eo),
    sl: sliceIdx(c.ep),
    cp: permRank(c.cp),
    ep: permRank(c.ep.slice(0, 8)),
    sp: permRank([c.ep[8] - 8, c.ep[9] - 8, c.ep[10] - 8, c.ep[11] - 8]),
  };
}
export function debugTables() {
  initTables();
  return { twMove, flMove, slMove, cpMove2, epMove2, spMove2, twPrun, flPrun, slPrun, twSlPrun, cpPrun, epPrun, spPrun, cpSpPrun, epSpPrun };
}
export function debugPhase1(cube, maxDepth, budget) {
  initTables();
  nodes = 0;
  nodeBudget = budget;
  const sols = [];
  const r = dfs1(twistIdx(cube.co), flipIdx(cube.eo), sliceIdx(cube.ep), maxDepth, -1, [], (p) => {
    sols.push(p.slice());
    return sols.length >= 5;
  }, MOVE_ORDERS[0]);
  return { sols, nodes, r };
}
export function debugPhase2(cube, maxDepth, budget) {
  initTables();
  nodes = 0;
  nodeBudget = budget;
  const [cp, ep, sp] = phase2Coords(cube);
  const p = searchPhase2(cp, ep, sp, maxDepth);
  return { path: p, nodes };
}

// ---------------------------------------------------------------------------
// Entry point
// ---------------------------------------------------------------------------
function runMain() {
  const I = process.env.MAKEFUN_INPUT_DIR ?? '/input';
  const O = process.env.MAKEFUN_OUTPUT_DIR ?? '/output';
  initTables();
  for (const id of readdirSync(I).sort()) {
    const cube = fromFacelets(readFileSync(join(I, id, 'cube.txt'), 'utf8').trim());
    if (cube === null) throw new Error(`${id}/cube.txt names no cube`);
    const moves = solveCube(cube) ?? [];
    mkdirSync(join(O, id), { recursive: true });
    writeFileSync(join(O, id, 'solution.txt'), moves.map(moveName).join(' ') + '\n');
  }
}

if (process.argv[1] && process.argv[1].endsWith('main.ts')) runMain();
