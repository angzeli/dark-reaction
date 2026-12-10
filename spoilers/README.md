# spoilers/

> **Spoiler warning.** Everything in this folder gives the game away: every ending by name, the
> shortest way to each, every hidden thing and where it is. If you haven't played *Dark Reaction*
> 《暗反應》 and mean to, stop here. Nothing in this folder is linked from the project's README.

This is the output of the automated playtester (`scripts/playtester/`, plan in
[`docs/PLAYTEST_PLAN.md`](../docs/PLAYTEST_PLAN.md), tracking issue #224). The tool drives the real
engine and content headlessly, searches the game's state graph, and writes what it finds here.

| File | Gate | What it is |
|---|---|---|
| `graph.json` | G1 | The explorer's results: the night graph, the scene graph, a witness for every item reached, and a summary. |
| `REPORT.md` | G2 | The report: endings, unreachable content, dead ends, softlocks, flags, language parity. *(not yet)* |
| `map.svg` | G3 | The ending map. *(not yet)* |
| `run.log` | | Timings of the last run. Git-ignored. |
| `full-graph.ndjson` | | Every edge explored, written only with `--full-graph`. Large; git-ignored. |

## Regenerating `graph.json`

```sh
node scripts/playtester/run.ts
```

About three minutes on four cores at the default budgets. `--help` lists the options. The output
depends only on the commit and the options, never on the thread count or the machine (no timings
or hostnames are written to it), so a rerun on the same commit gives the same file byte for byte.
The options used are recorded in the file.

## `graph.json`

Keys are sorted, and short arrays sit on one line, so diffs stay readable.

- **`schema`**: the file's version (1).
- **`content`**: a hash of the content explored.
- **`options`**: the budgets and switches the run used.
- **`summary`**:
  - `coverage`: the items the content defines, how many have a witness (overall and by kind), and those left out by construction (found only on the title screen, where no game exists);
  - `unwitnessed`: the items with no witness yet, and how near the last goal search came (in its distance units). G2 decides, item by item, whether each is unreachable or unknown;
  - `endings`: for each ending, the shortest witness found (actions, nights, the path) and how many 02:47 states in the night graph lead to it;
  - `nights`: how many distinct 02:47 states were met, explored, and explored exhaustively; the states expanded; the number of waves; and why the search stopped (each night's own detail is in `nightGraph`);
  - `goals`: per round of goal searches, the items tried and found;
  - `counters`: each numeric field, its ceiling and why, and the largest value reached;
  - `idle`: what waiting every night out does (the loop counter has no bound; the key closes the cycle);
  - `lemmas`: the dead-end and 03:33 lemmas, re-proved on the content;
  - `puzzleReduction`: whether the three facts behind the three-result puzzle reduction hold;
  - `outsideFinds`: anomalies found outside the engine (console commands, a key sequence), and any condition that decides play and reads them (none should);
  - `findings`: dead ends, unbounded counters, waits that don't move the clock, and the tool's own consistency checks, each with the path that shows it;
  - `selfChecks`: how many key self-checks ran (two states merged under one key must play alike);
  - `verified`: how many witnesses were replayed on the plain engine, each checked to show its item, and which failed.
- **`nightGraph`**: one node per distinct 02:47 state met (its key, where it came from, the loop and act, whether and how far it was explored, and the endings reachable from it along the graph), and edges between nights and into endings, each with the fewest actions found.
- **`sceneGraph`**: every scene and ending as a node, with whether it was witnessed, and every move seen between them, with how (a choice id, `back`, `walk`, `puzzle`, `wait`, or `03:33` for the move back to the start when a night ends, and for an ending that comes with it) and in which acts. This is the map's input.
- **`witnesses`**: for every item reached, the shortest path found from a new game, as action labels: `c:<choice>`, `meta:back`, `go:<location>`, `wait:<minutes>`, `strike:<fudge>`, `pz:<result>:<minutes>`. `extra` names something the UI does at the end of the path, outside the engine's actions (`console:<anomaly>` for a console command, `keys:<anomaly>` for a key sequence).
