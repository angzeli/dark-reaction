/**
 * The playtester's report (scripts/playtester, docs/PLAYTEST_PLAN.md §5, gate G2): the relaxation's
 * bounds hold for what the search finds, the audit changes nothing it watches, the parity checks find
 * what they are for, hints replay or say where they break, every 02:47 met reaches an ending, and the
 * same run writes the same report.
 */
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { beforeAll, describe, expect, it } from 'vitest';
import { CONTENT } from '../src/content/index.ts';
import { holds } from '../src/engine/conditions.ts';
import { newGameState } from '../src/engine/engine.ts';
import type { Content, SceneDef } from '../src/engine/types.ts';
import { actionsOf, label, makeModel, start, step, type StepResult } from '../scripts/playtester/lib/actions.ts';
import { analyse } from '../scripts/playtester/lib/analysis.ts';
import { AUDIT, emptyCounts, evalTree, evaluate } from '../scripts/playtester/lib/audit.ts';
import { alongWitnesses, checkHints, checkPlaces, choiceEffects, constantReads, describeRead, endingStats, flagTables, minutesOf, readPlace, softlocks, toolFailures, writePlace, type EndingStats, type HintRead, type HintResult } from '../scripts/playtester/lib/findings.ts';
import { idleCycle } from '../scripts/playtester/lib/idle.ts';
import { universe } from '../scripts/playtester/lib/items.ts';
import { checkHubsWait, clockLemma, deadEndLemma } from '../scripts/playtester/lib/lemmas.ts';
import { contentHash } from '../scripts/playtester/lib/output.ts';
import { keyParity, paraId, parsePara, renderProblem } from '../scripts/playtester/lib/parity.ts';
import { checkBounds, relax } from '../scripts/playtester/lib/relax.ts';
import { verifyWitnesses } from '../scripts/playtester/lib/replay.ts';
import { contentKeys, familyGlob, keysOnScreen, writeReport, type ReportInputs } from '../scripts/playtester/lib/report.ts';
import { search, type SearchResult } from '../scripts/playtester/lib/search.ts';

const a = analyse(CONTENT);
const m = makeModel(CONTENT, a);
const rx = relax(CONTENT);
const ITEMS = new Set(universe(CONTENT).items);
type Hint = { for: string[]; reads?: HintRead[]; path: string[] };
const HINTS = (JSON.parse(readFileSync('spoilers/hints.json', 'utf8')) as { hints: Hint[] }).hints;
const BROKEN: Hint = { for: ['scene:synth.hub'], path: ['go:synth', 'c:no.such.choice'] };
/** A hint that replays but never reads what it says it reads (the epilogue is far from the synthesis lab). */
const UNREAD: Hint = { for: [], reads: [{ site: 'epilogue', owner: 'ending:clocking', cond: { item: 'item.lanyard' }, value: true }], path: ['go:synth'] };
const OPTS = { budget: 8, nights: 2, perWave: 2, selfCheck: 1, seeds: true, hints: [...HINTS, BROKEN, UNREAD] };

let run: SearchResult;
/** Every move the test search's nights explored (`--full-graph`'s lines): from key, label, to key or `ending:<id>`. */
const moves: string[] = [];
let startAudited: boolean;
let lineCounts: ReturnType<typeof alongWitnesses>['lineCounts'];
let hintResults: HintResult[];
let stats: EndingStats;
beforeAll(async () => {
  run = await search(m, { ...OPTS, onGraph: (_night, lines) => moves.push(...lines) });
  ({ startAudited, lineCounts } = alongWitnesses(m, run, OPTS.hints.map((h) => h.path)));
  hintResults = checkHints(m.sites, OPTS.hints, run.hints, lineCounts);
  stats = endingStats(m, run);
}, 120_000);

describe('playtester: the structural relaxation', () => {
  it('puts no witness under its lower bound, and bounds every ending', () => {
    expect(checkBounds(rx, run.witnesses, ITEMS)).toEqual([]);
    for (const e of CONTENT.endings) {
      const b = rx.cost(`ending:${e.id}`);
      expect(b.a, e.id).toBeGreaterThan(0);
      expect(Number.isFinite(b.a), e.id).toBe(true);
      expect(b.n, e.id).toBeGreaterThanOrEqual(1);
    }
  });

  it('bounds the hand-built hints too (each is a play, so at least as long as its bound)', () => {
    for (const h of HINTS) for (const item of h.for) expect(rx.cost(item).a, item).toBeLessThanOrEqual(h.path.length);
  });

  it('proves unreachable what needs a flag nothing writes, and names it', () => {
    const hub = CONTENT.scenes.find((s) => s.id === 'office.hub')!;
    const locked: SceneDef = { ...hub, choices: [...hub.choices, { id: 'test.locked', label: 'office.window', if: { flag: 'test.never' } }] };
    const content: Content = { ...CONTENT, scenes: CONTENT.scenes.map((s) => (s.id === hub.id ? locked : s)) };
    const r = relax(content);
    expect(r.cost('choice:test.locked').a).toBe(Number.POSITIVE_INFINITY);
    expect(r.blockers('choice:test.locked').join(' ')).toContain('test.never');
    expect(r.cost('choice:office.window').a).toBe(rx.cost('choice:office.window').a);
  });

  it('lets a walk\'s own minutes meet the entry condition of the room it walks to', () => {
    // A room that shows a scene on arrival once a minute has passed: the walk itself spends that minute.
    const hub = CONTENT.scenes.find((s) => s.id === 'synth.hub')!;
    const late: SceneDef = { ...hub, id: 'test.late', hub: false, choices: [] };
    const content: Content = {
      ...CONTENT,
      scenes: [...CONTENT.scenes, late],
      locations: CONTENT.locations.map((l) => (l.id === 'synth' ? { ...l, entry: [{ scene: 'test.late', if: { minuteGte: 1 } }, ...(l.entry ?? [])] } : l)),
    };
    expect(relax(content).cost('scene:test.late').a).toBe(1);
    // And the engine agrees: one walk from a new game's first room gets there.
    const m2 = makeModel(content, analyse(content));
    const s = start(m2, () => newGameState(m2.observing, [], {})).state;
    const go = actionsOf(m2, s).find((x) => label(x) === 'go:synth')!;
    expect(step(m2, s, go).state.scene).toBe('test.late');
  });

  it('counts the night\'s own rise in obsession for a condition read at 03:33', () => {
    // Every chase once in night 1, and the rise at its 03:33: a lights-out rule there sees that many.
    // After c nights a night's 03:33 can see (c + 1) × (chases + 1): one more is a night later.
    const chases = new Set([...JSON.stringify(CONTENT).matchAll(/"chase":"([^"]+)"/gu)].map((x) => x[1])).size;
    const c = rx.cost('chase').n + 1;
    const rule = (id: string, k: number) => ({ ...CONTENT.lightsOut[0]!, id, if: { obsessionGte: k } });
    const content: Content = { ...CONTENT, lightsOut: [...CONTENT.lightsOut, rule('test.now', (c + 1) * (chases + 1)), rule('test.next', (c + 1) * (chases + 1) + 1)] };
    const r = relax(content);
    expect(r.cost('lightsout:test.now').n).toBe(c);
    expect(r.cost('lightsout:test.next').n).toBe(c + 1);
  });

  it('reports a witness under its bound, and ignores what is not an item', () => {
    expect(checkBounds(rx, new Map([['ending:fire', { path: [], nights: 0 }]]), ITEMS)).toEqual([`ending:fire: witnessed in 0 actions, under its bound of ${rx.cost('ending:fire').a}`]);
    expect(checkBounds(rx, new Map([['not.an.item', { path: [], nights: 0 }]]), ITEMS)).toEqual([]);
    // Enough actions, too few nights.
    const b = rx.cost('ending:fire');
    expect(b.n).toBeGreaterThan(0);
    expect(checkBounds(rx, new Map([['ending:fire', { path: new Array(b.a).fill(null), nights: b.n - 1 }]]), ITEMS)).toEqual([`ending:fire: witnessed in ${b.n - 1} nights, under its bound of ${b.n}`]);
  });
});

describe('playtester: the condition audit', () => {
  it('changes nothing it watches: a witness plays the same with the audit on and off', () => {
    const first = start(m, () => newGameState(m.observing, [], {}));
    const w = run.endings.get('fire')!;
    let off: StepResult = first;
    let on: StepResult = first;
    const counts = emptyCounts(m.sites);
    for (const act of w.path) {
      off = step(m, off.state, act);
      AUDIT.counts = counts;
      try {
        on = step(m, on.state, act);
      } finally {
        AUDIT.counts = null;
      }
      expect(on.key).toBe(off.key);
      expect(on.state.display).toEqual(off.state.display);
    }
    expect(off.state.ending).toBe('fire');
    expect(counts.t.reduce((x, y) => x + y, 0) + counts.f.reduce((x, y) => x + y, 0)).toBeGreaterThan(0);
  });

  it('finds the decisive leaves in one pass, as flipping each leaf in turn would', () => {
    let checked = 0;
    for (const n of run.nodes) {
      for (const site of m.sites) {
        const fast = evaluate(site, n.state);
        const vals = site.leaves.map((l) => holds(l.cond, n.state));
        const value = evalTree(site.cond, vals, -1, { i: 0 });
        expect(fast.value, site.owner).toBe(value);
        vals.forEach((v, i) => {
          expect(fast.leaves[i] === 1, site.owner).toBe(v);
          expect(fast.decisive[i] === 1, `${site.owner} leaf ${i}`).toBe(evalTree(site.cond, vals, i, { i: 0 }) !== value);
        });
        checked++;
      }
    }
    expect(checked).toBeGreaterThan(1000);
  });

  it('sees a new game\'s first 02:47', () => {
    expect(startAudited).toBe(true);
    const loopOne = m.sites.find((s) => s.site === 'loopStart' && JSON.stringify(s.cond) === '{"not":{"loopGte":2}}')!;
    expect(run.audit.t[loopOne.id]).toBeGreaterThan(0);
  });

  it('counts every site once, as evaluated or not', () => {
    const c = constantReads(m.sites, run.audit);
    expect(c.evaluated + c.neverEvaluated.length).toBe(m.sites.length);
    for (const x of c.constant) expect(x.evaluations).toBeGreaterThan(0);
  });
});

describe('playtester: language parity', () => {
  it('finds each kind of problem in a table built for it', () => {
    const p = keyParity({
      en: { a: 'Hello, {name}.', b: 'OK', c: 'Tea.', d: '', e: 'Only here', f: 'Plain', h: '茶 tea' },
      'zh-Hant-TW': { a: '你好。', b: 'OK', c: 'Tea。', d: '空', f: 'Plain text', h: '茶' },
    });
    expect(p.missing).toEqual([{ key: 'e', missingIn: 'zh-Hant-TW' }]);
    expect(p.empty).toEqual([{ key: 'd', locale: 'en' }]);
    expect(p.placeholders.map((x) => x.key)).toEqual(['a']);
    expect(p.identical.map((x) => x.key)).toEqual(['b']);
    expect(p.nearIdentical.map((x) => x.key)).toEqual(['c']);
    expect(p.zhNoHan.map((x) => x.key)).toContain('f');
    expect(p.enHan.map((x) => x.key)).toEqual(['h']);
  });

  it('keeps the real tables whole: nothing missing, empty or mismatched', () => {
    const p = keyParity();
    expect(p.keys.en).toBe(p.keys.zh);
    expect([p.missing, p.empty, p.placeholders]).toEqual([[], [], []]);
  });

  it('renders every paragraph the run showed, in both languages', () => {
    expect(run.paragraphs.size).toBeGreaterThan(100);
    expect([...run.renderFails.keys()]).toEqual([]);
    expect(renderProblem(paraId({ key: 'no.such.key' }))).not.toBeNull();
    const para = { key: 'ui.wait.minutes', params: { n: 5 } };
    expect(parsePara(paraId(para))).toEqual(para);
    expect(renderProblem(paraId(para))).toBeNull();
  });
});

describe('playtester: hints', () => {
  it('replays each hint and shows what it is for', () => {
    expect(run.hints.slice(0, HINTS.length)).toEqual(HINTS.map((_, index) => ({ index, missing: [] })));
    for (const h of HINTS) for (const item of h.for) expect(run.witnesses.has(item), item).toBe(true);
  });

  it('says where a hint breaks, instead of dropping it', () => {
    expect(run.hints[HINTS.length]).toEqual({ index: HINTS.length, broken: { at: 1, label: 'c:no.such.choice' }, missing: [] });
    expect(hintResults[HINTS.length]).toEqual({ index: HINTS.length, broken: { at: 1, label: 'c:no.such.choice' }, missing: [], unread: [] });
  });
});

describe('playtester: endings and softlocks', () => {
  it('counts states leading to every ending, both ways', () => {
    for (const e of stats.endings) {
      expect(e.oneAway, e.ending).toBeGreaterThan(0);
      expect(e.canReach, e.ending).toBeGreaterThanOrEqual(e.oneAway);
    }
    expect(stats.graph.nightNodes).toBe(run.nodes.length);
  });

  it('shows every 02:47 met reaching an ending', () => {
    const sl = softlocks(m, run, stats.nightReach);
    expect(sl.unresolved).toEqual([]);
    expect(sl.byGraph + sl.byPlay.length).toBe(sl.checked);
  }, 60_000);
});

describe('playtester: flags and choices', () => {
  it('finds no flag read but never set, and fragments read only as a count', () => {
    const tables = flagTables(a);
    for (const t of tables) expect(t.readNeverSet, t.kind).toEqual([]);
    const frag = tables.find((t) => t.kind === 'fragment')!;
    expect(frag.setNeverRead).toEqual([]);
    expect(frag.readAsCount.length).toBeGreaterThan(0);
    expect(frag.readAsCount[0]!.counted.join(' ')).toContain('fragmentsGte');
  });

  it('puts every choice in one group, and a move in "changes play"', () => {
    const effects = choiceEffects(CONTENT, m.sites, run.audit);
    expect(effects.length).toBe(CONTENT.scenes.reduce((k, s) => k + s.choices.length, 0));
    const moving = CONTENT.scenes.flatMap((s) => s.choices).find((c) => c.to)!;
    expect(effects.find((e) => e.choice === moving.id)!.group).toBe('changes play');
  });
});

describe('playtester: the report', () => {
  const inputs = (): ReportInputs => {
    const u = universe(CONTENT);
    const first = start(m, () => newGameState(m.observing, [], {}));
    const lemmas = { deadEnd: deadEndLemma(CONTENT), clock: clockLemma(CONTENT), hubsWait: checkHubsWait(CONTENT) };
    return {
      content: CONTENT,
      model: m,
      contentHash: contentHash(CONTENT),
      analysis: a,
      universe: u,
      search: run,
      chase: { rounds: [], unfound: u.items.filter((i) => !run.witnesses.has(i)).map((item) => ({ item, nearest: 1, expanded: 0 })) },
      idle: idleCycle(m, first.state),
      lemmas,
      options: { budget: OPTS.budget, nights: OPTS.nights },
      verified: verifyWitnesses(m, run.witnesses),
      relaxation: rx,
      boundFailures: checkBounds(rx, run.witnesses, ITEMS),
      endings: stats,
      minutes: new Map([...run.endings].map(([id, w]) => [id, minutesOf(m, first.state, w.path)])),
      softlocks: softlocks(m, run, stats.nightReach),
      flags: flagTables(a),
      constant: { ...constantReads(m.sites, run.audit), sites: m.sites.length },
      choices: choiceEffects(CONTENT, m.sites, run.audit),
      parity: keyParity(),
      shownKeys: keysOnScreen(CONTENT, run),
      hints: OPTS.hints,
      hintsFrom: 'spoilers/hints.json and two broken hints (the test)',
      hintResults,
      startAudited,
      failures: toolFailures({ findings: run.findings, lemmas, verified: verifyWitnesses(m, run.witnesses), boundFailures: checkBounds(rx, run.witnesses, ITEMS), startAudited }),
    };
  };

  it('writes the same file from the same run, with every section and a reproduction for each ending', () => {
    const one = writeReport(inputs());
    expect(writeReport(inputs())).toBe(one);
    for (const h of ['## Summary', '## 1. Endings', '## 2. Unreachable', '## 3. Dead ends', '## 4. Softlocks', '## 5. Flags', '## 6. Choices with no later effect', '## 7. Language parity', '## 8. How far to trust this']) expect(one).toContain(`\n${h}\n`);
    for (const e of CONTENT.endings) expect(one).toContain(`the game ends: ${e.id}</summary>`);
    expect(one).toContain('**no**: `c:no.such.choice` not on offer at action 2');
    // The hint that replays but doesn't read what it says, and both counted as broken.
    expect(one).toContain('**not** `ending:clocking (epilogue) {"item":"item.lanyard"} = true` (not read with that value)');
    expect(one).toContain('| Hints | **2 broken** (§2) |');
    expect(one).toContain('| The tool checking itself | found itself wrong nowhere;');
    // §7: a key only the title screen shows, and act 1's title, which every new game shows.
    expect(one).toContain('| `ach.bed.title` | `achievement:bed` | outside any game |');
    expect(one).toContain('| `act.1.title` | `02:47` | yes |');
    expect(one).not.toMatch(/\n{3}/u);
  }, 60_000);

  it('renders what the tool found wrong, and the game\'s own findings, each with its reproduction', () => {
    const r = inputs();
    const fire = run.endings.get('fire')!.path;
    const search = { ...run, findings: [...run.findings, { kind: 'stuck-wait' as const, detail: 'a wait that stayed put', path: fire.slice(0, 2), nights: 0 }, { kind: 'unbounded-counter' as const, detail: 'a counter past its ceiling', path: fire.slice(0, 3), nights: 0 }] };
    const failures = toolFailures({ findings: search.findings, lemmas: r.lemmas, verified: r.verified, boundFailures: r.boundFailures, startAudited: true });
    expect(failures.map((f) => f.what)).toEqual(['a stuck wait, though the 03:33 lemma holds: a wait that stayed put']);
    const one = writeReport({ ...r, search, failures });
    expect(one).toContain('| The tool checking itself | **found itself wrong 1 time** (§8 lists them);');
    expect(one).toContain('**The tool found itself wrong 1 time** (the run exits 1):\n\n- a stuck wait, though the 03:33 lemma holds: a wait that stayed put\n\n<details><summary>Reproduce: 2 actions from a new game</summary>');
    expect(one).toContain('(a wait that leaves the clock where it was, which the lemma says can\'t happen; the search reports each and goes on): **1**, so the lemma is wrong (§8):\n\n- a wait that stayed put');
    expect(one).toContain('- a counter past its ceiling\n\n<details><summary>Reproduce: 3 actions from a new game</summary>');
  }, 60_000);

  it('says what a failing lemma leaves open', () => {
    const r = inputs();
    const failing = { holds: false, checked: [], failures: ['scene.q has no way out'] };
    const search = { ...run, findings: [...run.findings, { kind: 'dead-end' as const, detail: 'nothing to do in scene.q', path: [], nights: 0 }] };
    const one = writeReport({ ...r, search, lemmas: { ...r.lemmas, deadEnd: failing, hubsWait: failing } });
    expect(one).toContain('The lemma **fails**: scene.q has no way out. So dead ends are possible: **1 dead end met** in the');
    expect(one).not.toContain('so no dead end can exist');
    expect(one).toContain('The lemma **fails**: scene.q has no way out.');
    expect(one).toContain('With the lemma failing, that says nothing about the states within a night');
    expect(one).not.toContain('nor (by the lemma)');
  }, 60_000);

  it('says none when there are no hints', () => {
    const one = writeReport({ ...inputs(), hints: [], hintResults: [], hintsFrom: 'none (--no-hints)' });
    expect(one).toContain('| Hints | none (--no-hints) |');
    expect(one).toContain('**Hints**: none (--no-hints).');
    expect(one).not.toContain('| Hint | For | Replays | Does |');
  }, 60_000);

  it('keeps every table\'s columns, a pipe in a cell included', () => {
    const r = inputs();
    const one = writeReport({ ...r, parity: { ...r.parity, identical: [...r.parity.identical, { key: 'test.pipe', value: 'a|b' }, { key: 'ach.bed.title', value: 'x' }] } });
    expect(one).toContain('| `test.pipe` | `a\\|b` | no (view-only) |');
    expect(one).toContain('| `ach.bed.title` | `x` | no (outside any game, §2) |');
    // Every table keeps its columns: each row has as many unescaped pipes as its header.
    const pipes = (line: string) => line.match(/(?<!\\)\|/gu)?.length ?? 0;
    for (const block of one.trimEnd().split('\n\n')) {
      const lines = block.split('\n');
      if (!lines[0]!.startsWith('| ')) continue;
      for (const line of lines) {
        expect(line.startsWith('|'), line).toBe(true);
        expect(pipes(line), line).toBe(pipes(lines[0]!));
      }
    }
  }, 60_000);

  it('plays each hint with the audit on, and each reads its conditions with the value it is for', () => {
    expect(HINTS.filter((h) => h.reads?.length).length).toBeGreaterThan(0);
    for (const h of hintResults.slice(0, HINTS.length)) expect(h.unread, `hint ${h.index}`).toEqual([]);
    expect(hintResults[HINTS.length + 1]!.unread).toEqual(['ending:clocking (epilogue) {"item":"item.lanyard"} = true']);
    // The value counts, not only the read: Clocking Off's lanyard line, read with the lanyard held, is not what hint 11 does.
    const flipped = HINTS.map((h) => ({ ...h, reads: h.reads?.map((x) => ({ ...x, value: !x.value })) }));
    expect(checkHints(m.sites, flipped, run.hints, lineCounts)[11]!.unread).toEqual(['ending:clocking (epilogue) {"item":"item.lanyard"} = true']);
    // A read on the wrong site of the right owner, or the wrong condition, or on another hint's line, is not
    // credited: made-up counts, one per line.
    const r8 = HINTS[8]!.reads![0]!;
    const r5 = HINTS[5]!.reads![1]!;
    const siteOf = (r: HintRead) => m.sites.find((x) => x.site === r.site && x.owner === r.owner && JSON.stringify(x.cond) === JSON.stringify(r.cond))!;
    const ruleIf = m.sites.find((x) => x.site === 'lightsout.if' && x.owner === r8.owner)!;
    const otherText = m.sites.find((x) => x.site === r5.site && x.owner === r5.owner && x !== siteOf(r5))!;
    const c0 = emptyCounts(m.sites);
    c0.t[ruleIf.id] = 1;
    c0.f[siteOf(r8).id] = 1;
    const c1 = emptyCounts(m.sites);
    c1.t[otherText.id] = 1;
    const c2 = emptyCounts(m.sites);
    c2.t[siteOf(r8).id] = 1;
    const made = checkHints(m.sites, [{ reads: [r8] }, { reads: [r5] }, { reads: [r8] }], [0, 1, 2].map((index) => ({ index, missing: [] })), [c0, c1, c2]);
    expect(made.map((h) => h.unread.length)).toEqual([1, 1, 0]);
    const r11 = HINTS[11]!.reads![0]!;
    for (const wrong of [{ ...r11, site: 'scene.text' }, { ...r11, cond: { item: 'item.notalanyard' } }]) expect(checkHints(m.sites, [{ reads: [wrong] }], [{ index: 0, missing: [] }], [lineCounts[11]!])[0]!.unread, JSON.stringify(wrong)).toEqual([describeRead(wrong)]);
    // And a read that names no site of the content is reported too.
    const nowhere = [{ ...HINTS[11]!, reads: [{ ...HINTS[11]!.reads![0]!, owner: 'ending:nowhere' }] }];
    expect(checkHints(m.sites, nowhere, [{ index: 0, missing: [] }], [lineCounts[11]!])[0]!.unread.length).toBe(1);
    // What hints.json promises: none of its reads is a constant read once the lines are played into the run's audit.
    const constant = new Set(constantReads(m.sites, run.audit).constant.map((c) => `${c.site} ${c.owner} ${c.cond}`));
    for (const h of HINTS) for (const r of h.reads ?? []) expect(constant.has(`${r.site} ${r.owner} ${JSON.stringify(r.cond)}`), describeRead(r)).toBe(false);
  });

  it('places every condition the run evaluated, on a line that reads it, also without its owner\'s own witness', () => {
    const reads = (ws: typeof run.witnesses, only: (site: (typeof m.sites)[number]) => boolean) =>
      m.sites.filter(only).map((x) => ({ id: x.id, what: `${x.owner} (${x.site}) ${JSON.stringify(x.cond)}`, place: readPlace(m, { site: x.site, owner: x.owner, cond: JSON.stringify(x.cond), ...(x.part ? { part: x.part } : {}) }, ws) }));
    // Every site the run evaluated has a place, and its place reads it (on the engine's own states).
    const evaluated = reads(run.witnesses, (x) => run.audit.t[x.id]! + run.audit.f[x.id]! > 0);
    expect(evaluated.length).toBeGreaterThan(m.sites.length / 2);
    expect(checkPlaces(m, evaluated, [])).toEqual([]);
    // Without the owner's own witness, every fallback place still reads it (a site with no fallback has none).
    const own = (owner: string) => (k: string) => k === owner || k.startsWith(`${owner}:`) || (owner.startsWith('entry:') && k === `scene:${owner.split('->')[1]}`) || (owner.startsWith('phantom:') && k === `nb:${owner.slice(8)}`);
    const fallbacks = m.sites.flatMap((x) => reads(new Map([...run.witnesses].filter(([k]) => !own(x.owner)(k))), (y) => y === x)).filter((r) => r.place);
    expect(fallbacks.length).toBeGreaterThan(m.sites.length / 2);
    expect(checkPlaces(m, fallbacks, [])).toEqual([]);
    // With no witness at all, only the fallbacks that need none are left, and each reads its site.
    const bare = reads(new Map(), () => true).filter((r) => r.place);
    expect(new Set(bare.map((r) => m.sites[r.id]!.site))).toEqual(new Set(['event.if', 'lightsout.if', 'act.when', 'phantom.when', 'loopStart', 'achievement.if']));
    expect(checkPlaces(m, bare, [])).toEqual([]);
  }, 120_000);

  it('places a puzzle\'s text at the outcome whose list holds it, even when two lists share the condition', () => {
    const console_ = CONTENT.puzzles.find((p) => (p.solvedText ?? []).some((r) => r.if))!;
    const cond = console_.solvedText!.find((r) => r.if)!.if!;
    const content: Content = { ...CONTENT, puzzles: CONTENT.puzzles.map((p) => (p === console_ ? { ...p, leftText: [...(p.leftText ?? []), { key: console_.solvedText![0]!.key, if: cond }] } : p)) };
    const m2 = makeModel(content, analyse(content));
    const parts = m2.sites.filter((x) => x.site === 'puzzle.text' && x.owner === `puzzle:${console_.id}` && JSON.stringify(x.cond) === JSON.stringify(cond)).map((x) => x.part);
    expect(parts.sort()).toEqual(['left', 'solved']);
    const ws = new Map([['solved', 'left'].map((k) => [`puzzle:${console_.id}:${k}`, { item: '', path: [], nights: 0, via: k }] as const)].flat()) as unknown as typeof run.witnesses;
    for (const part of ['solved', 'left'] as const) expect(readPlace(m2, { site: 'puzzle.text', owner: `puzzle:${console_.id}`, cond: JSON.stringify(cond), part }, ws)!.what).toBe(`${console_.id} is ${part}`);
  });

  it('places an event\'s text only where the event fires, never at the minute it is checked', () => {
    // No event's text has a condition yet, so give one a line: its text is read only when it fires, which a bare wait doesn't promise.
    const ev = CONTENT.events.find((e) => e.if)!;
    const content: Content = { ...CONTENT, events: CONTENT.events.map((e) => (e === ev ? { ...e, text: [...e.text, { key: e.text[0]!.key, if: ev.if! }] } : e)) };
    const m2 = makeModel(content, analyse(content));
    const site = m2.sites.find((x) => x.site === 'event.text' && x.owner === `event:${ev.id}`)!;
    const at = { site: site.site, owner: site.owner, cond: JSON.stringify(site.cond) };
    expect(readPlace(m2, at, new Map())).toBeNull();
    const ws = new Map([[`event:${ev.id}`, { item: '', path: [], nights: 0, via: '' }]]) as unknown as typeof run.witnesses;
    expect(readPlace(m2, at, ws)!.what).toBe(`${ev.id} fires`);
  });

  it('places a write on a line that plays and leaves it written, for every setter with a witness', () => {
    // The witness each kind of setter is placed from (writePlace's own mapping, written out).
    const itemOf = (by: string) => {
      const [kind, id] = [by.slice(0, by.indexOf(':')), by.slice(by.indexOf(':') + 1)];
      return ({ choice: `choice:${id}`, 'puzzle.solve': `puzzle:${id}:solved`, 'puzzle.fail': `puzzle:${id}:failed`, 'scene.enter': `scene:${id}`, event: by, lightsout: by } as Record<string, string>)[kind];
    };
    const writes = flagTables(a).flatMap((f) => f.setNeverRead).flatMap((x) => x.by.map((by) => ({ atom: x.atom, by, place: writePlace(by, run.witnesses) })));
    for (const w of writes) {
      const item = itemOf(w.by);
      if (item && run.witnesses.has(item)) expect(w.place, `${w.atom} by ${w.by}`).not.toBeNull();
    }
    expect(writes.filter((w) => w.place).length).toBeGreaterThan(0);
    // On the plain engine: the search's own states drop what no condition reads, which is what these are.
    expect(checkPlaces(m, [], writes)).toEqual([]);
    // A place that doesn't set the atom is caught.
    const first = writes.find((w) => w.place && w.place.labels.length > 0)!;
    expect(checkPlaces(m, [], [{ ...first, place: { labels: [], what: 'nothing' } }])).toEqual([`${first.atom} by ${first.by}: its reproduction (nothing) doesn't leave it set`]);
  }, 60_000);
});

describe('playtester: the tool finding itself wrong', () => {
  const lemma = (holds: boolean) => ({ holds, checked: [], failures: holds ? [] : ['a scene with nothing to do'] });
  const clean = { verified: { failures: [] }, boundFailures: [], startAudited: true };
  const deadEnd = { kind: 'dead-end', detail: 'nothing to do', path: [] };

  it('counts a dead end met while the lemma holds, and a lemma that fails, but not a dead end the lemma allows', () => {
    expect(toolFailures({ ...clean, findings: [], lemmas: { deadEnd: lemma(true) } })).toEqual([]);
    expect(toolFailures({ ...clean, findings: [deadEnd], lemmas: { deadEnd: lemma(true) } }).map((f) => f.what)).toEqual(['a dead end, though the dead-end lemma holds: nothing to do']);
    expect(toolFailures({ ...clean, findings: [deadEnd], lemmas: { deadEnd: lemma(false) } }).map((f) => f.what)).toEqual(['the deadEnd lemma fails: a scene with nothing to do']);
  });

  it('counts every other way, each once, and no finding about the game', () => {
    const all = toolFailures({
      findings: ['key-self-check', 'hash-mismatch', 'engine-error', 'unbounded-counter', 'stuck-wait'].map((kind) => ({ kind, detail: kind, path: [] })),
      lemmas: { clock: lemma(true), hubsWait: lemma(true) },
      verified: { failures: ['w'] },
      boundFailures: ['b'],
      startAudited: false,
      places: ['p'],
    });
    expect(all.map((f) => f.what)).toEqual([
      'key-self-check: key-self-check',
      'hash-mismatch: hash-mismatch',
      'engine-error: engine-error',
      'a stuck wait, though the 03:33 lemma holds: stuck-wait',
      'a witness fails on the plain engine: w',
      'a witness under its lower bound: b',
      "the audit couldn't rebuild a new game's start (newGameState differs)",
      'a reproduction is wrong: p',
    ]);
  });

  it('counts a stuck wait as the game\'s when either part of the 03:33 lemma fails', () => {
    const stuck = { kind: 'stuck-wait', detail: 'x', path: [] };
    for (const lemmas of [{ clock: lemma(false), hubsWait: lemma(true) }, { clock: lemma(true), hubsWait: lemma(false) }]) {
      const failing = Object.entries(lemmas).find(([, l]) => !l.holds)![0];
      expect(toolFailures({ ...clean, findings: [stuck], lemmas }).map((f) => f.what)).toEqual([`the ${failing} lemma fails: a scene with nothing to do`]);
    }
  });
});

describe('playtester: which keys content shows', () => {
  it('names the item behind each key content shows, a carried item\'s by what gives it', () => {
    const text = [...ITEMS].find((i) => i.startsWith('text:'))!;
    const keys = contentKeys(CONTENT, [text]);
    expect(keys.get(text.slice(5))).toBe(text);
    expect(keys.get('item.foil')).toBe('choice:synth.foil');
    expect(keys.get('act.1.title')).toBe('act:1');
    // A new night's gift is on screen in any run; an item is once what gives it is witnessed.
    const shown = keysOnScreen(CONTENT, run);
    expect(shown.has('item.lanyard')).toBe(true);
    expect(shown.has('item.foil')).toBe(run.witnesses.has('choice:synth.foil'));
  });
});

describe('playtester: what a choice changes later', () => {
  it('weighs a condition by what its owner does: an achievement\'s nothing, a handwriting page\'s text', () => {
    // Made-up counts: each leaf of achievement:training decisive once.
    const training = m.sites.find((x) => x.owner === 'achievement:training')!;
    const counts = emptyCounts(m.sites);
    training.leaves.forEach((_, i) => (counts.ldt[training.at + i] = 1));
    const door = choiceEffects(CONTENT, m.sites, counts).find((c) => c.choice === 'synth.door.0')!;
    expect(door.group).toBe('no later effect');
    expect(door.inert).toContain('flag:poster.0 (decisive only for achievement:training, which change nothing later)');
    // A page in your handwriting prints its text as it is learnt: what decides it decides text.
    const radium = m.sites.find((x) => x.owner === 'phantom:ph.radium')!;
    const leaf = radium.leaves.findIndex((l) => l.atom === 'usedEver:pi.box');
    const c2 = emptyCounts(m.sites);
    c2.ldt[radium.at + leaf] = 1;
    expect(choiceEffects(CONTENT, m.sites, c2).find((c) => c.choice === 'pi.box')!.reasons).toContain('usedEver:pi.box: decides text (phantom:ph.radium)');
    // With nothing decisive, the same write is never decisive.
    expect(choiceEffects(CONTENT, m.sites, emptyCounts(m.sites)).find((c) => c.choice === 'synth.door.0')!.inert).toContain('flag:poster.0 (read by achievement:training; never decisive)');
  });
});

describe('playtester: the command line', () => {
  it('exits 2, writing nothing, for a hints file that is missing or empty-named', () => {
    for (const hints of ['/nonexistent/hints.json', '']) {
      const out = join(tmpdir(), `playtester-exit2-${process.pid}-${hints.length}`);
      const r = spawnSync(process.execPath, ['scripts/playtester/run.ts', '--hints', hints, '--out', out], { encoding: 'utf8' });
      expect(r.status, r.stderr).toBe(2);
      expect(r.stderr).toContain('--hints: no such file');
      expect(existsSync(out)).toBe(false);
    }
  });
});

describe('playtester: view-only families', () => {
  it('prints a family as its keys are', () => {
    expect(familyGlob('credits.1', ['credits.1'])).toBe('`credits.1`');
    expect(familyGlob('ui.title', ['ui.title', 'ui.title.zh'])).toBe('`ui.title`, `ui.title.*`');
    expect(familyGlob('ui.menu', ['ui.menu.save', 'ui.menu.load'])).toBe('`ui.menu.*`');
  });
});

describe('playtester: what each state can still reach', () => {
  /** A backward search over the explored graph merged by key, written plainly: every move, the night graph, and each ending's witness, played again. */
  function canReach(sr: SearchResult, lines: readonly string[]): { states: number; endings: Record<string, { counted: number; nights: number }> } {
    const k = (x: string) => (x.startsWith('ending:') ? x : x.slice(0, 16));
    const back = new Map<string, Set<string>>();
    const edge = (f: string, t: string) => {
      if (!back.has(k(t))) back.set(k(t), new Set());
      back.get(k(t))!.add(k(f));
    };
    // Counted: the states some night expanded (each has moves out, by the dead-end lemma) and those on the witnesses.
    const counted = new Set<string>();
    for (const l of lines) {
      const [f, , t] = l.split(' ');
      edge(f!, t!);
      counted.add(k(f!));
    }
    for (const e of sr.edges) edge(sr.nodes[e.from]!.key, typeof e.to === 'string' ? e.to : sr.nodes[e.to]!.key);
    for (const [id, w] of sr.endings) {
      let s = sr.nodes[0]!.state;
      let key = sr.nodes[0]!.key;
      for (const a of w.path) {
        counted.add(k(key));
        const r = step(m, s, a);
        edge(key, r.state.ending ? `ending:${id}` : r.key);
        s = r.state;
        key = r.key;
      }
    }
    const out: Record<string, { counted: number; nights: number }> = {};
    for (const e of CONTENT.endings) {
      const seen = new Set([`ending:${e.id}`]);
      const todo = [`ending:${e.id}`];
      while (todo.length) {
        for (const p of back.get(todo.pop()!) ?? []) {
          if (seen.has(p)) continue;
          seen.add(p);
          todo.push(p);
        }
      }
      out[e.id] = { counted: [...counted].filter((x) => seen.has(x)).length, nights: sr.nodes.filter((x) => seen.has(k(x.key))).length };
    }
    return { states: counted.size, endings: out };
  }

  it('counts exactly what a plain backward search over every move, night edge and witness step finds', () => {
    expect(moves.length).toBe(stats.graph.edges);
    const ref = canReach(run, moves);
    expect(stats.graph.states).toBe(ref.states);
    for (const e of stats.endings) expect({ ending: e.ending, counted: e.canReach, nights: e.nights }).toEqual({ ending: e.ending, ...ref.endings[e.ending]! });
  });

  /** A night's explored graph, made up: node keys (16 hex digits), kinds (2 expanded, 1 only met), edges (a negative target is an exit). */
  const night = (keys: string[], kind: number[], edges: Array<[number, number]>, exits: string[]) => ({
    night: 0,
    oneAway: {},
    reach: { exits, keys: Uint32Array.from(keys.flatMap((k) => [parseInt(k.slice(0, 8), 16), parseInt(k.slice(8, 16), 16)])), kind: Uint8Array.from(kind), from: Int32Array.from(edges.map((e) => e[0])), to: Int32Array.from(edges.map((e) => e[1])), edges: edges.length },
  });

  it('goes on from a state one night only met, through another night that expanded it', () => {
    // Night A: its root → x, and x → y, which A only met. Night B: its root → y, which it expanded, and y ends the game (fire).
    const [ra, x, y, rb] = ['a0', 'b1', 'c2', 'd3'].map((c) => c.repeat(8));
    const sr = {
      ...run,
      nodes: [{ ...run.nodes[0]!, id: 0, key: `${ra}${'0'.repeat(16)}` }, { ...run.nodes[0]!, id: 1, key: `${rb}${'0'.repeat(16)}` }],
      edges: [],
      endings: new Map(),
      reach: [night([ra!, x!, y!], [2, 2, 1], [[0, 1], [1, 2]], []), night([rb!, y!], [2, 2], [[0, 1], [1, -1]], ['ending:fire'])],
    } as unknown as SearchResult;
    const fire = endingStats(m, sr).endings.find((e) => e.ending === 'fire')!;
    // All four states can reach it: A's root and x through y, as B expanded it.
    expect(fire.canReach).toBe(4);
    expect(fire.nights).toBe(2);
  });

  it('goes on from a night into the next 02:47 it reaches, which another night explored', () => {
    // Night A: its root → x, and x plays into a 03:33 whose next 02:47 is night B's root (an exit, by its full key). Night B: its root ends the game (fire).
    const [ra, x, rb] = ['a0', 'b1', 'd3'].map((c) => c.repeat(8));
    const full = (k: string) => `${k}${'e5'.repeat(8)}`;
    const sr = {
      ...run,
      nodes: [{ ...run.nodes[0]!, id: 0, key: full(ra!) }, { ...run.nodes[0]!, id: 1, key: full(rb!) }],
      edges: [],
      endings: new Map(),
      reach: [night([ra!, x!], [2, 2], [[0, -1], [0, 1], [1, -2]], [full(ra!), full(rb!)]), night([rb!], [2], [[0, -1], [0, -2]], [full(rb!), 'ending:fire'])],
    } as unknown as SearchResult;
    const st = endingStats(m, sr);
    const fire = st.endings.find((e) => e.ending === 'fire')!;
    expect(fire.canReach).toBe(3);
    expect(fire.nights).toBe(2);
    expect(st.graph.states).toBe(3);
  });

  it('goes on along an ending\'s witness, from every state on it, into what a night shows the state it reaches', () => {
    const [id, wit] = [...run.endings].sort((p, q) => p[1].path.length - q[1].path.length)[0]!;
    let s = run.nodes[0]!.state;
    const keys = [run.nodes[0]!.key];
    for (const a of wit.path.slice(0, -1)) {
      const r = step(m, s, a);
      s = r.state;
      keys.push(r.key);
    }
    // A night that expanded the witness's last state and found it one action from another ending.
    const other = CONTENT.endings.find((e) => e.id !== id)!.id;
    const sr = { ...run, nodes: [run.nodes[0]!], edges: [], endings: new Map([[id, wit]]), reach: [night([keys[keys.length - 1]!], [2], [[0, -1]], [`ending:${other}`])] } as unknown as SearchResult;
    const st = endingStats(m, sr).endings;
    const states = new Set(keys.map((k) => k.slice(0, 16))).size;
    expect(st.find((e) => e.ending === id)!.canReach).toBe(states);
    expect(st.find((e) => e.ending === other)!.canReach).toBe(states);
  });
});
