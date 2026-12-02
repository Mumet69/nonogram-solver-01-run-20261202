[![make.fun · nonogram-solver-01-run-20261202](https://make.fun/badge/nonogram-solver-01-run-20261202.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![rank](https://make.fun/badge/nonogram-solver-01-run-20261202/Mumet69/nonogram-solver-01-run-20261202/rank.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202/leaderboard?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)
[![reward](https://make.fun/badge/nonogram-solver-01-run-20261202/Mumet69/nonogram-solver-01-run-20261202/reward.svg)](https://make.fun/bounty/nonogram-solver-01-run-20261202?utm_source=github&utm_medium=readme&utm_campaign=nonogram-solver-01-run-20261202)

# Nonogram Solver

A deterministic nonogram (paint-by-numbers) solver that answers a whole set
of 10 puzzles in one run, inside the 60-second wall budget.

## How it works

- **Exact line solver** — forward/backward dynamic programming over each
  row's and column's block placements, intersected to fix forced cells,
  iterated to a fixed point.
- **CDCL-lite search** — when propagation stalls, depth-first search with
  geometric restarts and learned conflict clauses: a contradicted line is
  shrunk to a minimal unsatisfiable subset of cells and its negation is
  learned, then unit-propagated.
- **Deterministic by construction** — no wall clock, no randomness, fixed
  per-puzzle conflict budgets by area, smallest puzzles first. Two runs
  write byte-identical outputs.

## Run it

```sh
mkdir -p out && MAKEFUN_INPUT_DIR=practice/input MAKEFUN_OUTPUT_DIR=out node main.ts
```

Reads `/input/<id>/puzzle.txt` (or `$MAKEFUN_INPUT_DIR`) and writes
`/output/<id>/solution.txt` (`#` filled, `.` empty, one line per row).

## Practice score

600,000 / 1,000,000 on the kit's practice set (6 of 10 instances solved:
i001–i006), in ~14 s of the 60 s budget, verified with the kit's
`grade-local` (answered 10, passed 1, both executions byte-identical).

Built for the [nonogram solver bounty](https://make.fun/bounty/nonogram-solver-01-run-20261202)
on make.fun.

<!-- x8txzvb2 -->
