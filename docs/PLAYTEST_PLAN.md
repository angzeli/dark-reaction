# Playtest plan: an automated playtester for Dark Reaction《暗反應》

**Status:** G0 approved (#225), with the recommendations for D1–D10. G1, the explorer, is in `scripts/playtester/`: `node scripts/playtester/run.ts` writes `spoilers/graph.json`. Nothing in this work changes the game.

**No spoilers here.** This file names mechanics, ids and counts, never story. Everything that reveals plot (endings by name, routes, hidden things, the findings themselves) goes under `spoilers/`, from G1 on, and stays out of the README.

## 0. In short

- **What:** a headless playtester that drives the real engine and content, builds a state graph of what a player can reach, and writes a report (`spoilers/REPORT.md`), a map (`spoilers/map.svg`) and a CI regression test.
- **The key finding of G0 is about size.** The game is a 46-minute clock with 89 once-per-night choices, 77 of them looks, so its state space is combinatorial in *which* looks a player has taken by each minute. Measured at this commit with the exact key (§4.3), the first night alone has **192,591 distinct states in the single minute 02:52, and 1,000,230 at 02:53**: five- to six-fold growth every minute (§3). Even an over-approximation that lifts the once-per-night limits grows from 3,282 states at 02:52 to 646,809 at 02:59, and is still growing. **No search, however states are hashed, can enumerate the whole game.**
- **So completeness is defined over content, not over states.** Every ending, scene, choice, passage, event, notebook entry, puzzle outcome and lights-out rule is either **witnessed** (a choice sequence that the real engine replays from a new game) or **proven unreachable** (a static argument over the content's closed condition language, checked by the tool). Anything that is neither is listed as **unknown**, never dropped quietly. Properties over *all* states (dead ends, softlocks) are proven by lemmas the tool checks on every build, and also checked on every state the search visits.
- **The search itself is what you asked for.** It works on states, not paths, keyed by a SHA-256 hash of the full behaviour-relevant state. It is deterministic (no random sampling anywhere; budgets count states, never seconds) and guarded against unbounded counters (§4.4).
- **Decisions for you** are in §9. The two that matter most: whether you accept this definition of "complete" (D1), and whether to target v1.1.0, which is `main` today, rather than v1.0.0 (D2).

## 1. Scope and ground rules

- **Report-only.** No change to story text, choices or game logic. Each bug found becomes its own GitHub issue (with a reproducing choice sequence), not a fix.
- **Real logic, headless.** The tool imports `src/engine/engine.ts`, `src/content/index.ts`, `src/puzzles/logic.ts` and `src/i18n/i18n.ts`, and drives the same `Game` API the UI and the validator use. It doesn't re-implement any rule. Where a proof needs a modified world (§4.6), the modification is a mechanical transform of the content *data*, run through the same engine, and the transform is part of the report.
- **Deterministic.** The same commit gives a byte-identical report and graph (§4.9).
- **Workflow.** One tracking issue for the tool (#224); work on the branch this session is given (`claude/vigilant-feynman-pipvci`; `CLAUDE.md` would name it `ci/playtester-224`); a PR per gate; nothing pushed to `main`; I stop after each gate and wait for your review.
- **Target.** The brief says v1.0.0, and "before I write v1.1.0". But v1.1.0 is already tagged and released (2026-11-25), on the commit `main` is at today: f068eff, with M7's anomalies, achievements and cameos. I propose to run against that commit, since whatever comes next builds on it, and to keep running against `main` as it moves (D2). Every count in this plan is for f068eff.
- **Existing QA.** `scripts/qa/` already has three layers (`docs/qa/README.md`). Layer 1 is a seeded, *sampled* explorer and fuzzer that checks invariants on every transition. The new tool is a separate piece (`scripts/playtester/`), and it leaves Layer 1 untouched. It differs in four ways: no sampling, an exact state key (Layer 1 merges some states that don't play the same; §4.3), proofs alongside witnesses, and the report and map you asked for. It reuses Layer 1's action model where that model is exact (§4.2).

## 2. How the game is represented

### 2.1 The engine

`Game` (`src/engine/engine.ts`) is pure TypeScript with no DOM: content in, state out. The UI, the validator (its route player `src/engine/simulate.ts` and its fuzz walk), the Playwright bot and Layer 1 all drive the same core calls:

| Call | What it does |
|---|---|
| `choices()` | What the player can do now. Empty while `busy`: a transition card is queued, a puzzle is open, or the game has ended. |
| `choose(id)` | Make a choice. Achievements tied to the choice are judged first, against the state before it. Then the choice is marked used, its result text is evaluated, its effects apply and any scene change happens. Unless an ending was set, its minutes pass (events fire minute by minute), then any walk, unless 03:33 came first. |
| `completePuzzle(result)` | A puzzle view reports `{ solved, failed?, minutes }`. |
| `correctFudge(id)` | Strike a fudge through in the notebook (1 minute). An action that sits outside `choices()`. |
| `takeCard()` | Consume a queued transition (lights out, act title, ending). The UI plays it; headless code drains it. |

Outside that list, `discover(id)` records an anomaly (the UI calls it for things found outside the engine, §2.7), and `useHint(id)` changes only the hint count, which nothing reads.

### 2.2 Game state

One plain object, `GameState` (`src/engine/types.ts`), saved as-is (schema 3). Grouped:

| Group | Fields | Reset at 03:33? | Read by conditions? |
|---|---|---|---|
| **Clock and place** | `loop`, `minute` (0 = 02:47 … 46 = 03:33), `act`, `actLoop`, `location`, `scene`, `menu` (`none` / `travel` / `wait`) | minute, place and menu reset | yes, except `menu` (only `choices()` reads it); `loop` only through thresholds and a cycle test (§4.4) |
| **Tonight** | `inventory`, `lflags` (loop flags), `usedLoop`, `firedEvents`, `chaseUsed`, `restUsed`, `chasedThisLoop`, `restedThisLoop`, `puzzle`, `darkRun`, `puzzleData` | yes | inventory, lflags, `used`; the rest drive engine rules, except `puzzleData`, which only the UI reads |
| **Persistent** | `flags`, `known` (notebook entries, with the loop and minute learned), `solved`, `usedEver`, `fragments`, `fudges` (`{ id, corrected, loop }`), `fudgesEver`, `obsession`, `anomalies` | no | yes, but not every id (§4.3) |
| **Hidden tracks** | honesty (`fudges`, `fudgesEver`), rest vs obsession (`obsession`), connection (`fragments`) | no | yes |
| **Outcome** | `ending`, `cards` | — | `ended` |
| **Presentation and history** | `display` (paragraphs on screen), `turns`, `hints`, `loops` (the loop log), `margins`, `achievements`, `v` (the schema version) | — | **never** |

So the brief's "scene, flags, inventory, counters" map to: scene = `location` + `scene` + `menu` (+ `puzzle`); flags = `flags` (persistent) and `lflags` (per night), plus `known`, `solved`, `fragments` and `anomalies`, which conditions read the same way; inventory = `inventory` (per night; your lanyard is given back at every 02:47); counters = `loop`, `minute`, `obsession`, `fudgesEver`, the fragment count, and the unread `turns`.

Arrays are used as sets, but their order follows acquisition order (taking the lanyard off and on re-appends it). The key sorts them (§4.3).

### 2.3 Content: scenes, choices, conditions, effects

All story is typed data under `src/content/`; the engine has no story text. At this commit:

| Thing | Count |
|---|---|
| Locations (rooms) / walking edges | 8 / 14 (every room reaches the other 7; 1–4 minutes) |
| Scenes | 23: 9 hubs (one room's entry scene is a hub too), 3 `noBack`, 2 `backFirst`, 1 `unrecorded`, none with `onEnter` |
| Content choices | 151: 89 once per night, 62 repeatable, none once per game; 19 move to another scene; 26 take no time |
| Timed events | 14 (2 ambient, 1 that holds the last page, 8 with an `until`, 6 with effects) |
| Lights-out rules (03:33, first match wins) | 7 |
| Phantom rules (checked at 02:47) | 11, ten of them writing phantom pages; 3 more phantom pages come from lights-out rules |
| Notebook entries | 64 |
| Puzzles | 10 |
| Endings | 6 |
| Anomalies / achievements | 40 / 16 |

- **Conditions** (`Cond`) are a closed, serialisable language of 28 kinds: `all`/`any`/`not` over 25 kinds of atom such as `flag`, `lflag`, `know`, `item`, `solved`, `fragment`, `used`, `anomaly`, `scene`, `at`, `act`, thresholds (`loopGte`, `minuteGte`, `obsessionGte`, `fragmentsGte`, `uncorrectedGte`, `loopsInActGte`) and a cycle test (`loopMod`). `holds()` (`src/engine/conditions.ts`) is the only evaluator. Because the language is closed, a static pass can list every read of every atom exactly. That is what makes the key (§4.3) and the flag analysis (§5) exact.
- **Conditions are read in thirteen places:** choice `if`, choice result text, scene text, the 02:47 text, location entry rules, events, lights-out rules, act transitions, phantoms, puzzle texts, epilogues, achievements and notebook asides (past-you's pencil). Layer 1's model reads the first eleven. It misses achievements and asides, so its loop cap is 5 where an achievement reads 13: harmless for the play it checks, but it would hide that achievement.
- **Effects** (`Effect`) are a closed language too: learn, flag/unflag, lflag/unlflag, give/take, fragment, fudge, chase, rest, time, timeTo, anomaly, go, scene, hub, puzzle, solve, ending.
- **What the player is offered:** the visible content choices (their `if` holds; not used tonight if once per night). Hubs add *Go somewhere else…* (7 rooms) and *Wait…* (1, 5 or 10 minutes); other scenes add *Back* (first, where the first choice would end the game), unless `noBack`. Waits are interruptible: an event that isn't ambient cuts a wait short.
- **Text with state:** 8 text references compute `{placeholders}` from the state. A trace with a `Proxy` shows that all of them read only `minute`.

### 2.4 Time and the loop

- A night runs from minute 0 (02:47) to minute 46 (03:33). Most actions cost minutes (26 content choices, the menus and Back take none), and events fire as each minute arrives. A walk lets its minutes pass first, then arrives, and anything that came due on the way fires on arrival if it still applies.
- At 03:33, obsession first goes up by one if you chased tonight and didn't rest. Then the first lights-out rule that holds runs. A rule that opens a puzzle (or ends the game) replaces the reset; the puzzle's night resets when it closes, whatever its result, unless it ended the game. Any other rule adds its text and effects, and the night resets as usual.
- The reset: the loop counter goes up; inventory, loop flags and tonight's bookkeeping empty; knowledge (notebook, solved puzzles, flags, fragments, fudges, obsession) stays. The obsession check, the act transition and 02:47's phantom rules follow, in that order.

### 2.5 Endings

Six (`EndingId`), each set by exactly one mechanism (`Game.end`): four by a choice's `{ ending }` effect, one by a puzzle's `onSolve` (that puzzle opens only from a lights-out rule), and one by the engine's obsession check at reset. A reached ending sets `state.ending` and queues an ending card; the UI's ending screen then shows its epilogue (text references, three of them with conditions). The engine's lights-out `ending` branch and the `solve` effect exist but no content uses them; the report will say so.

### 2.6 Puzzles

Ten puzzles, each a pure `logic` (`init`, `apply`, `isSolved`, optional `isFailed`, `minutes`, `solution`) and a DOM `view`, registered in `PUZZLE_LOGIC` (the demo puzzle under `src/puzzles/demo/` is not, and the tool doesn't glob for logics). The engine never interprets the moves. It acts only on the `Result` the view or the frame reports: *solved / failed / left* and *how many minutes it took*. While a puzzle is open, the UI also stores the view's progress and the hint count in the state, and one puzzle records anomalies; no condition reads any of those. Three things sit around the result:
- the frame ends the puzzle at 03:33;
- a puzzle can be marked solved before its last button is pressed;
- one puzzle's outcome depends on what you carry (`PuzzleApi.has`).

Three puzzles can fail outright (`onFail`). §4.7 says how outcomes are enumerated.

### 2.7 Inputs from outside the engine

- **The gallery** (`src/save/gallery.ts`) keeps, across playthroughs, the endings reached, the puzzles solved in playthroughs that reached an ending, the anomalies and the achievements. `newGameState(content, margins, found)` seeds a new game with all of these except the endings:
  - the solved puzzles become margins, offered only once the gallery holds an ending;
  - the anomalies and achievements are copied in.
- **What seeding can change.**
  - Only **3** of the 40 anomalies are read by any condition, all through one conjunction. So seeding can change at most one notebook entry (written by a 02:47 rule) and one achievement, both at the first 02:47 of a new game.
  - A new game can find all three anomalies by itself, in Act I, so no scene, choice or ending should be reachable only through the gallery. A reader checked this: with everything seeded, 23 scenes × 3 acts × 6 loops showed no difference in choices or scene text. The tool re-checks it (§4.8).
  - Margins only add pencil notes in the notebook panel.
  - Seeding has one more engine-visible effect: `discover()` ignores an anomaly already held, so an achievement attached to a seeded anomaly can't be earned in that game unless the gallery has it too (F10).
- **The UI and the save code write the state outside `Game`:**
  - on entering any game, new or loaded, the gallery's anomalies and achievements are merged in, and the game's are written back to the gallery;
  - a puzzle's progress is saved for reloads, and a reload rebuilds an equivalent puzzle;
  - on load, migrations run and `fitToContent` repairs the scene, a removed puzzle, unknown ending cards and unregistered anomalies.

  Only the merge can change play, and only as above (after a load, at the next action and the next 02:47). The report covers it with the new-game+ start states of §4.8, not as an edge.
- **Where anomalies are found:** 18 by choices, 3 by the engine without a choice (two timed events and a lights-out rule), and 19 by UI code.
  - 15 of the 19 are console commands typed inside one puzzle's view, in Acts I and II.
  - 1 is a key sequence that works in a calm scene with nothing pending: 14 scenes qualify in Acts I and II, 1 in Act III.

    These 16 land in the game state.
  - The other 3 (a wall-clock time, a date and a UI panel) can only be found on the title screen, where no game exists, so they go straight to the gallery. From there, seeding carries them into later games.

  None of the 19 is read by a condition, so they never change what can happen. The report lists the 16 as found in the engine states where they can occur, and the 3 as *title screen only*, rather than calling them unreachable.
- **Achievements** (16) are never read by a condition. 7 can only be earned through the 19 anomalies found by UI code.
- **State on the `Game` object.** Two per-action fields live on the instance, outside `GameState`. The tool builds a fresh `Game` around a cloned state for every expansion, as Layer 1 does, so nothing leaks between branches.
- **Settings** never touch `GameState`: language, text size, text speed, motion, flicker, contrast, sound, the volumes, and whether the content note has been seen. Language picks which half of one puzzle is shown, but either half solves it, with the same results.

### 2.8 Randomness

**None in the game logic.** No `Math.random`, no `performance` and no wall-clock `Date` call sits in the engine, the content or any puzzle logic. The door log's logic does use `Date`, but only as UTC arithmetic on fixed day numbers. The spectra's noise (`src/puzzles/spectra.ts`) is seeded from fixed strings. `Math.random` appears only in `src/audio/`, which never touches state. The wall clock and timers appear only in UI, art, save and puzzle-view code: the title-screen eggs, timestamps on saves and in the gallery, and the grace period for skipping a card. None of it reaches `GameState`. So there is no seed to control: every branch in the graph is a player decision, and every decision is enumerated. The tool itself uses no RNG either (unlike Layer 1's seeded sampling).

### 2.9 The two languages

- **Storage:** `src/i18n/en/<area>.ts` and `src/i18n/zh-Hant-TW/<area>.ts`, 14 areas each, merged by spreading into one flat `Record<string, string>` per locale: 1,237 keys each. Each 繁中 area file is typed `Record<keyof typeof en, string>` against its English twin, so `tsc` refuses a missing or extra key per area. Nothing catches the same key defined in two areas (the spread keeps the last); none exist today.
- **Lookup:** `t(key, params, locale)`. `{name}` placeholders; English plurals `{n:minute:minutes}`; a param value `@some.key` is looked up in turn; a missing key renders `[[key]]` silently under Node, and a missing param leaves `{name}` in place. `t()` isn't plain substitution: it drops a value's full stop before a template's, and in 繁中 it spaces Han text from Latin letters and digits. So parity and render checks go through `t()` itself, never raw table values. There is no fallback between locales. `t()` defaults to a module-wide current locale, so the tool always passes the locale explicitly.
- **Already checked** (`scripts/lib/validator.ts`, `tests/i18n.test.ts`):
  - missing and empty keys, and placeholder drift;
  - keys used by content, or written literally in code, but absent;
  - anomaly keys in both languages;
  - 繁中 spacing, and a joke's numbers;
  - glyph coverage, which needs `npm run fonts` first;
  - every scripted route rendered in both languages, with no `[[key]]` and no unfilled placeholder.

  All pass today.
- **Not checked yet:** strings identical in both languages (41 today, plus 8 that differ only in punctuation or spacing, all apparently intentional: names and ids, clock times, units and formats, console output), 繁中 strings with no Chinese, English strings with Chinese, and keys no code can reach. The validator finds 896 keys used by content or written literally in code, which leaves 341 of the 1,237 to account for: the run-time families below, and anything truly unreachable. There is no allowlist for intentional identical strings.
- **Built at run time:** about 37 key families are put together by UI or puzzle-view code (`act.${act}.title`, `puzzle.${id}.intro`, `puzzle.chirp.key.${key}`, …). Some of them are also named by content, and the validator already checks those. A headless explorer of the engine never shows the rest, so the report puts them in a separate *view-only* section, checked for parity as a family, and never calls them unreachable.

## 3. How big the state space is (measured)

These are scratch measurements at f068eff, made in this session and not committed. The setup:
- night 1 from a new game, with the real engine and Layer 1's action model (§4.2), including its five fixed puzzle results (§4.7);
- a search minute by minute, where each minute is closed under its zero-minute moves (Back, scene changes, the lanyard, results that take no time) before the next is searched;
- a single thread, at about 23,000–34,000 states a second. Cloning the state is the largest single cost, about 40% of a step.

The search keeps every id (a near-full key). Each other row counts the classes of a coarser key over the same states:

| How states are told apart | 02:50 | 02:51 | 02:52 |
|---|---|---|---|
| Every id kept (near-full state) | 29,715 | 258,883 | 1,957,339 |
| **The exact key (§4.3)** | 5,202 | 33,681 | 192,591 |
| Layer 1's key | 9,043 | 46,474 | 199,889 |
| The exact key, with Layer 1's "spent" looks merged | 918 | 3,675 | 12,882 |
| The exact key, ignoring which once-per-night choices were used | 387 | 1,191 | 3,282 |
| *Distinct sets of used once-per-night choices* | 412 | 2,321 | 10,601 |

- **Searching with the exact key itself** gives the same counts, which is evidence the key merges nothing that plays differently (§4.3). It goes on to **1,000,230 states at 02:53**. Since 02:49 it has grown five- to six-and-a-half-fold every minute.
- **The over-approximation of §4.6.5** lifts the once-per-night limits that no condition asks about, and is searched with the exact key. It has, at each minute:

  | 02:52 | 02:53 | 02:54 | 02:55 | 02:56 | 02:57 | 02:58 | 02:59 |
  |---|---|---|---|---|---|---|---|
  | 3,282 | 7,686 | 16,329 | 46,275 | 87,306 | 144,336 | 351,270 | 646,809 |

  That is 1.3 million states in the first twelve minutes. It still grows 1.6–2.8-fold a minute, with 34 minutes of the night to go.

**What drives it:** at 02:52, ignoring which once-per-night choices have been used shrinks 192,591 states to 3,282, and 10,601 different sets of them are in play. 77 of the 89 once-per-night choices are looks, and a player can take them in nearly any subset the clock allows. That comes from the design, not from the key: two states that differ in which looks remain *do* play differently.

**Consequences for the plan:**
1. The whole game can't be enumerated, so content-complete (witness or proof) replaces state-complete (§0).
2. The key must still be exact, so that a witness never relies on a merge that changes play (§4.3).
3. Budgets are counted in states, and the search order decides what a budget buys, so the order is deterministic and aimed at content not yet seen (§4.5).

## 4. Search strategy

### 4.1 Principle

Every line of the report is one of:
- **W, witnessed:** a choice sequence (with puzzle moves where a puzzle is played) that a fresh game replays to the claimed state. The game is built with `newGameState` and the item's new-game+ seed, if any, and driven through the public API only (`choose`, `completePuzzle`, `correctFudge`, `takeCard`, and `discover` for the anomalies the UI records). The replay is the evidence, and the tool re-runs it before writing the report. *As built in G1:* every witness is replayed on its own, on the real content, and its item is checked against that game alone, not the search's instruments: the state it ends in, what the last action left on screen and on the lights-out cards, and a record of the scenes it entered, the events it fired, the rule the dark fell on and the entries 02:47 wrote.
- **P, proven:** a static argument over the closed condition and effect languages, or the exhaustion of a finite search whose model provably contains every real behaviour (§4.6). The argument is printed with the claim.
- **U, unknown:** neither. Listed explicitly, with the closest witness and why the proof failed. Any U is itself a finding.

### 4.2 Actions

One action is one player decision. Menus are folded in, as Layer 1 does (`scripts/qa/lib/play.ts`): *Go somewhere else… → room* is one action, and so is *Wait… → n minutes*. Opening a menu and backing out changes nothing and isn't an action. The alphabet:

| Action | When |
|---|---|
| `c:<choice id>` | a visible content choice |
| `meta:back` | Back in a non-hub scene |
| `go:<room>` | at a hub: 7 destinations |
| `wait:<1\|5\|10>` | at a hub. Waiting a minute at a time reaches every state the longer waits reach (checked on 27,060 longer waits from every route's nights, 9,106 of them interrupted). So 5 and 10 add nothing to what can be reached; they're kept only so the shortest paths count actions the way a player would. |
| `strike:<fudge id>` | a fudge stands and nothing is pending (`correctFudge`) |
| `pz:<outcome>` | a puzzle is open (§4.7) |

After every action, queued cards are drained (`takeCard`), as the UI does. A state with an ending is terminal.

### 4.3 The state key

**Key = SHA-256 (first 128 bits) of a canonical JSON of the behaviour state:** every `GameState` field the engine or any condition can read, with set-like arrays sorted, ids that nothing can read left out, and counters reduced to what conditions can tell apart (§4.4).

| Left out of the key | Why that's exact |
|---|---|
| `display`, `cards` (drained), `turns`, `hints`, `loops`, `margins`, `achievements`, `v`, the `loop`/`minute` stamps in `known` and `fudges` | No condition reads them, and nothing that decides the choices or any kept field does. The engine reads some of them only to update presentation and history. |
| `puzzleData` | Only the UI writes it (for reloads). The engine only deletes it when a puzzle closes and clears it at reset, and the tool never has a puzzle open across actions. |
| Notebook entries and anomalies that no condition names (43 and 37 ids) | `holds()` is the only reader whose result affects play, and the static pass lists every atom it can be asked about. The engine's other reads (not learning or recording something twice, the 02:47 pass) only decide notices and achievements. |
| `usedLoop` entries of repeatable choices that no `used` condition names | Only `once` and the `used` atom read `usedLoop`. |
| `usedEver` entries no `usedEver` condition names | Nothing else reads `usedEver`, and no choice is once per game. |

Everything else is kept exactly, including the used-look set, every event already fired tonight (an event yet to fire can still interrupt a wait) and **all 13 fragment ids**, even the 8 that no condition names. A threshold reads the fragment count, and gaining a fragment you already hold adds nothing, so *which* fragments you hold decides what a later gain does to the count. Keeping only the count would merge two states that play differently: one where the next fragment raises the count, and one where it doesn't. Layer 1's key goes further. It merges looks it considers spent, ignores events that only print text, keeps only the notebook entries and fragments read by conditions that decide play (with the fragment count beside them), and caps the loop at 6. Those merges are useful for sampling, but each, apart from the loop cap, can join two states that play differently, which a witness or a proof can't allow. (The loop cap only hides one achievement.) The fragment merge, for one, does exactly what the paragraph above rules out. The exact key isn't inflated by this. At 02:48 it tells 114 states apart where Layer 1's key tells 206 (Layer 1 keeps the used-marks of repeatable choices, which nothing reads), and by 02:52 the two are close (192,591 and 199,889). Counted over the same 1,957,339 concrete states at 02:52, the exact key's classes number exactly what a search keyed by it finds (192,591). So within that window the key merges nothing that plays differently.

**A strict mode** (`--strict-key`) keeps every id. **A self-check** runs whenever two strict states share an exact key: in a fixed number of cases per scene, it confirms they offer the same actions and that each action leads to the same key. A failure is a bug in the read analysis, and the run stops. *As built in G1:* it runs where states merge within a night, where two of a night's 03:33s reach one 02:47, and where 02:47s from different nights merge, which is where the loop's folding merges states. A move back to a night's own 02:47 is not checked, since only that state's slimmed form is kept.

128 bits make a collision across 10⁹ states about one in 10²¹. The run also checks every key match against a second, independent 64-bit hash, and reports any disagreement.

### 4.4 Counters and termination

The tool lists every numeric field with its bound and how the key treats it. It derives the thresholds from all thirteen condition sites, so a new `loopGte: 20` is picked up without anyone editing the tool. Thresholds read only by achievements are kept apart, since achievements decide nothing (see `loop` below).

| Counter | Bounded? | In the key as |
|---|---|---|
| `loop` | **No.** In Act I you can wait forever: 200 ten-minute waits reached loop 29 with no ending. | `min(loop, 4)`, `(loop − 1) mod 15` and `min(loop − actLoop, 3)`. These come from the largest `loopGte` that decides play (3), the obsession check at reset (which needs a night's loop ≥ 4), the `loopMod` periods (3 and 5) and the largest `loopsInActGte` (3). One achievement reads `loopGte 13`. Achievements decide nothing, so the tool finds that one with its own goal search, rather than keeping loops 5–12 apart in every state. |
| `actLoop`, `act` | `act` 1–3; `actLoop` grows with `loop` | `act` exact; `actLoop` only through `min(loop − actLoop, 3)` |
| `minute` | 0–46 | exact |
| `obsession` | ≤ 15. No chase is possible before Act II, a night adds at most 5, and the obsession ending fires at the 03:33 of night 4 or later once it reaches 10. | exact |
| `fudgesEver` | ≤ 4 | `> 0` (the only test) |
| fragment count | ≤ 13 | exact (all 13 ids are kept) |
| uncorrected fudges | ≤ 4 | exact (the fudge set is kept) |
| `turns`, `loops[]`, stamps | unbounded | not in the key (never read) |
| `hints` | ≤ 3 per puzzle | not in the key (never read) |

**The guard:** each counter in the key has a ceiling: the derived bound, or 2× the largest threshold where no bound is derived. A state past its ceiling becomes an `unbounded-counter` finding, with the path that got there, and isn't expanded. With `loop` reduced as above, once the loop has reached 4 and the act is three nights old, a night replayed with nothing new learned maps, within 15 nights, to a state already seen. So a search across nights closes instead of running forever. That is the cycle you asked to be flagged rather than followed. The report also names the unbounded counters that are excluded because nothing reads them.

### 4.5 The explorer (G1)

- **Shape.** The search runs night by night. Within a night it goes minute by minute, so states at an earlier minute are finished before later ones. Zero-minute moves (Back, the lanyard, scene changes) are allowed within a minute, and the key closes the zero-minute cycles they make. Nights are queued by their 02:47 state.
- **Order.** Each night is exhaustive up to a per-minute budget (counted in states). Past it, states are taken in a fixed order: first those that showed something no earlier state showed (a scene, a choice, a passage, an event, a notebook entry, a puzzle outcome), then by fewest actions from the start, then by key. Novelty is judged within each night, and nights are merged in a fixed order between waves. *As built in G1:* between nights, each 02:47 is scored when first met by the persistent facts it holds that no 02:47 met before it held, and each wave explores the unexplored nights with the highest score. So the order is a pure function of the content, the seeds and the budgets, and a run repeats exactly. The report gives the budget and which nights were exhaustive.
- **Seeds.** The search starts from a new game, plus the 02:47 of every night the six scripted routes (`src/content/routes.ts`) pass through, so the whole game is in reach of the budget from the start. The routes are replayed through the tool's own action and puzzle model, not through the validator's route player, which differs from the UI in three places (F6).
- **Goal searches.** For each content item not yet witnessed and not yet proven unreachable, a goal-directed search runs from the explored states closest to it. It is a best-first search towards the item's condition, ranked by how many of the condition's atoms are still unmet, with its own budget. A goal search that finds its item adds a witness; one that fails leaves the item **U**.
  - *As built in G1.* The distance also counts how far a counter is short of its threshold, how many moves the scene graph puts between you and a scene, and half the distance to whatever writes an unmet id; an atom only a later night can meet pulls towards 03:33. Besides §4.2's actions, a goal search may *wait the night out* as one move (recorded as the real actions it takes).
  - Before the best-first search, it tries edits of the witness paths that end nearest the item: leave one action out, play the last night again, or both, played loosely (a choice no longer on offer gives way to its shortcut, else is skipped). This finds the variants best-first search can't: a night that needs something *not* done (an atom that can't be undone), or the same night twice.
  - Goal searches run in rounds. Every path found is replayed, every item it shows is offered as a witness, and the end of every witness is a start for the next round. They use the strict key, since a start may lack ids the exact key dropped, which changes nothing that decides play.
- **Shortest paths** to each ending: the shortest witness found, by action count (§4.2's alphabet), ties broken by fewer nights, then by action ids. The report prints it with a lower bound and says whether optimality is proven. No ending can be reached within night 1, and night 1 alone can't be exhausted, so optimality can only come from a lower-bound argument (the structural pass, or a relaxed search over the nights involved), not from exhaustion (D4).
- **Output.** `spoilers/graph.json` holds two graphs and a summary: the **night graph** (each distinct 02:47 state explored, the nights between them, and which endings each can reach), and the **scene graph** (scenes as nodes, observed moves between them as edges, the input to the map). The full explored state graph (millions of states) is written only on request, as NDJSON, to a git-ignored path (D5).

### 4.6 Proofs

1. **Static analysis** of the closed languages: for every atom, who writes it and who reads it, and with what sign. A read under `not` is negative, and so is a read in an earlier rule of a first-match list: the 7 lights-out rules, and the one room whose entry scene depends on the time. Today 42 of the 132 atoms are read with both signs: 32 through `not`, and 10 more through the lights-out order. It's 44 if the room's entry rule also counts, as a negative read against its fallback, which the tool does. This gives the flag report (§5) and the key (§4.3).
2. **The dead-end lemma.** `choices()` adds travel and wait at every hub, Back in every other scene unless `noBack`, and Back in both menus. A puzzle can always be left: through `completePuzzle` in the engine, and in the UI by the frame property of §10. So a state with nothing to do needs a `noBack` scene with every choice hidden. Each of the 3 `noBack` scenes has a choice with no condition, no once and no cost that leads to its hub. **So no dead end can exist.** The tool re-proves this from the content on every run, so a content change that breaks it fails the check.
3. **The 03:33 lemma.** From any state, the clock can always be run on to 03:33. Every scene has a zero-minute way to its hub, every hub can wait, a wait always moves the clock at least a minute even when an event interrupts it, and every zero-minute cycle (the lanyard off and on, moving between scenes) sits beside one of those exits. So every within-night state reaches some next 02:47 or an ending. A choice within a night can still cause a softlock, since what it writes persists. But a within-night state is a softlock exactly when it reaches no ending and every next 02:47 it can reach is a softlock, so **deciding softlocks at 02:47 states is enough**.
4. **Structural unreachability.** An over-approximation of the whole game: atoms can only be gained, negative reads are allowed either way, and the clock is ignored. Iterated to a fixpoint, it proves unreachable anything whose condition can't hold even in this relaxation: typically, one that needs an atom no reachable effect writes. Contradictions in time windows or signs, and anything unreachable only because of the order of the night, are left to the relaxed searches or listed as **U**. It should run in well under a second. *As built in G2:* a fixpoint over about 940 facts and 1,080 rules, in a few milliseconds. Each fact also gets two costs, in actions and in nights (03:33s passed), each a lower bound on any real play: a rule costs the most of its premises plus its own step (one action for a choice, a walk or a puzzle result; a night for a new act or a phantom page). A witness as short as its bound is proven shortest in that measure, and a witness shorter than its bound would mean the relaxation is wrong, which the run checks for every witness and treats as the tool finding itself wrong.
5. **Relaxed searches.** The engine runs on a copy of the content with the once-per-night limit removed from the 86 of the 89 once-per-night choices whose use no condition asks about. Every real behaviour is also a behaviour of the copy. The proof sketch: the same atoms, the same effects, a superset of visible choices, and puzzle results from §4.7's three-result reduction, which covers everything the views can report. (Layer 1's five fixed results, used for §3's measurements, are not such a superset.) So a state the copy can't reach from a given 02:47 is unreachable in the real game from there. That proves time-window facts ("from this 02:47, X can't be reached before 03:33"). A whole night of it is too big (§3), so it runs only for specific U items and specific nights. *As built in G2:* not needed so far. The seven items G1 left unwitnessed all turned out to be reachable, each by a line found by hand and checked independently; they're now seeded from `spoilers/hints.json` like the scripted routes (§4.5), so no item is U at the default budgets.
6. **Softlocks between nights.** For every 02:47 state the explorer met, the tool searches for a way to an ending: in the night graph first, then by goal search. To cover 02:47 states it never met, it then tries to prove *progress policies* hold everywhere. An example is "in Act I, the act-opening conditions are all positive and persistent, and each can be re-attempted every night". The proof checks the signs of the atoms each policy relies on. If a policy can't be proven, the softlock result is stated for the states checked, with the count. *As built in G2:* the night graph first. Then each ending's shortest witness is played on from the state, from each of its 02:47s, strictly and then leniently (skipping what isn't on offer, and taking the content's own `shortcut` choice in place of a puzzle already solved). A play that reaches a 02:47 nobody has checked checks that one the same way (memoised, with a cap). Last comes a goal search for each ending. Progress policies aren't built: the result is stated for the 02:47 states met.

### 4.7 Puzzles

The engine never sees a puzzle's moves, only the result a view reports: solved, failed or left, and the minutes spent. Three layers decide which results are possible: the pure logic; the order in which each view calls the frame; and the frame itself (`src/puzzles/frame.ts`). The tool imports the logic and runs it. It can't import the views or the frame, which need a browser, so it relies on two of their properties, stated below and in §10. For G0, a breadth-first search ran over each puzzle's real `apply` (the console's free text reduced to its classes of command: each hidden command, the listing variants, `info 13`, `exit`, `clear`, anything else). It ran for every start minute 0–45, each act (only the console's logic reads it) and both values of the one item that matters. It took about a minute in all, with no randomness anywhere. It established the following.

- **The frame's rules.**
  - Leave reports *solved* if the view has already marked the puzzle solved, and *left* otherwise. It never reports *failed*: only a view's own finish button does, in the three puzzles that can fail.
  - The 03:33 cut-off runs before a view can act on the move, so a move that solves, or fails, and reaches 03:33 is reported *left*.
  - Leaving before the first interaction costs nothing. In the six puzzles with reading minutes (1 or 2), the first interaction charges them, even one that changes nothing.
  - One puzzle can be played on after it is solved, and is then reported solved at 03:33.
- **At most three results per opening.** For the nine puzzles a choice opens, three facts hold:
  - each opens from a hub and leaves you there, where you can wait;
  - no `onSolve` or `onFail` effect touches the clock;
  - every timed event only sets flags, loop flags or anomalies.

  So a result of kind *k* after *m* minutes leaves the game in the same state (by key) as the quickest result of kind *k* followed by waiting out the difference at the hub. Each opening needs only three results:
  - **left after 0 minutes**;
  - **solved in the fewest minutes possible**, if that fits before 03:33;
  - **failed in the fewest minutes possible**, if the puzzle can fail and that fits.

  It also needs two things from the views and the frame: a view reports *solved* or *failed* only when the logic is solved or failed, and leaving before the first move is always possible. The G0 search checked this closure for all ten puzzles at every start minute. (The tenth, opened at 03:33, reports 0 minutes whatever happens, so the reduction holds for it trivially.) It cuts up to about 90 results per opening down to at most three. The tool re-checks the three facts on every run. If one stops holding, it falls back to exact result sets per minute, cached by puzzle, start minute, act and item.
- **What a result depends on.**
  - The start minute: the minute the opener was chosen plus its cost. An opener that costs a minute, taken at 03:32, never opens. The one opener that costs nothing does open at 03:32, and that puzzle can still be failed there in 0 minutes. Every puzzle has a latest start set by the clock, and one adds a tighter one of its own (opened after minute 32, it can't be solved, though the clock alone would allow up to 36).
  - The act, which the logic's `init` receives.
  - Whether you carry the one item a puzzle asks about (`PuzzleApi.has`). Without it that puzzle can't be solved; with it, it can't fail.

  Fewest minutes and latest start are computed from each logic on every run, never written into the tool. `src/engine/simulate.ts` (the validator's route player) assumes the item is carried. The tool doesn't.
- **The puzzle opened by a lights-out rule** opens at 03:33. Solving it ends the game; leaving it ends the night, and its minutes don't count.
- **Outside the result.** The console view records 15 anomalies for hidden commands, in two of the three acts, through `discover()` rather than `completePuzzle`. No condition reads them, so the report lists them as found from any console opening in those acts, and they add no edges.
- **Quickest results**, from the G0 search: the quickest solves take 0 to 12 minutes, depending on the puzzle. The quickest failures take 0 minutes (in a puzzle that otherwise fails only at multiples of 3), 6, and 12 (only without the item).
- **Witnesses** through a puzzle record the moves: the logic's `solution()`, or the shortest failing sequence the search finds. The replay plays the moves through the logic, checks that it ends solved or failed as claimed, and then calls `completePuzzle` with that result.
- **Layer 1** offers up to five results instead: the logic's solution (which can itself end in a failure), leave at once, leave after the par time, fail after 2 minutes (only where the puzzle can fail), and leave at 03:33; at 03:33 only the first two. No puzzle can fail after exactly 2 minutes. For one, that's harmless: it can fail in 0 minutes, and waiting 2 reaches the same state. The other two can't reach that state at all (their quickest failures take 6 and 12 minutes), and one of them can't fail at all while you carry the item. So Layer 1's search can reach states the game can't, and the report will say so.

### 4.8 Start states

- **Primary:** a new game with an empty gallery (`margins = []`, `found = {}`). All headline results are for this.
- **New game+:** the 7 other subsets of the 3 anomalies that conditions read, seeded through `newGameState`. Each is searched only for content a new game can't reach; §2.7 expects none, and the report says whether that holds. Margins are left empty because they change no condition.
- **The merge on load** can add those anomalies in the middle of a game too, which no start state models. That's harmless only because the three feed one conjunction, which writes one notebook entry no condition reads and grants one achievement. The tool checks that this still holds, and the report says so.

### 4.9 Determinism

- No RNG.
- Iteration follows content order, and keys are sorted.
- Budgets are in states, not seconds.
- No timestamps, hostnames or timings appear in `REPORT.md` or `graph.json`. A separate `run.log` holds timings.
- JSON is written with sorted keys.
- `t()` is always called with an explicit locale.
- One test runs the CI-sized search twice and compares hashes of the output.

### 4.10 Budget

The CI run (G4) is meant to take under 60 seconds; the full run (G1–G2) is a script you start by hand, minutes to an hour on four cores. Night searches are independent, so the full run uses worker threads, one night per worker, and merges results in a fixed order. The defaults are set in G1 from measurements, and every budget and its effect are in the report.

*Measured in G1* (four cores, 8 nights per wave; items witnessed of 688, by the waves alone and after the goal searches; every witness replayed and checked):

| Budget per minute × nights | Waves | Witnessed (waves) | Goal searches (budget × rounds) | Witnessed in all | Time |
|---|---|---|---|---|---|
| 30 × 6 | 1 | 605 | 2,000 × 2 | 678 | 18 s |
| 60 × 12 | 2 | 626 | 3,000 × 2 | 680 | 21 s |
| 200 × 64 | 8 | 643 | none (`--rounds 0`) | 643 | 52 s |
| **200 × 96 (default)** | 12 | 643 | 20,000 × 4 | 681 | 2 min 40 s |

Past a few dozen nights the waves add little; the goal searches, which chain on everything found so far, do the rest. The defaults spend the extra nights on a fuller night graph, which G2's softlock check works over.

## 5. What the report says (G2: `spoilers/REPORT.md`)

Each finding carries its class (**W**, **P** or **U**) and, where it is about something reachable, a reproducing choice sequence.

| Section | Definition |
|---|---|
| **Endings** | For each: reachable or not; the shortest witness (actions, nights, in-game minutes), with its lower bound; **states leading to it**, counted two ways: states one action away, and states from which it can still be reached, both within the explored graph, whose size is printed beside them (D3). |
| **Unreachable** | Scenes, passages (every text key content can show, choice labels included), choices, events, notebook entries, lights-out rules, phantoms, puzzle outcomes and endings that are proven unreachable, with the proof; and the U list. View-only key families (§2.9) are listed apart. |
| **Dead ends** | States, not ended, with no action. Expected: none, by the lemma (§4.6.2), and checked on every state visited. |
| **Softlocks** | States, not ended, from which no ending can be reached. They are decided at 02:47 states (§4.6.3): a state within a night is one only if every 02:47 it can reach is one. Checked for every 02:47 state met, and proven everywhere if the progress policies hold. |
| **Flags** | For every atom kind (flag, loop flag, item, notebook entry, fragment, anomaly, puzzle, used choice): set but never read, read but never set, and, from the search, **constant reads** (a condition that was true, or false, every time a visited state evaluated it). |
| **Choices with no later effect** | A choice changes a later outcome if something it writes (time aside) is ever *decisive* afterwards, i.e. flipping that atom would flip the condition in a visited state where it was read. Reported in three groups: never decisive anywhere that changes something later (**no later effect**); decisive only for text (**changes only later text**); and decisive for what can be done or which ending is reachable. *As built in G2:* a condition weighs by what its owner does, so one that only decides an achievement or a notebook aside, or a notebook entry no condition reads, changes nothing later, and the report names where such a write was decisive. A choice's own used-mark counts only where a `used` atom reads it, not for hiding the choice itself. Time is put aside by definition, so a choice that only spends minutes is reported as having no later effect, even where those minutes matter; the report notes this beside each one. The pure looks (no effects and no scene change, 35 today) are listed separately, as by design. |
| **Language parity** | Per key: missing, empty, identical, identical but for punctuation, placeholder or plural mismatch, `@key` targets missing, 繁中 with no Chinese, English with Chinese. Per state: every paragraph and choice label shown in a visited state, rendered in both languages, with no `[[key]]`, no unfilled `{…}` and nothing empty. Intentional identical strings go in an allowlist (`spoilers/parity-allowlist.json`, grouped by reason) rather than being reported every run. |

Also, as information: anomalies and achievements by whether and where they can be found; the counters table (§4.4); the budgets; what each night graph node can still reach.

*As built in G2.* **Constant reads and decisiveness** come from an audit. Every condition content gives the engine is wrapped, so that each time the engine evaluates one in a state the run visits (the waves' nights, every witness to its end, and a new game's first 02:47, rebuilt and checked against `newGameState`), the audit counts its value and, leaf by leaf, whether flipping that leaf alone would flip it. The wrapping changes no result, and a test plays a witness with the audit on and off and compares every state. **States leading to an ending** count the explored nights' states, keyed by the first 16 hex digits of their keys, and the states along each ending's shortest witness. What each can still reach comes from one backward search over every night's explored moves, the night graph and the witnesses' steps, merged by key, so a path can go on from a state one night only met into another night that expanded it. **Per-state parity** renders every distinct paragraph shown (a key with the parameters it was shown with) in both languages, which also checks `@key` targets, since a missing target renders as `[[key]]`. Of the keys no paragraph, choice label, room name, notebook entry, act, ending or achievement witnessed uses, those content names are listed with the item that would show them and why it wasn't shown (outside any game, or not witnessed); the rest are listed by family as view-only. **Every finding about the game has its reproduction**: a constant read, where its condition is evaluated whatever its value (the owner's witness, the scene that lists a choice, the minute an event is checked, 03:33 for the lights-out rules); a flag set but never read, its first witnessed setter; a stuck wait or a state past a counter's ceiling, the path the search took to it. A dead end or a stuck wait met while the lemma that rules it out holds is the tool finding itself wrong, and fails the run. **Hints** (`spoilers/hints.json`) are lines of action labels, seeded like the scripted routes, played with the audit on, and checked every run: each must replay and show what it's for, and one that breaks is reported, never dropped. A hint can also be for a condition's other value (`reads`, each naming the audit site, its owner, the condition and the value): the triage of the first full report found that most constant reads were the search not going deep enough (the other value needs a choice late in a night, or a late-game failure met twice), so each line that showed the other value, checked by two independent scripts, became a hint, and every run checks that the line itself still reads that condition with that value. Every way the tool can find itself wrong (§8 of the report) is gathered in one list, which sets the exit code (1); bad options or a bad hints file exit 2 before anything is written. **Fragments** are read by name and also as a count (`fragmentsGte`), so one never read by name is listed as read only as a count, not as never read.

## 6. The map (G3: `spoilers/map.svg`)

- **Nodes** are the 23 scenes, clustered by room, plus the 6 endings as highlighted terminal nodes.
- **Edges** are the moves the search observed between scenes: choice `to`, scene effects, Back, walks between hubs (folded per room pair), and the action that reaches each ending.
- **Edge colour** shows the acts the move occurs in.
- **Markers:** unreachable scenes dashed and grey; dead ends and softlocks with distinct shapes, and the legend says "none found" when there are none.
- The source `spoilers/map.dot` is committed beside it.
- **Rendering:** Graphviz compiled to WebAssembly (`@viz-js/viz`, pinned, MIT, a dev dependency), so the SVG is byte-identical on every machine. The alternative is the system `dot`, which isn't installed here and differs between versions (D6).

## 7. The regression test (G4)

- **Where:** a Vitest test (`tests/playtester.test.ts`), so it runs in the required `unit` job. No new status check is needed (branch protection lists the seven by name).
- **It fails if:**
  - an ending can no longer be reached. Its stored witness is replayed first; if that breaks, a goal search with a fixed budget looks for another way; if none is found, the test fails;
  - a dead end or softlock appears (the lemmas of §4.6, plus the CI-sized search). Known, accepted findings are listed by stable signature in `spoilers/baseline.json`: scene and action, not a state hash, which many content edits change (any edit that adds, removes or newly reads an id);
  - an item in **`spoilers/must-reach.json`** can't be reached. This is the allowlist you asked for. It starts with the six endings, and you can add passage keys, scenes, choices, anomalies or achievements, each with an optional new-game+ seed. The exceptions are the 3 title-screen anomalies and their achievements, which no game can witness. Each entry gets a stored witness so the check stays fast.
- **Determinism:** the run is repeated and compared (§4.9). The full run's worker threads merge in a fixed order, and a separate test runs two workers in both orders and compares.
- **Budget:** under 60 seconds on a CI runner for both runs together, with an explicit Vitest timeout (the default is 5 s, as `tests/qa-explorer.test.ts` already handles). The `unit` job already runs Layer 1's CI exploration, so the two together are measured in G4.

## 8. Deliverables and layout

| Gate | Delivers |
|---|---|
| G0 | this plan; `docs/PROGRESS.md`; the tracking issue #224 |
| G1 | `scripts/playtester/` (CLI `node scripts/playtester/run.ts`; `lib/`: key, actions, search, night, goal, chase, idle, puzzles, lemmas, static analysis, items, replay, output, worker pool); unit tests in `tests/playtester-*.test.ts`; `spoilers/README.md` (what's here, spoiler warning), `spoilers/graph.json` |
| G2 | `spoilers/REPORT.md`, `spoilers/hints.json`; `lib/`: relax, audit, findings, parity, report; `tests/playtester-report.test.ts`; one issue per bug found |
| G3 | `spoilers/map.dot`, `spoilers/map.svg` |
| G4 | `tests/playtester.test.ts`, `spoilers/must-reach.json`, `spoilers/baseline.json`; `docs/qa/README.md` gains a section |

Bugs go in as separate issues (`type:bug` plus an `area:` label, on the milestone you choose; D7), each with the choice sequence, the state summary and the evidence class.

## 9. Decisions for you

| # | Decision | My recommendation |
|---|---|---|
| D1 | **Accept "complete" as content-complete** (every item witnessed or proven unreachable, U listed), with all-state properties proven by lemmas, since the full state graph can't be enumerated (§3). | Yes. The alternatives are a sampled search (what Layer 1 already does) or a coarser model that is no longer the real engine. |
| D2 | **Target:** v1.1.0 (f068eff, which is `main` today), or the v1.0.0 tag (2b71b0a)? | v1.1.0, then `main` as it moves. |
| D3 | **"States leading to each ending":** states one action away, states from which it's reachable, or both? Either is counted within the explored graph, and printed with that graph's size. | Both. |
| D4 | **Shortest path:** fewest actions (shortest found, with a lower bound), or fewest nights (perhaps provable), or least in-game time? | Fewest actions, ties by nights. |
| D5 | **Graph JSON:** commit the night and scene graphs; write the full explored state graph only on request, git-ignored. | Yes. The full graph is hundreds of MB. |
| D6 | **Graphviz:** `@viz-js/viz` (a pinned dev dependency, byte-identical output) or the system `dot`? | `@viz-js/viz`. |
| D7 | **Issues for bugs found:** which milestone? Every milestone was closed, so I opened **Automated playtester** for the tracking issue (#224). Should bugs go there too, or into a release milestone of their own? | There for now; move them when you plan the release that fixes them. |
| D8 | **PRs:** one per gate (G0 now, then G1 … G4), each merged after your review? | One per gate. |
| D9 | **Identical strings:** pre-approve today's 41 (plus 8 near-identical) in an allowlist by class, or report them all in G2 first and allowlist after you've looked? | Report first, then allowlist what you approve. |
| D10 | **The candidates in §11:** file them now (each issue needs a milestone, hence D7), or at G2 with the tool's reproductions? F8 is a question for you rather than a bug. | File F2–F7 and F10 as soon as D7 is settled, since they don't depend on the tool. File F1 and F9 with a browser reproduction. |

## 10. Risks

- **Budget-dependence.** A U item may only need a bigger budget. The goal searches, the relaxed proofs and a printed budget keep that visible rather than silent.
- **The read analysis is the key's foundation.** If it misses a reader, two states that play differently would share a key. The strict-mode self-check (§4.3) and the replay of every witness guard it.
- **The puzzle frame is DOM code.** The tool imports every puzzle's logic but can't import the frame or the views, which need a browser (Vitest runs in Node here). The three-result reduction (§4.7) needs only two things from them: a view reports *solved* or *failed* only in a logic state that is solved or failed, and leaving before the first move is always possible. The existing Playwright specs exercise both. If a view ever breaks either one, the report could miss results.
- **Time.** If the full run proves too slow, G1 will say so with numbers and come back to you before cutting anything.

## 11. Found while reading (candidates, not yet filed)

Reading the code for this plan turned up the following. None is filed yet: G2 is where findings get a reproduction and an issue each (D10). Story is left out here; the issues will carry the ids.

| # | What | Where | Evidence so far |
|---|---|---|---|
| F1 | **A failed puzzle can be undone by leaving.** After a failure, the frame's Leave reports *left*, so `onFail` never runs and the puzzle can be reopened fresh the same night. This holds in all three puzzles that can fail, and contradicts the comments that a failure lasts the night ("for the rest of the night", "spoiled for the night", and `PuzzleApi`'s "failed outright for this loop"). It adds no engine state (*left* is always possible anyway), so the bug lives in the UI, not the engine. | `src/puzzles/frame.ts` (Leave → `finish(solvedNow)`); the three views' finish buttons | Code read, and a search over the puzzle logic: one puzzle's left results go from 0–5 to 0–6 minutes. Needs a browser reproduction. |
| F2 | **Layer 1's state key merges states that play differently.** It keeps only the count of the fragments it sees as unread, so two nights with the same count but different fragments share a key and then diverge. | `scripts/qa/lib/play.ts` `stateKey` | A real-play counterexample from a new game, replayed. |
| F3 | **Layer 1's puzzle results include impossible ones.** It offers "fail after 2 minutes", which no puzzle can do. For two of the three it gives states the game can't reach, and one of those can't fail at all with the item in hand. | `scripts/qa/lib/play.ts` `puzzleResult` | A search over the puzzle logic. |
| F4 | **Layer 1 misses two condition sites.** Achievements and notebook asides aren't read, so the loop cap is 5 where one condition reads 13. | `scripts/qa/lib/model.ts` | Code read. Harmless for what Layer 1 checks today. |
| F5 | **Layer 1 hashes keys to 53 bits with no full-key check.** A collision merges two states silently. By the birthday bound, that's about 1 in 600 at the 5.5 million states the v1.0.1 passes reached, 1 in 280 at the nightly cap of 8 million, and 1 in 8 at 50 million. | `scripts/qa/lib/play.ts` (`hash`), used in `scripts/qa/lib/explorer.ts` | Code read; the birthday bound. |
| F6 | **The validator's route player differs from the UI in three places.** One puzzle is always solved as if the item were carried. A scripted "fail" step sends a leave, so no route can fail a puzzle. A solve that runs past 03:33 still counts as solved, where the UI reports *left*. No current route depends on any of them. | `src/engine/simulate.ts` | Code read. |
| F7 | **Some docs and comments are out of date.** The CI run is said to take about 30 s (58 s measured here). The unit test is said to use 40 states a minute and 300 fuzz runs (it uses 15 and 150). Three content comments give a hidden thing's count as six, where the code and both languages say three. | `docs/qa/README.md`, `docs/qa/PLAYTEST-REPORT.md`, `src/content/squid.ts`, `src/content/night.ts` | Code read, and a timed run. |
| F8 | **In the six puzzles with reading minutes, the first interaction (even one that changes nothing) charges them, but leaving untouched costs nothing.** This may be intended. | the puzzle views and `frame.ts` | Code read. **Intended** (the owner, 2026-12-09): not filed. |
| F9 | **Number keys reach only the first ten choices.** One hub can show 13, which puts *Go somewhere else…* and *Wait…* 12th and 13th, with no number key (Tab and the arrow keys still reach them). | `src/ui/app.ts` (the key handler) | Seen in a sampled walk of the engine. Needs a browser check. |
| F10 | **Latent: an achievement can be lost.** `discover()` returns early for an anomaly already in the state. If a later build attaches an achievement to an existing anomaly, a gallery that already holds the anomaly never grants it. Nothing is affected today. | `src/engine/engine.ts` (`discover`) | Code read. |

Also as information, not bugs: one loop flag is set and never read; the engine's lights-out `ending` branch and its `solve` effect are never used by content. The G2 report lists all such items systematically.
