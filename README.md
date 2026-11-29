# Rubik's Cube Solver

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/casg7322-ui/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/casg7322-ui/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver for the make.fun `rubiks-cube-solver-01-run-20261129`
bounty, written from scratch in a single dependency-free file (`main.ts`,
Node 22). It implements Kociemba's two-phase algorithm:

- **Cubie model** (corner/edge permutation + orientation). The 18 moves are
  not hand-typed: each face turn is derived from 3D facelet geometry, applied
  to the solved cube, and read back as a cubie move — so the move tables
  cannot suffer transcription errors.
- **Phase 1** reaches subgroup G1 (oriented edges/corners, E-slice edges in
  the E-slice) with IDA* over twist/flip/slice coordinates, guided by a
  combined twist×flip pruning table plus a slice table, both built by BFS at
  startup.
- **Phase 2** solves inside G1 with IDA* over corner/edge/E-slice
  permutation coordinates, guided by combined (corner×slice) and
  (edge×slice) pruning tables.
- **Length optimization:** instead of stopping at the first solution, it
  enumerates phase-1 solutions in increasing depth and keeps any strictly
  shorter total. Practice set: 653,831 points (average 19.9 moves), against
  the house baseline's 564,967.
- **Deterministic:** every search budget is a node count — no wall clock, no
  randomness anywhere in the solver path — so two runs write byte-identical
  solutions. A per-cube node cap plus a run-wide throttle keep the whole
  10-cube run comfortably inside the 60-second wall (about 22 s on the
  practice set).

## Run locally

```sh
mkdir -p out
MAKEFUN_INPUT_DIR=<kit>/practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

It reads `$MAKEFUN_INPUT_DIR/<id>/cube.txt` (54-letter facelet string,
Kociemba order) for each instance and writes
`$MAKEFUN_OUTPUT_DIR/<id>/solution.txt` (moves separated by spaces, half-turn
metric). It writes only to `$MAKEFUN_OUTPUT_DIR`, reads nothing outside the
input directory, and uses no network or dependencies.
