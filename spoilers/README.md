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
| `REPORT.md` | G2 | The report: endings, unreachable content, dead ends, softlocks, flags, choices with no later effect, language parity, and how far to trust it. Each finding about something reachable has the actions that reproduce it. |
| `hints.json` | G2 | Lines of actions built by hand for items the search alone didn't reach, and for values of conditions it never saw. The search starts from them as it does from the scripted routes, plays them with the condition audit on, and checks every run that each still replays and shows what it is for. Edited by hand. |
| `map.svg` | G3 | The ending map. *(not yet)* |
| `run.log` | | Timings of the last run. Git-ignored. |
| `full-graph.ndjson` | | Every edge explored, written only with `--full-graph`. Large; git-ignored. |

## Regenerating `graph.json` and `REPORT.md`

```sh
node scripts/playtester/run.ts
```

A few minutes on four cores at the default budgets. `--help` lists the options. The output
depends only on the commit and the options, never on the thread count or the machine (no timings
or hostnames are written to it), so a rerun on the same commit gives the same file byte for byte.
The options used are recorded in both files, and so are the hints the run seeded from (they change
the results too): `REPORT.md`'s header names the file, and `graph.json`'s `hints` adds a hash of it,
so a run with `--no-hints` or another `--hints FILE` can be told from a default one. Exit codes:

- **0**: the run finished. Findings about the game, a hint that no longer does its job among them, are in the report.
- **1**: the tool found itself wrong (`REPORT.md` §8 lists each way, with a reproduction where there is one), or it crashed.
- **2**: bad options, or a hints file that is missing (when `--hints` names it, `--hints ''` included) or not valid. Nothing is written.

## `graph.json`

Keys are sorted, and short arrays sit on one line, so diffs stay readable.

- **`schema`**: the file's version (1).
- **`content`**: a hash of the content explored.
- **`options`**: the budgets and switches the run used.
- **`hints`**: the hints the run seeded from, which change the results too: the file (or why there were none), how many, and the file's SHA-256 (first 16 hex digits).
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

## `REPORT.md`

Regenerated, never edited. Its sections:

1. **Endings**: for each, the shortest witness (actions, nights, in-game minutes), a lower bound from
   the structural relaxation (a bound equal to the witness proves it shortest), and the states that
   lead to it, counted one action away and still able to reach it, within the explored graph, whose
   size is given.
2. **Unreachable**: every item is witnessed (W), proven unreachable by the relaxation (P, with what
   it needs that nothing writes), or unknown (U). Also: what lies outside any game, how each witness
   was found, and whether each hint still replays.
3. **Dead ends**: the lemma that rules them out, re-proved, and the states checked.
4. **Softlocks**: every 02:47 state met, and how it was shown to reach an ending.
5. **Flags**: set but never read, read only as part of a count, read but never set, and **constant
   reads** (a condition that was always true, or always false, wherever the run evaluated it). Each
   run replays every reproduction this section prints and checks it shows what it reproduces.
6. **Choices with no later effect**: by whether anything a choice writes ever decided, later, a
   condition that changes what can be done or what is shown (an achievement's or a notebook aside's
   condition changes neither); time is put aside.
7. **Language parity**: key by key, every paragraph shown rendered in both languages, and the keys
   only the UI draws.
8. **How far to trust this**: the tool's checks on itself, and the counters.

Reproductions are action labels from a new game, as in `graph.json`'s witnesses.

## `hints.json`

`{ "hints": [{ "for": [items], "reads": [reads], "path": [action labels], "why": "…" }] }`. Each
`path` is played label by label from a new game, with the condition audit on. `reads` (optional)
lists conditions the line reads with a value the search alone never saw, each as
`{ "site", "owner", "cond", "value" }`: the audit site (`choice.if`, `scene.text`, `lightsout.text`,
`epilogue`, …), its owner (`choice:…`, `scene:…`, `lightsout:…`, `ending:…`), the condition as the
content writes it, and `true` or `false`. The run checks that the line itself reads each one with
that value; a read that names no such condition, or that the line reads only the other way or not
at all, breaks the hint. A condition the whole run still reads one way only stays in `REPORT.md`
§5's constant reads. The run reads `spoilers/hints.json` if it exists (`--hints FILE`
names another, which must exist; `--no-hints` reads none), and the report's header says which. A label that isn't on offer stops the hint, and the report says
where (`REPORT.md` §2); a hint that no longer shows an item in `for` is reported the same way.
