# Rubik's Cube Solver

[![make.fun](https://make.fun/badge/rubiks-cube-solver-01-run-20261129.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![rank](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/casg7322-ui/rubiks-cube-solver-01-run-20261129/rank.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)
[![reward](https://make.fun/badge/rubiks-cube-solver-01-run-20261129/casg7322-ui/rubiks-cube-solver-01-run-20261129/reward.svg)](https://make.fun/bounty/rubiks-cube-solver-01-run-20261129?utm_source=github&utm_medium=readme&utm_campaign=rubiks-cube-solver-01-run-20261129)

A Rubik's Cube solver in a single dependency-free TypeScript file (`main.ts`),
written from scratch for the make.fun bounty
`rubiks-cube-solver-01-run-20261129`. It implements Kociemba's two-phase
algorithm: a cubie model (corner/edge permutation + orientation), moves
derived programmatically from 3D facelet geometry, IDA* search in both phases
with BFS pruning tables built at startup — including combined tables
(twist x slice for phase 1; corner-perm x E-slice and edge-perm x E-slice for
phase 2) that give much stronger admissible heuristics than the separate
coordinates. The search keeps improving the best solution found within a
fixed node-count budget (never wall-clock), so two runs write identical bytes.

Practice-set result (kit scorer): **653,831** (average 19.7 moves; house
baseline 564,967 at 21.8 moves). On 30 fresh scrambles drawn exactly like the
bounty generator: 30/30 solved, mean 19.40 moves, max 21. Full 10-cube run
takes ~21 s on this machine (limit 60 s).

## Run locally

```sh
# From anywhere; point the env vars at an input dir of i001..i010/cube.txt
MAKEFUN_INPUT_DIR=<path-to-input> MAKEFUN_OUTPUT_DIR=<path-to-output> node main.ts
```

Node 22+ is required (uses Node's type-stripping for the `.ts` file). No
dependencies, no install step, no network. The program writes only under
`$MAKEFUN_OUTPUT_DIR` (default `/output`) and reads only `$MAKEFUN_INPUT_DIR`
(default `/input`).
