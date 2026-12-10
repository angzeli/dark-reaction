# Playtest report: Dark Reaction《暗反應》

> **Spoilers.** This report names every ending, scene, passage and secret. It is written by `node scripts/playtester/run.ts` (docs/PLAYTEST_PLAN.md §5, gate G2) and is regenerated, not edited: the same commit and options give the same file, with any number of threads.

|  |  |
|---|---|
| Content | `6a2812699c0ba8d5` (SHA-256 of the content, first 16 digits) |
| Options | budget 200, nights 96, perWave 8, goalBudget 20000, candidates 4, rounds 4, selfCheck 2, strictKey false, seeds true |
| Hints | 12, from spoilers/hints.json |

## Summary

| Question | Answer |
|---|---|
| Every item reachable? | 688 of 688 items witnessed on the real engine (W); 0 proven unreachable (P); 0 unknown (U). 6 more are outside any game (the title screen). |
| Endings | 6 of 6 reached, each with its shortest witness found and a lower bound (§1). |
| Unreachable scenes, passages, endings | none: every one is witnessed (§2) |
| Dead ends | none can exist (the lemma holds); 0 met among 849,698 states (§3) |
| Softlocks | none among the 1,538 02:47 states met: each reaches an ending; no stuck wait (§4) |
| Unbounded counters | no state past a ceiling (§8) |
| Flags set but never read | 1 (flags, loop flags, items, fragments), and 8 read only as part of a count (§5) |
| Flags read but never set | none (§5) |
| Constant reads | 1 of 220 conditions evaluated (§5) |
| Choices with no later effect | 33 of 151, plus 0 that change only later text and 35 pure looks (§6) |
| Language parity | 0 missing, 0 empty, 0 placeholder mismatches, 41 identical, 8 identical but for punctuation; 586 paragraphs shown, 0 rendering wrongly (§7) |
| Hints | all 12 replay and do what they are for (§2) |
| The tool checking itself | found itself wrong nowhere; every one of 698 witnesses replayed on the plain engine; no witness under its lower bound; 3,035 key self-checks, none failed; no hash disagreement; no engine error (§8) |

## 1. Endings

For each ending: the shortest witness found (fewest actions, ties by fewest nights, D4), its in-game minutes from 02:47 of night 1, and lower bounds from the structural relaxation (§4.6.4): no play can reach it in fewer actions or nights. A bound equal to the witness proves the witness shortest in that measure. *Nights* counts the 03:33s a play passes (each sends it back to 02:47), so a play that ends before its first 03:33 takes 0 nights.

States leading to it are counted two ways, within the explored graph (D3): **one action away** (some action from the state ends the game this way), and **can still reach** (some path in the explored graph leads there). The explored graph is the 849,698 distinct states the waves expanded in 96 nights or that the endings' witnesses pass through, the waves' 12,631,439 moves, and the night graph of 1,538 02:47 states and 1,854 night edges, which also carries the nights of the routes, hints and goal searches. States are merged by key, so a state met twice counts once, and a path can go on from a state one night only met into another night that expanded it, or along a witness. The last column counts the night graph's 02:47 states the same way. The game has far more states than these; the counts say how many the run saw, not how many there are.

| Ending | Shortest witness | Lower bound | Proven | States one action away | States that can still reach it | 02:47 states that can reach it |
|---|---|---|---|---|---|---|
| `perfect`: Perfect Spectrum | 33 actions, 1 night, 91 minutes | 10 actions, 1 night | shortest in nights | 1 | 47 | 2 |
| `honest`: Honest Noise | 35 actions, 1 night, 91 minutes | 9 actions, 1 night | shortest in nights | 1 | 52 | 3 |
| `clocking`: Clocking Off | 23 actions, 1 night, 81 minutes | 7 actions, 1 night | shortest in nights | 72 | 17,431 | 32 |
| `infinite`: Infinite Loop | 53 actions, 4 nights, 184 minutes | 8 actions, 4 nights | shortest in nights | 21 | 2,076 | 7 |
| `dark`: Dark Reaction | 86 actions, 4 nights, 230 minutes | 12 actions, 2 nights |  | 1 | 108 | 5 |
| `fire`: Fire Alarm | 23 actions, 1 night, 51 minutes | 8 actions, 1 night | shortest in nights | 20 | 2,841 | 16 |

**perfect** (found by scripted route)

<details><summary>Reproduce: 33 actions from a new game; the game ends: perfect</summary>

```text
go:synth c:synth.plate pz:solved:2 c:synth.rotavap c:synth.yield.honest go:glovebox
c:glovebox.antechamber pz:solved:9 go:nmr c:nmr.console pz:solved:2 c:nmr.load wait:10 wait:10
wait:1 wait:1 wait:1 go:synth c:synth.combine c:synth.rotavap go:glovebox c:glovebox.purge go:office
wait:10 go:pi c:pi.sticky go:nmr c:nmr.run c:nmr.printout go:office c:office.monitor
c:office.submit.printout c:office.upload.printout
```

</details>

**honest** (found by scripted route)

<details><summary>Reproduce: 35 actions from a new game; the game ends: honest</summary>

```text
go:synth c:synth.plate pz:solved:2 c:synth.rotavap c:synth.yield.honest go:glovebox
c:glovebox.antechamber pz:solved:9 go:nmr c:nmr.console pz:solved:2 c:nmr.load wait:10 wait:10
wait:1 wait:1 wait:1 go:synth c:synth.combine c:synth.rotavap go:glovebox c:glovebox.purge go:office
wait:10 go:pi c:pi.sticky go:nmr c:nmr.run go:office c:office.process c:office.process.honest
meta:back c:office.monitor c:office.submit.own c:office.upload.own
```

</details>

**clocking** (found by wave, from a hint’s night)

<details><summary>Reproduce: 23 actions from a new game; the game ends: clocking</summary>

```text
go:synth c:synth.plate pz:solved:2 c:synth.rotavap c:synth.yield.honest go:glovebox
c:glovebox.antechamber pz:solved:9 go:nmr c:nmr.console pz:solved:2 wait:10 wait:10 wait:1 wait:1
wait:1 wait:5 wait:10 go:stairs wait:10 wait:10 c:stairs.exitb.open c:stairs.leave
```

</details>

**infinite** (found by wave, from a route’s night)

<details><summary>Reproduce: 53 actions from a new game; the game ends: infinite</summary>

```text
go:synth c:synth.plate pz:solved:2 c:synth.rotavap c:synth.yield.honest go:glovebox
c:glovebox.antechamber pz:solved:9 go:nmr c:nmr.console pz:solved:2 c:nmr.load wait:10 wait:10
wait:1 wait:1 wait:1 go:synth c:synth.combine c:synth.rotavap go:glovebox c:glovebox.purge go:office
wait:10 go:pi c:pi.sticky go:nmr c:nmr.run c:nmr.printout c:nmr.rerun go:synth c:synth.combine
c:synth.rotavap go:glovebox c:glovebox.purge go:nmr c:nmr.run c:nmr.rerun wait:1 wait:1
c:nmr.printout go:office c:office.process c:office.reprocess c:office.stare go:nmr wait:5 wait:10
wait:10 wait:10 go:roof go:office c:office.print
```

</details>

**dark** (found by scripted route)

<details><summary>Reproduce: 86 actions from a new game; the game ends: dark</summary>

```text
c:office.desk7 c:office.mug c:office.drawer meta:back go:synth c:synth.plate pz:solved:2
c:synth.rotavap c:synth.yield.honest go:glovebox c:glovebox.sop c:glovebox.antechamber pz:solved:9
go:nmr c:nmr.console pz:solved:2 c:nmr.load wait:10 wait:5 wait:1 wait:1 wait:1 go:synth
c:synth.combine c:synth.rotavap go:glovebox c:glovebox.purge go:office wait:10 go:pi c:pi.sticky
c:pi.email c:pi.box c:pi.box.close c:pi.notebook pz:solved:2 go:nmr c:nmr.run.last go:cold
c:cold.rack1 pz:solved:1 go:office c:office.microsd go:stairs c:stairs.terminal pz:solved:2 go:roof
c:roof.deckchair wait:10 wait:10 wait:5 wait:1 wait:1 wait:1 go:synth c:synth.port4 go:nmr
c:nmr.postit c:nmr.ups pz:solved:1 go:office wait:10 wait:10 wait:10 c:office.print c:office.compare
pz:solved:2 wait:1 wait:1 wait:1 wait:1 go:glovebox c:glovebox.mini.open go:synth c:synth.foil
c:synth.kraken.fill pz:solved:12 go:nmr c:nmr.ups.again c:nmr.holder13 wait:10 wait:5 wait:1 wait:1
wait:1 pz:solved:0
```

</details>

**fire** (found by scripted route)

<details><summary>Reproduce: 23 actions from a new game; the game ends: fire</summary>

```text
go:synth c:synth.plate pz:solved:2 c:synth.rotavap c:synth.yield.honest go:glovebox
c:glovebox.antechamber pz:solved:9 go:nmr c:nmr.console pz:solved:2 c:nmr.load wait:10 wait:10
wait:1 wait:1 wait:1 go:stairs c:stairs.callpoint c:stairs.terminal pz:solved:2 c:stairs.glass
c:stairs.alarm.break
```

</details>

## 2. Unreachable

Each item is witnessed (W: a play from a new game shows it, replayed on the plain engine), proven unreachable (P), or unknown (U). The items are every scene, choice, passage (each text key content can show), event, notebook entry and aside, lights-out rule, phantom page, puzzle outcome, act, anomaly, achievement and ending: 688 in all (scripts/playtester/lib/items.ts).

**Proven unreachable (P)** (the structural relaxation, 1079 rules over 937 facts: an over-approximation of the whole game in which nothing is lost, every negation holds and time is free; anything it can't reach, no play reaches): none.

**Unknown (U)**: none.

**Outside any game** (no game exists on the title screen, so no play can show them; the UI tests cover them):

| Item | Why |
|---|---|
| `achievement:bed` | earned only by a title-screen anomaly |
| `achievement:mole` | earned only by a title-screen anomaly |
| `achievement:uncredited` | earned only by a title-screen anomaly |
| `anomaly:bed` | found on the title screen (clock), where no game exists |
| `anomaly:credits` | found on the title screen (panel), where no game exists |
| `anomaly:mole` | found on the title screen (date), where no game exists |

**How each witness was found** (the shortest one kept):

| Found by | Items |
|---|---|
| wave | 353 |
| scripted route | 112 |
| wave, from a route’s night | 92 |
| hint | 87 |
| wave, from a hint’s night | 21 |
| goal search | 20 |
| a new game | 3 |

**Hints** (spoilers/hints.json): lines built by hand, for items the search alone never reached or for a value of a condition it never saw (G2), seeded like the scripted routes, played with the audit on, and checked every run. Each must still replay and do what it is for: show its items, and read each condition in its `reads` (a site, an owner, the condition, and a value) with that value along the line itself, which is what makes that condition read both ways in this run. A hint that breaks after a content change is reported here, never silently dropped.

| Hint | For | Replays | Does |
|---|---|---|---|
| 0 | `lightsout:lo.dark.pages`, `nb:ph.pages`, `text:ph.pages.body` | yes | all |
| 1 | `text:ending.honest.struck` | yes | all |
| 2 | `text:ending.perfect.her` | yes | all |
| 3 | `text:nmr.code.ruined` | yes | all |
| 4 | `text:nmr.load.code` | yes | all |
| 5 | `choice:office.baseline.fudge` (choice.if) `{"not":{"know":"fudge.baseline"}}` read false, `scene:office.declare.own` (scene.text) `{"uncorrectedGte":1}` read true, `choice:office.upload.own` (choice.if) `{"all":[{"actGte":2},{"not":{"uncorrectedGte":1}}]}` read false | yes | all |
| 6 | `choice:office.integral.fudge` (choice.if) `{"not":{"know":"fudge.integral"}}` read false | yes | all |
| 7 | `scene:office.declare.printout` (scene.text) `{"uncorrectedGte":1}` read true, `choice:office.upload.printout` (choice.if) `{"all":[{"actGte":2},{"not":{"uncorrectedGte":1}}]}` read false | yes | all |
| 8 | `lightsout:lo.dark.pages` (lightsout.text) `{"know":"ph.pages"}` read true | yes | all |
| 9 | `lightsout:lo.dark.figure` (lightsout.text) `{"know":"ph.figure"}` read true | yes | all |
| 10 | `lightsout:lo.dark.her` (lightsout.text) `{"know":"ph.her"}` read true | yes | all |
| 11 | `ending:clocking` (epilogue) `{"item":"item.lanyard"}` read false | yes | all |

**By kind:**

| Kind | Items | Witnessed |
|---|---|---|
| achievement | 13 | 13 |
| act | 3 | 3 |
| anomaly | 37 | 37 |
| aside | 3 | 3 |
| choice | 151 | 151 |
| ending | 6 | 6 |
| event | 14 | 14 |
| lightsout | 7 | 7 |
| nb | 64 | 64 |
| phantom | 11 | 11 |
| puzzle | 23 | 23 |
| scene | 23 | 23 |
| text | 333 | 333 |

## 3. Dead ends

A dead end is a state, not ended, with nothing to do. **The dead-end lemma** (§4.6.2): `choices()` adds travel and wait at every hub, Back in every scene without `noBack`, and Back in both menus; a puzzle can always be left. So only a `noBack` scene with every choice hidden could be one, and each `noBack` scene has a choice with no condition, no once-limit and no cost that leads to its hub.

The lemma **holds** (re-proved from the content this run, over 3 scenes), so no dead end can exist anywhere in the game. None was met in the 849,698 distinct states in the explored graph.

## 4. Softlocks

A softlock is a state, not ended, from which no ending can be reached. **The 03:33 lemma** (§4.6.3) says every state reaches a next 02:47 or an ending (every scene has a zero-minute way to its hub, every hub can wait, and a wait always moves the clock), so a state within a night is a softlock only if every 02:47 it can reach is one: the 02:47 states decide.

The lemma **holds** (re-proved from the content this run). Every 02:47 state the run met was checked for a way to an ending: in the night graph first, then by playing on from it (each ending's shortest witness, from each of its 02:47s, strictly, then skipping what isn't on offer), then by a goal search for each ending.

| 02:47 states met | Reach an ending in the night graph | Shown by playing on | Not shown |
|---|---|---|---|
| 1,538 | 35 | 1,503 | 0 |

Playing on, by what showed the way:

| Play | 02:47 states |
|---|---|
| ending:clocking (a tail of it) | 593 |
| ending:fire (a tail of it) | 490 |
| ending:clocking (a tail of it), to a new 02:47, then ending:fire from action 18 | 384 |
| ending:clocking (a tail of it), leniently, to a new 02:47, then ending:fire from action 18 | 14 |
| ending:fire (a tail of it), leniently | 12 |
| ending:clocking (a tail of it), leniently | 8 |
| ending:infinite (a tail of it), to a new 02:47, then ending:infinite from action 46 | 2 |

**Stuck waits** (a wait that leaves the clock where it was, which the lemma says can't happen; the search reports each and goes on): none met.

So **no softlock** among the 1,538 02:47 states met, nor (by the lemma) in any state within a night whose next 02:47s are among them. The run proves no progress policy for 02:47 states it never met (§4.6.6), so the result is stated for the states checked.

## 5. Flags

From the static analysis of every condition and effect (§4.6.1). *Set but never read*: something writes it and no condition reads it. *Read but never set*: a condition reads it and nothing writes it, so it can never hold. For notebook entries, anomalies, solved puzzles and used choices, being set but never read is by design (the notebook, the gallery or the choice itself shows them), so only their counts are given.

| Kind | Set | Read by name | Set, never read | Read only as a count | Read, never set | Cleared, never set |
|---|---|---|---|---|---|---|
| flag | 8 | 8 | 0 | 0 | 0 | 0 |
| lflag | 15 | 14 | 1 | 0 | 0 | 0 |
| item | 10 | 10 | 0 | 0 | 0 | 0 |
| fragment | 13 | 5 | 0 | 8 | 0 | 0 |
| solved | 10 | 9 | 1 | 0 | 0 | 0 |
| know | 64 | 21 | 43 | 0 | 0 | 0 |
| anomaly | 40 | 3 | 37 | 0 | 0 | 0 |
| used | 151 | 4 | 147 | 0 | 0 | 0 |
| usedEver | 151 | 2 | 149 | 0 | 0 | 0 |

**Set but never read** (flags, loop flags, items, fragments):

| Atom | Set by |
|---|---|
| `lflag:tube.spoiled` | `choice:synth.kraken.again.light`, `puzzle.fail:schlenk` |

<details><summary>Where each is set (the first setter with a witness)</summary>

- `lflag:tube.spoiled`

<details><summary>Reproduce: 78 actions from a new game; sets it (choice:synth.kraken.again.light)</summary>

```text
c:office.desk7 c:office.mug c:office.drawer meta:back go:synth c:synth.plate pz:solved:2
c:synth.rotavap c:synth.yield.fudge go:glovebox c:glovebox.sop c:glovebox.antechamber pz:solved:9
go:nmr c:nmr.console pz:solved:2 c:nmr.load wait:10 wait:5 wait:1 wait:1 wait:1 go:synth
c:synth.combine c:synth.rotavap go:glovebox c:glovebox.purge go:office wait:10 go:pi c:pi.sticky
c:pi.email c:pi.box c:pi.box.close c:pi.notebook pz:solved:2 go:nmr c:nmr.run.last go:cold
c:cold.rack1 pz:solved:1 go:office c:office.microsd go:stairs c:stairs.terminal pz:solved:2 go:roof
c:roof.deckchair wait:10 wait:10 wait:5 wait:1 wait:1 wait:1 go:synth c:synth.port4 go:nmr
c:nmr.postit c:nmr.ups pz:solved:1 wait:1 wait:1 wait:1 wait:1 go:glovebox c:glovebox.mini.open
go:synth c:synth.foil c:synth.kraken.fill pz:solved:12 go:nmr c:nmr.holder13 go:stairs go:nmr
go:glovebox c:glovebox.mini.open go:synth c:synth.kraken.again.light
```

</details>

</details>

**Read only as a count** (no condition names them, but `fragmentsGte:9 (lightsout:lo.dark.her)` counts how many are held, so each one matters):

| Atom | Set by |
|---|---|
| `fragment:yc.badge` | `puzzle.solve:doorlog` |
| `fragment:yc.box` | `choice:pi.box` |
| `fragment:yc.desk` | `choice:office.drawer` |
| `fragment:yc.mug` | `choice:office.mug` |
| `fragment:yc.notebook` | `puzzle.solve:cipher` |
| `fragment:yc.photo` | `choice:pi.photo` |
| `fragment:yc.roof` | `choice:roof.deckchair` |
| `fragment:yc.sop` | `choice:glovebox.sop` |

### Constant reads

From the search: a condition that was true, or false, every time a visited state evaluated it (the audit, scripts/playtester/lib/audit.ts, watches every condition the engine evaluates in the waves' nights, along every witness and along every hint, §2). 220 of the 220 conditions were evaluated; 1 were constant. A constant read is not proof of a bug: it is what the explored states showed, and the reproduction shows one place it is read.

| Where | Owner | Condition | Was | Evaluations |
|---|---|---|---|---|
| choice.text | `choice:cold.freezer` | `{"not":{"act":3}}` | always true | 85,637 |

<details><summary>Where each is read</summary>

- `choice:cold.freezer` (choice.text):

<details><summary>Reproduce: 2 actions from a new game; taking cold.freezer</summary>

```text
go:cold c:cold.freezer
```

</details>

</details>

## 6. Choices with no later effect

A choice changes a later outcome if something it writes is ever **decisive** afterwards: flipping that atom alone would flip a condition in a visited state where it was read (the audit counts this, leaf by leaf). A move, a puzzle, an ending and a chase or a rest (the obsession the engine reads at 02:47) change play by themselves. A choice's own used-mark counts only where another condition reads it (its own `if`, hiding it once taken, is the once-limit, not a later effect). A condition weighs by what its owner does: a choice's, a scene's entry or an act's condition changes play; a passage's changes only text; an achievement's or an aside's changes neither (a new achievement is announced once at the foot of the screen and kept in the gallery; an aside shows in the notebook); a phantom's weighs what knowing its entry weighs, and at least text if the entry is a page in your handwriting, which shows as it's learnt; an event's weighs what the event does: its own text at least, play for a move, a puzzle, an ending, a chase or a rest, and otherwise also what it writes; a lights-out rule's weighs the same (play for an ending or a puzzle), taking the most of it and every later rule, since the first that holds wins. **Time is put aside by definition**: a choice that only spends minutes is listed here even where those minutes matter, and its minutes are given beside it. Notebook entries and anomalies show in the notebook and the gallery; that alone is not a later effect. Each reason names the condition's owner that made it decisive. A write that was decisive only where that decides nothing later (an achievement, a page no condition reads) is named with where it was.

| Group | Choices |
|---|---|
| No later effect | 33 |
| Changes only later text | 0 |
| Changes play | 83 |
| Pure looks (no effects, no move, by design) | 35 |

### No later effect

| Choice | Scene | Writes, deciding nothing later | Minutes |
|---|---|---|---|
| `office.phone` | `office.hub` | know:nb.priya (never read: the notebook or the gallery shows it) | 1 |
| `office.plate` | `office.around` | anomaly:plate (never read: the notebook or the gallery shows it) | 1 |
| `office.pencil` | `office.around` | anomaly:coshh (never read: the notebook or the gallery shows it) | 2 |
| `office.macbook` | `office.around` | anomaly:cameo.macbook (never read: the notebook or the gallery shows it) | 1 |
| `squid.office` | `office.around` | anomaly:squid.office (decisive only for achievement:census, phantom:nb.squiddy, which change nothing later) | 1 |
| `office.queue` | `office.monitor` | know:nb.booking (never read: the notebook or the gallery shows it) | 1 |
| `office.email` | `office.monitor` | know:nb.dan (never read: the notebook or the gallery shows it) | 1 |
| `office.portal` | `office.monitor` | know:nb.portal (never read: the notebook or the gallery shows it) | 1 |
| `office.data` | `office.monitor` | know:nb.paper (never read: the notebook or the gallery shows it) | 1 |
| `synth.sorry` | `synth.hub` | anomaly:sorry (never read: the notebook or the gallery shows it) | 1 |
| `synth.door.0` | `synth.hub` | anomaly:labdoor (never read: the notebook or the gallery shows it); flag:poster.0 (decisive only for achievement:training, which change nothing later) | 3 |
| `synth.door.1` | `synth.hub` | anomaly:labdoor (never read: the notebook or the gallery shows it); flag:poster.1 (decisive only for achievement:training, which change nothing later) | 3 |
| `synth.door.2` | `synth.hub` | anomaly:labdoor (never read: the notebook or the gallery shows it); flag:poster.2 (decisive only for achievement:training, which change nothing later) | 3 |
| `synth.door.3` | `synth.hub` | anomaly:labdoor (never read: the notebook or the gallery shows it); flag:poster.3 (decisive only for achievement:training, which change nothing later) | 3 |
| `synth.door.4` | `synth.hub` | anomaly:labdoor (never read: the notebook or the gallery shows it); flag:poster.4 (decisive only for achievement:training, which change nothing later) | 3 |
| `synth.tare.3` | `synth.around` | anomaly:balance (never read: the notebook or the gallery shows it) | 1 |
| `synth.whiteboard` | `synth.around` | anomaly:cameo.whiteboard (never read: the notebook or the gallery shows it) | 1 |
| `squid.synth` | `synth.around` | anomaly:squid.synth (decisive only for achievement:census, phantom:nb.squiddy, which change nothing later) | 1 |
| `glovebox.mini` | `glovebox.hub` | know:nb.mini (never read: the notebook or the gallery shows it) | 1 |
| `glovebox.terminal` | `glovebox.hub` | anomaly:cameo.boforge (never read: the notebook or the gallery shows it) | 1 |
| `squid.glovebox` | `glovebox.hub` | anomaly:squid.glovebox (decisive only for achievement:census, phantom:nb.squiddy, which change nothing later) | 1 |
| `pi.corridor` | `pi.door` | anomaly:corridor (never read: the notebook or the gallery shows it) | 1 |
| `pi.paper` | `pi.hub` | know:nb.framed (never read: the notebook or the gallery shows it) | 1 |
| `pi.frame` | `pi.hub` | know:nb.frame (never read: the notebook or the gallery shows it) | 1 |
| `pi.drafts` | `pi.box` | know:nb.drafts (never read: the notebook or the gallery shows it) | 1 |
| `stairs.desk` | `stairs.hub` | know:nb.femi (never read: the notebook or the gallery shows it) | 1 |
| `stairs.entrance` | `stairs.hub` | know:nb.entrance (never read: the notebook or the gallery shows it) | 1 |
| `stairs.timetable` | `stairs.lift` | anomaly:shuttle.timetable (never read: the notebook or the gallery shows it) | 1 |
| `nmr.load` | `nmr.hub` | know:nb.queue.locked (never read: the notebook or the gallery shows it) | 1 |
| `nmr.signs` | `nmr.hub` | know:nb.ian (never read: the notebook or the gallery shows it) | 1 |
| `nmr.rack` | `nmr.hub` | anomaly:cameo.rack (never read: the notebook or the gallery shows it) | 1 |
| `cold.frost` | `cold.hub` | know:nb.frost (never read: the notebook or the gallery shows it) | 1 |
| `roof.tank` | `roof.hub` | anomaly:cameo.tank (never read: the notebook or the gallery shows it) | 1 |

<details><summary>Reproductions (the choice, where it is first offered)</summary>

- `office.phone`

<details><summary>Reproduce: 1 action from a new game</summary>

```text
c:office.phone
```

</details>

- `office.plate`

<details><summary>Reproduce: 2 actions from a new game</summary>

```text
c:office.around c:office.plate
```

</details>

- `office.pencil`

<details><summary>Reproduce: 2 actions from a new game</summary>

```text
c:office.around c:office.pencil
```

</details>

- `office.macbook`

<details><summary>Reproduce: 2 actions from a new game</summary>

```text
c:office.around c:office.macbook
```

</details>

- `squid.office`

<details><summary>Reproduce: 12 actions from a new game</summary>

```text
go:cold wait:10 wait:10 wait:10 go:office c:office.sofa go:synth c:synth.around c:synth.darkroom
c:synth.darkcontrol c:office.around c:squid.office
```

</details>

- `office.queue`

<details><summary>Reproduce: 2 actions from a new game</summary>

```text
c:office.monitor c:office.queue
```

</details>

- `office.email`

<details><summary>Reproduce: 3 actions from a new game</summary>

```text
wait:5 c:office.monitor c:office.email
```

</details>

- `office.portal`

<details><summary>Reproduce: 2 actions from a new game</summary>

```text
c:office.monitor c:office.portal
```

</details>

- `office.data`

<details><summary>Reproduce: 2 actions from a new game</summary>

```text
c:office.monitor c:office.data
```

</details>

- `synth.sorry`

<details><summary>Reproduce: 3 actions from a new game</summary>

```text
go:synth c:synth.hoods c:synth.sorry
```

</details>

- `synth.door.0`

<details><summary>Reproduce: 2 actions from a new game</summary>

```text
go:synth c:synth.door.0
```

</details>

- `synth.door.1`

<details><summary>Reproduce: 8 actions from a new game</summary>

```text
go:cold wait:10 wait:10 wait:10 go:office c:office.sofa go:synth c:synth.door.1
```

</details>

- `synth.door.2`

<details><summary>Reproduce: 12 actions from a new game</summary>

```text
go:cold wait:10 wait:10 wait:10 go:office c:office.sofa go:synth c:synth.around c:synth.darkroom
c:synth.darkcontrol go:synth c:synth.door.2
```

</details>

- `synth.door.3`

<details><summary>Reproduce: 47 actions from a new game</summary>

```text
c:office.desk7 c:office.mug c:office.drawer meta:back go:synth c:synth.plate pz:solved:2
c:synth.rotavap c:synth.yield.honest go:glovebox c:glovebox.sop c:glovebox.antechamber pz:solved:9
go:nmr c:nmr.console pz:solved:2 c:nmr.load wait:10 wait:5 wait:1 wait:1 wait:1 go:synth
c:synth.combine c:synth.rotavap go:glovebox c:glovebox.purge go:office wait:10 go:pi c:pi.sticky
c:pi.email c:pi.box c:pi.box.close c:pi.notebook pz:solved:2 go:nmr c:nmr.run.last c:office.around
c:office.lanyard.off meta:back go:synth c:synth.around c:synth.darkroom c:synth.darkcontrol go:synth
c:synth.door.3
```

</details>

- `synth.door.4`

<details><summary>Reproduce: 54 actions from a new game</summary>

```text
go:synth c:synth.plate pz:solved:2 c:synth.rotavap c:synth.yield.honest go:glovebox
c:glovebox.antechamber pz:solved:9 go:nmr c:nmr.console pz:solved:2 c:nmr.load wait:10 wait:10
wait:1 wait:1 wait:1 go:synth c:synth.combine c:synth.rotavap go:glovebox c:glovebox.purge go:office
wait:10 go:pi c:pi.sticky go:nmr c:nmr.run c:nmr.printout c:nmr.rerun go:synth c:synth.combine
c:synth.rotavap go:glovebox c:glovebox.purge go:nmr c:nmr.run c:nmr.rerun wait:1 wait:1
c:nmr.printout go:office c:office.process c:office.reprocess c:office.stare c:office.sofa go:roof
c:roof.deckchair wait:10 wait:10 wait:10 c:roof.priya go:synth c:synth.door.4
```

</details>

- `synth.tare.3`

<details><summary>Reproduce: 5 actions from a new game</summary>

```text
go:synth c:synth.around c:synth.tare.1 c:synth.tare.2 c:synth.tare.3
```

</details>

- `synth.whiteboard`

<details><summary>Reproduce: 3 actions from a new game</summary>

```text
go:synth c:synth.around c:synth.whiteboard
```

</details>

- `squid.synth`

<details><summary>Reproduce: 3 actions from a new game</summary>

```text
go:synth c:synth.around c:squid.synth
```

</details>

- `glovebox.mini`

<details><summary>Reproduce: 2 actions from a new game</summary>

```text
go:glovebox c:glovebox.mini
```

</details>

- `glovebox.terminal`

<details><summary>Reproduce: 2 actions from a new game</summary>

```text
go:glovebox c:glovebox.terminal
```

</details>

- `squid.glovebox`

<details><summary>Reproduce: 8 actions from a new game</summary>

```text
go:cold wait:10 wait:10 wait:10 go:office c:office.sofa go:glovebox c:squid.glovebox
```

</details>

- `pi.corridor`

<details><summary>Reproduce: 2 actions from a new game</summary>

```text
go:pi c:pi.corridor
```

</details>

- `pi.paper`

<details><summary>Reproduce: 5 actions from a new game</summary>

```text
c:office.sofa wait:10 wait:10 go:pi c:pi.paper
```

</details>

- `pi.frame`

<details><summary>Reproduce: 59 actions from a new game</summary>

```text
c:office.desk7 c:office.mug c:office.drawer meta:back go:synth c:synth.plate pz:solved:2
c:synth.rotavap c:synth.yield.honest go:glovebox c:glovebox.sop c:glovebox.antechamber pz:solved:9
go:nmr c:nmr.console pz:solved:2 c:nmr.load wait:10 wait:5 wait:1 wait:1 wait:1 go:synth
c:synth.combine c:synth.rotavap go:glovebox c:glovebox.purge go:office wait:10 go:pi c:pi.sticky
c:pi.email c:pi.box c:pi.box.close c:pi.notebook pz:solved:2 go:nmr c:nmr.run.last go:cold
c:cold.rack1 pz:solved:1 go:office c:office.microsd go:stairs c:stairs.terminal pz:solved:2 go:roof
c:roof.deckchair wait:10 wait:10 wait:5 wait:1 wait:1 wait:1 c:office.sofa wait:10 wait:10 go:pi
c:pi.frame
```

</details>

- `pi.drafts`

<details><summary>Reproduce: 6 actions from a new game</summary>

```text
c:office.sofa wait:10 wait:10 go:pi c:pi.box c:pi.drafts
```

</details>

- `stairs.desk`

<details><summary>Reproduce: 2 actions from a new game</summary>

```text
go:stairs c:stairs.desk
```

</details>

- `stairs.entrance`

<details><summary>Reproduce: 2 actions from a new game</summary>

```text
go:stairs c:stairs.entrance
```

</details>

- `stairs.timetable`

<details><summary>Reproduce: 3 actions from a new game</summary>

```text
go:stairs c:stairs.lift c:stairs.timetable
```

</details>

- `nmr.load`

<details><summary>Reproduce: 10 actions from a new game</summary>

```text
go:synth c:synth.plate pz:solved:2 c:synth.rotavap c:synth.yield.fudge go:glovebox
c:glovebox.antechamber pz:solved:9 go:nmr c:nmr.load
```

</details>

- `nmr.signs`

<details><summary>Reproduce: 2 actions from a new game</summary>

```text
go:nmr c:nmr.signs
```

</details>

- `nmr.rack`

<details><summary>Reproduce: 2 actions from a new game</summary>

```text
go:nmr c:nmr.rack
```

</details>

- `cold.frost`

<details><summary>Reproduce: 56 actions from a new game</summary>

```text
c:office.desk7 c:office.mug c:office.drawer meta:back go:synth c:synth.plate pz:solved:2
c:synth.rotavap c:synth.yield.honest go:glovebox c:glovebox.sop c:glovebox.antechamber pz:solved:9
go:nmr c:nmr.console pz:solved:2 c:nmr.load wait:10 wait:5 wait:1 wait:1 wait:1 go:synth
c:synth.combine c:synth.rotavap go:glovebox c:glovebox.purge go:office wait:10 go:pi c:pi.sticky
c:pi.email c:pi.box c:pi.box.close c:pi.notebook pz:solved:2 go:nmr c:nmr.run.last go:cold
c:cold.rack1 pz:solved:1 go:office c:office.microsd go:stairs c:stairs.terminal pz:solved:2 go:roof
c:roof.deckchair wait:10 wait:10 wait:5 wait:1 wait:1 wait:1 go:cold c:cold.frost
```

</details>

- `roof.tank`

<details><summary>Reproduce: 2 actions from a new game</summary>

```text
go:roof c:roof.tank
```

</details>

</details>

### Pure looks

35 choices with no effects and no move, whose use no condition reads: `office.window`, `office.postit`, `office.ceiling`, `office.thesis`, `synth.kraken`, `synth.poster`, `synth.shelf`, `synth.darkcontrol.late`, `glovebox.meter`, `glovebox.gloves`, `pi.knock`, `pi.books`, `pi.tin`, `pi.cardigan`, `stairs.exitb`, `stairs.window`, `stairs.crossword`, `stairs.signs`, `stairs.lift.press`, `stairs.plan`, `nmr.console.again`, `nmr.load.unmade`, `nmr.code`, `nmr.magnet`, `nmr.carousel`, `nmr.compressor`, `nmr.printer`, `nmr.chart`, `cold.freezer`, `cold.cabinets`, `cold.dewar`, `cold.tom`, `cold.fridge`, `roof.city`, `roof.cranes`.

## 7. Language parity

Both tables, key by key (1,237 English keys, 1,237 繁中), and every paragraph the search put on screen, rendered through `t()` in both languages with the parameters it was shown with. Identical strings are reported here first (D9); the ones you approve go in an allowlist later.

| Check | Keys |
|---|---|
| Missing in one language | 0 |
| Empty | 0 |
| Placeholders or plurals differ | 0 |
| Identical in both | 41 |
| Identical but for punctuation and spacing | 8 |
| 繁中 with no Chinese (not identical) | 11 |
| English with Chinese | 6 |

*Seen in play*: whether the run put the key on screen (below); a view-only key is drawn by the UI, never by content.

### Identical in both

| Key | Text | Seen in play |
|---|---|---|
| `act.1.title` | `02:47` | yes |
| `console.out.g16` | ` Normal termination of Gaussian 16 at Mon Nov 23 {clock}:00 2026.` | no (view-only) |
| `console.out.history` | `  1  queue --all   2  info 13   3  info 13   4  cancel 13   5  info 13   6  m…` | no (view-only) |
| `console.out.log` | `03:33  ar4217  submit 13 PROTON_DARK 02:41  ar4217  session timeout 01:12  to…` | no (view-only) |
| `console.out.queue.all` | `HOLDER  TIME   USER     EXPERIMENT    STATUS 04      02:58  tom_h    COSY    …` | no (view-only) |
| `console.out.top` | `  PID USER      %CPU   TIME+  COMMAND     1 root       0.0  1247d   init  333…` | no (view-only) |
| `console.out.uptime` | ` {clock}:00 up 1247 days,  3:33,  2 users,  load average: 0.33, 0.33, 0.33` | no (view-only) |
| `console.out.vasp` | ` ZBRENT: fatal error in bracketing      please rerun with smaller EDIFF, or c…` | no (view-only) |
| `console.out.who` | `ar4217   pts/0   02:41 (4.08-desk-04) ycl      pts/1   2019-03-14 03:33` | no (view-only) |
| `loc.office.name` | `4.08 Research Write-Up Room` | yes |
| `nb.dan.title` | `Dan` | yes |
| `nb.drawer.title` | `Y.C.L.` | yes |
| `nb.femi.title` | `Femi` | yes |
| `nb.ian.title` | `Ian Okoro` | yes |
| `nb.keeps.title` | `LIN Y C` | yes |
| `nb.priya.title` | `Priya` | yes |
| `nb.reset.title` | `03:33` | yes |
| `nb.squiddy.title` | `Squiddy` | yes |
| `nb.tom.title` | `Tom` | yes |
| `ph.booking.title` | `03:33` | yes |
| `ph.tea.title` | `02:47` | yes |
| `puzzle.chirp.display.armed` | `UPS ARMED` | no (view-only) |
| `puzzle.chirp.display.hold` | `ACQUISITION HOLD` | no (view-only) |
| `puzzle.doorlog.badge.femi` | `ADEYEMI F` | no (view-only) |
| `puzzle.doorlog.badge.ian` | `OKORO I` | no (view-only) |
| `puzzle.doorlog.badge.none` | `—` | no (view-only) |
| `puzzle.doorlog.badge.tom` | `HAVERSHAM T` | no (view-only) |
| `puzzle.doorlog.door.pi` | `4.01 Ridley` | no (view-only) |
| `puzzle.doorlog.window` | `{from}–{to}` | no (view-only) |
| `puzzle.fabrication.axis` | `ppm` | no (view-only) |
| `puzzle.fabrication.header` | `PROTON_DARK · holder 13 · ar4217 · acquired 23/11/2026 03:33:00` | no (view-only) |
| `puzzle.freezer.selected` | `{cell} · {cap}` | no (view-only) |
| `puzzle.freezer.temp` | `{t} °C` | no (view-only) |
| `puzzle.glovebox.o2` | `O₂ {ppm} ppm` | no (view-only) |
| `puzzle.hint.label` | `{n}.` | no (view-only) |
| `puzzle.peakmatch.reference.solvent` | `C₆D₅H 7.16` | no (view-only) |
| `puzzle.peakmatch.screen` | `PROTON_DARK · holder 13 · 1 scan · on UPS` | no (view-only) |
| `puzzle.schlenk.svg.flask` | `DARK · YCL` | no (view-only) |
| `puzzle.schlenk.svg.n2` | `N₂` | no (view-only) |
| `ui.title` | `Dark Reaction` | no (view-only) |
| `ui.title.zh` | `暗反應` | no (view-only) |

### Identical but for punctuation and spacing

| Key | English | 繁中 | Seen in play |
|---|---|---|---|
| `nb.ups.title` | `UPS: 2413` | `UPS：2413` | yes |
| `puzzle.chirp.h3` | `2, 4, 1, 3.` | `2、4、1、3。` | no (view-only) |
| `puzzle.fabrication.list.sep` | `; ` | `；` | no (view-only) |
| `puzzle.freezer.cell` | `{cell}, {cap}` | `{cell}，{cap}` | no (view-only) |
| `puzzle.freezer.h3` | `E5.` | `E5。` | no (view-only) |
| `puzzle.then` | `{first} {second}` | `{first}{second}` | no (view-only) |
| `puzzle.tlc.describe.sep` | `, ` | `、` | no (view-only) |
| `ui.list.sep` | `; ` | `、` | no (view-only) |

### 繁中 with no Chinese

| Key | 繁中 | Seen in play |
|---|---|---|
| `nb.sop.title` | `SOP` | yes |
| `nb.ups.title` | `UPS：2413` | yes |
| `puzzle.chirp.h3` | `2、4、1、3。` | no (view-only) |
| `puzzle.doorlog.date` | `{y}/{m}/{d}` | no (view-only) |
| `puzzle.fabrication.list.sep` | `；` | no (view-only) |
| `puzzle.freezer.cell` | `{cell}，{cap}` | no (view-only) |
| `puzzle.freezer.h3` | `E5。` | no (view-only) |
| `puzzle.schlenk.title` | `Kraken` | no (view-only) |
| `puzzle.then` | `{first}{second}` | no (view-only) |
| `puzzle.tlc.describe.sep` | `、` | no (view-only) |
| `ui.list.sep` | `、` | no (view-only) |

### English with Chinese

| Key | English | Seen in play |
|---|---|---|
| `credits.1` | `Dark Reaction《暗反應》, by Angze Li, made with Claude Code.` | no (view-only) |
| `nb.mug.body` | `A white mug with 晨 brushed on it in blue. Clean, cold, no dust. Nobody sits a…` | yes |
| `office.mug.r` | `Plain white china, chipped a little at the lip. On one side a single characte…` | yes |
| `pi.tin.r` | `A tall tin with a painted mountain on it. On the side, in tidy pencil, a plac…` | yes |
| `roof.tank.r` | `Scratched small and careful into the paint on the side of the water tank, at …` | yes |
| `ui.title.zh` | `暗反應` | no (view-only) |

### Every paragraph shown

586 distinct paragraphs (a key with the parameters it was shown with) were put on screen in the explored nights and along the witnesses, and each was rendered in both languages: none has a `[[key]]`, a placeholder left unfilled, or nothing at all.

### Keys the engine never put on screen

576 of the 1,237 keys were in no paragraph shown, no label of a choice witnessed, no room's name, no name of an item something witnessed gives, and no title or text of a notebook entry, aside, act, ending or achievement witnessed.

**6 of them content names** (a passage, a label, a title), so they belong to items no play from a new game showed (§2):

| Key | Item | Why |
|---|---|---|
| `ach.bed.desc` | `achievement:bed` | outside any game |
| `ach.bed.title` | `achievement:bed` | outside any game |
| `ach.mole.desc` | `achievement:mole` | outside any game |
| `ach.mole.title` | `achievement:mole` | outside any game |
| `ach.uncredited.desc` | `achievement:uncredited` | outside any game |
| `ach.uncredited.title` | `achievement:uncredited` | outside any game |

The other 570 belong to the UI and the puzzles' views (menus, settings, the title screen, the notebook's and gallery's own words, puzzle screens, the console), which a headless engine never draws. They are **view-only**: checked for parity key by key above, and never called unreachable. By family:

| Family | Keys |
|---|---|
| `puzzle.schlenk.*` | 72 |
| `puzzle.doorlog.*` | 64 |
| `puzzle.glovebox.*` | 50 |
| `puzzle.fabrication.*` | 41 |
| `puzzle.freezer.*` | 38 |
| `puzzle.tlc.*` | 37 |
| `console.out.*` | 30 |
| `puzzle.cipher.*` | 29 |
| `puzzle.chirp.*` | 28 |
| `puzzle.peakmatch.*` | 24 |
| `puzzle.console.*` | 13 |
| `puzzle.demo.*` | 8 |
| `nb.section.*` | 6 |
| `save.reason.*` | 5 |
| `settings.textSize`, `settings.textSize.*` | 5 |
| `settings.textSpeed`, `settings.textSpeed.*` | 5 |
| `act.numeral.*` | 3 |
| `nb.fudge.*` | 3 |
| `nb.loops.*` | 3 |
| `note.body.*` | 3 |
| `puzzle.hint.*` | 3 |
| `settings.volume.*` | 3 |
| `ui.newgame`, `ui.newgame.*` | 3 |
| `ui.notebook`, `ui.notebook.*` | 3 |
| `gallery.reached`, `gallery.reached.*` | 2 |
| `save.file.*` | 2 |
| `save.slot.*` | 2 |
| `settings.contrast`, `settings.contrast.*` | 2 |
| `settings.flicker`, `settings.flicker.*` | 2 |
| `settings.motion`, `settings.motion.*` | 2 |
| `settings.sound`, `settings.sound.*` | 2 |
| `title.egg.*` | 2 |
| `ui.sound.*` | 2 |
| `ui.title`, `ui.title.*` | 2 |
| `ui.wait`, `ui.wait.*` | 2 |
| `conflict.body` | 1 |
| `conflict.keep` | 1 |
| `conflict.load` | 1 |
| `conflict.title` | 1 |
| `credits.1` | 1 |
| `credits.2` | 1 |
| `credits.3` | 1 |
| `credits.reviewer` | 1 |
| `credits.title` | 1 |
| `ending.return` | 1 |
| `gallery.achievements` | 1 |
| `gallery.anomalies` | 1 |
| `gallery.count` | 1 |
| `gallery.locked` | 1 |
| `gallery.title` | 1 |
| `gallery.unfound` | 1 |
| `nb.entry.*` | 1 |
| `nb.margins.*` | 1 |
| `nb.phantom.*` | 1 |
| `note.continue` | 1 |
| `note.reread` | 1 |
| `note.title` | 1 |
| `puzzle.clock` | 1 |
| `puzzle.hints.*` | 1 |
| `puzzle.leave` | 1 |
| `puzzle.then` | 1 |
| `save.empty` | 1 |
| `save.exported` | 1 |
| `save.failed` | 1 |
| `save.here` | 1 |
| `save.imported` | 1 |
| `save.load` | 1 |
| `save.loaded` | 1 |
| `save.overwrite` | 1 |
| `save.saved` | 1 |
| `save.summary` | 1 |
| `settings.comfort` | 1 |
| `slide.close` | 1 |
| `slide.footer` | 1 |
| `slide.future` | 1 |
| `slide.preliminary` | 1 |
| `slide.promising` | 1 |
| `ui.achievement` | 1 |
| `ui.back` | 1 |
| `ui.cancel` | 1 |
| `ui.carrying` | 1 |
| `ui.choices` | 1 |
| `ui.close` | 1 |
| `ui.continue` | 1 |
| `ui.cost` | 1 |
| `ui.credits` | 1 |
| `ui.export` | 1 |
| `ui.gallery` | 1 |
| `ui.import` | 1 |
| `ui.language` | 1 |
| `ui.lastminute` | 1 |
| `ui.list.*` | 1 |
| `ui.load` | 1 |
| `ui.loop` | 1 |
| `ui.menu` | 1 |
| `ui.quit` | 1 |
| `ui.resume` | 1 |
| `ui.save` | 1 |
| `ui.settings` | 1 |
| `ui.stay` | 1 |
| `ui.tagline` | 1 |
| `ui.time` | 1 |
| `ui.travel` | 1 |
| `ui.wearing` | 1 |

## 8. How far to trust this

| Check | Result |
|---|---|
| Witnesses replayed on the plain engine (independent per-kind checks) | all 698 pass |
| The audit saw a new game's first 02:47 | yes (rebuilt and checked against `newGameState`) |
| Witnesses against the relaxation's lower bounds | none under its bound |
| Key self-checks (two states on one key play alike) | 3,035, 0 failed |
| Hash cross-checks | 0 disagreements |
| Engine errors | 0 |
| Lemmas | deadEnd holds, clock holds, hubsWait holds |
| Puzzle reduction (§4.7) | holds: three results per opening cover everything a view can report |
| Unbounded counters | 0 states past a ceiling; waiting every night out repeats a key (night 18 plays as night 3), so the loop counter needs no bound |

**New game+** (§4.8). A new game+ starts with the gallery's anomalies found. Conditions read 3 of them (`anomaly:squid.glovebox`, `anomaly:squid.office`, `anomaly:squid.synth`), in `achievement:census`, `phantom:nb.squiddy`; each is also found in play from a new game. Every item is witnessed from a new game, so a new game+ start can show nothing a new game can't, and none was searched; seeding them only brings those owners sooner.

Counters, with the ceiling past which a state is reported rather than expanded (§4.4), and the largest value met in the nights the waves explored:

| Counter | Ceiling | Largest in the waves | Why |
|---|---|---|---|
| loop | 26 | 7 | no bound (in the key as min(loop, 4), (loop − 1) mod 15, min(loop − actLoop, 3)); ceiling twice the largest loop threshold read anywhere (13) |
| minute | 46 | 45 | the night is 46 minutes |
| obsession | 20 | 10 | 4 chase ids, each once a night, plus one at 03:33; the obsession ending at 10 from night 4 |
| fragments | 13 | 13 | distinct fragment ids content writes |
| uncorrected fudges | 4 | 2 | distinct fudge ids content writes |
| fudgesEver | – | 2 | in the key only as > 0 (the only test); the raw count is watched, not bounded |
