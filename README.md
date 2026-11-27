# makefun-diff-speed-01

[![make.fun bounty](https://make.fun/badge/diff-speed-01-run-20261126.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![rank](https://make.fun/badge/diff-speed-01-run-20261126/ASEP9929/makefun-diff-speed-01/rank.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)
[![reward](https://make.fun/badge/diff-speed-01-run-20261126/ASEP9929/makefun-diff-speed-01/reward.svg)](https://make.fun/bounty/diff-speed-01-run-20261126)

A faster drop-in for [makefun-diff 1.0.0](https://make.fun/bounty/diff-speed-01-run-20261126),
entered in the [Diff two texts faster, 27 November 2026](https://make.fun/bounty/diff-speed-01-run-20261126)
bounty. `solve.js` returns exactly the answer makefun-diff 1.0.0 returns for
every input — the same lines, the same Myers edit script with the deletion
winning ties and no edge pruning, the same patch format — only faster:
about 3x the house baseline on the practice set (median ~440 ms vs ~1,326 ms
for 4 cases).

## How it works

- Lines are interned once to small integer ids (one `Map` pass), so the
  search compares integers instead of strings.
- Myers's greedy search runs over `Int32Array`s, one V snapshot per `d`
  kept in chunked flat storage (snapshot `d` starts at global offset `d*d`),
  and the script is recovered by backtracking — instead of copying linked
  path objects at every step, which is the reference's cost.
- The patch is rendered exactly as the reference renders it: 3 lines of
  context, hunks merged when at most 6 kept lines apart, `%` after a line
  that ends its text with no newline.

## Layout

- `solve.js` — the entry: `run(input)` returns makefun-diff's answer.
- `main.ts` — the harness driver (the house baseline's driver, unchanged):
  reads `/input/cases.json`, answers each case alone with `run`, writes
  `/output/answers.json`.

## License

MIT. See [LICENSE](LICENSE).
