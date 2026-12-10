/**
 * The playtester's search (scripts/playtester, docs/PLAYTEST_PLAN.md §4.5, §4.9): a small run is
 * deterministic, its witnesses replay on the plain engine, a goal search finds what it's sent for,
 * and waiting forever is reported as a cycle, not followed.
 */
import { createHash } from 'node:crypto';
import { beforeAll, describe, expect, it } from 'vitest';
import { CONTENT } from '../src/content/index.ts';
import { newGameState } from '../src/engine/engine.ts';
import { label, makeModel, start, step, type Action } from '../scripts/playtester/lib/actions.ts';
import { analyse } from '../scripts/playtester/lib/analysis.ts';
import { chase } from '../scripts/playtester/lib/chase.ts';
import { distance, enabling, endpoints, observeAlong, pursue } from '../scripts/playtester/lib/goal.ts';
import { idleCycle } from '../scripts/playtester/lib/idle.ts';
import { universe } from '../scripts/playtester/lib/items.ts';
import { sceneMoves } from '../scripts/playtester/lib/night.ts';
import { buildGraph, stable } from '../scripts/playtester/lib/output.ts';
import { replay, verifyWitnesses } from '../scripts/playtester/lib/replay.ts';
import { search, type SearchResult } from '../scripts/playtester/lib/search.ts';

const a = analyse(CONTENT);
const m = makeModel(CONTENT, a);
const ms = makeModel(CONTENT, a, true);
const OPTS = { budget: 8, nights: 2, perWave: 2, selfCheck: 1, seeds: true };

const digest = (r: SearchResult) =>
  createHash('sha256')
    .update(JSON.stringify([r.nodes.map((n) => [n.key, n.path.map(label), n.explored]), [...r.witnesses].map(([k, w]) => [k, w.path.map(label), w.extra ?? '']).sort(), r.edges, [...r.sceneEdges].sort(), r.findings]))
    .digest('hex');

let run: SearchResult;
beforeAll(async () => {
  run = await search(m, OPTS);
}, 60_000);

describe('playtester: a small search', () => {
  it('repeats exactly', async () => {
    const again = await search(m, OPTS);
    expect(digest(again)).toBe(digest(run));
  }, 60_000);

  it('reaches every ending through the routes, with no findings', () => {
    expect([...run.endings.keys()].sort()).toEqual(CONTENT.endings.map((e) => e.id).sort());
    expect(run.findings).toEqual([]);
    expect(run.nodes[0]!.source).toBe('start');
    expect(run.nodes.filter((n) => n.explored).length).toBe(OPTS.nights);
  });

  it('records witnesses that replay on the plain engine', () => {
    const v = verifyWitnesses(m, run.witnesses);
    expect(v.failures).toEqual([]);
    expect(v.paths).toBeGreaterThan(0);
    for (const [id, w] of run.endings) expect(replay(m, w.path).state.ending).toBe(id);
  }, 60_000);

  it('fails a witness whose path doesn\'t show its item', () => {
    const wait = (n: number): Action[] => [{ t: 'wait', n }];
    const bogus = new Map<string, { path: Action[]; extra?: string }>([
      ['text:ending.perfect.her', { path: wait(1) }],
      ['lightsout:lo.dark.nopower', { path: wait(5) }],
      ['anomaly:cmd.sudo', { path: [], extra: 'console:cmd.sudo' }],
      ['scene:roof.hub', { path: wait(1) }],
      ['nb:nb.squiddy', { path: wait(5) }],
      ['achievement:writingup', { path: wait(10) }],
      ['event:ev.keeps', { path: wait(10) }],
      ['phantom:ph.tea', { path: wait(10) }],
      ['choice:nmr.run.late', { path: [] }],
      ['act:2', { path: [] }],
      ['ending:perfect', { path: [] }],
      ['puzzle:tlc:solved', { path: wait(1) }],
    ]);
    const v = verifyWitnesses(m, bogus);
    expect(v.failures.map((f) => f.slice(0, f.indexOf(': ')))).toEqual([...bogus.keys()].sort());
  });

  it('labels a move by the action that made it, and only 03:33\'s own as 03:33', () => {
    let s = run.nodes[0]!.state;
    for (let gap = 45 - s.minute; gap > 0; gap = 45 - s.minute) s = step(m, s, { t: 'wait', n: gap >= 10 ? 10 : gap >= 5 ? 5 : 1 }).state;
    const r = step(m, s, { t: 'go', to: 'synth' });
    expect(r.obs.nightEnded).toBe(true);
    expect(sceneMoves(s, { t: 'go', to: 'synth' }, r).map((e) => e.split('|').slice(0, 3).join('|'))).toEqual([`${s.scene}|synth.hub|walk`, `synth.hub|${r.state.scene}|03:33`]);
    // 03:33 only ever takes you back to the start, or to an ending.
    const home = CONTENT.locations.find((l) => l.id === CONTENT.start.location)!;
    const back = new Set([home.hub, ...(home.entry ?? []).map((e) => e.scene)]);
    for (const e of run.sceneEdges) {
      const [, to, via] = e.split('|');
      if (via === '03:33') expect(back.has(to!) || to!.startsWith('ending:'), e).toBe(true);
    }
  });

  it('links each route night by night to its ending', () => {
    for (const e of CONTENT.endings) expect(run.edges.some((x) => x.to === `ending:${e.id}`), e.id).toBe(true);
  });
});

describe('playtester: goal searches', () => {
  it('know a way to every ending, and no item comes free', () => {
    for (const e of CONTENT.endings) expect(enabling(CONTENT, a, `ending:${e.id}`), e.id).not.toBeNull();
    // A hub's text needs the hub: one walk from another hub, more from a room's corner.
    const first = run.nodes[0]!.state;
    const nmr = enabling(CONTENT, a, 'text:nmr.hub.act1');
    expect(distance(CONTENT, a, nmr, first)).toBe(0);
    expect(distance(CONTENT, a, nmr, { ...first, scene: 'office.around' })).toBeGreaterThan(0);
    // An epilogue needs its ending.
    expect(distance(CONTENT, a, enabling(CONTENT, a, 'text:ending.infinite.1'), first)).toBeGreaterThan(0);
  });

  it('find an item the waves missed, by a path that shows it', () => {
    const first = run.nodes[0]!.state;
    const starts = [...run.nodes.map((n) => ({ state: n.state, path: n.path })), ...endpoints(ms, first, [...run.witnesses.values()].map((w) => w.path))];
    // Thirteen nights in: only a goal search that can wait whole nights out gets there.
    const item = 'achievement:writingup';
    expect(run.witnesses.has(item)).toBe(false);
    const g = pursue(ms, item, first, starts, { budget: 500, candidates: 2 });
    expect(g.found).toBe(true);
    expect(observeAlong(ms, first, g.path!).seen.some((s) => s.item === item && s.upTo === g.path!.length)).toBe(true);
  }, 60_000);

  it('add what they find to the run, and the result builds a graph', async () => {
    const r = await search(m, OPTS);
    const u = universe(CONTENT);
    const before = r.witnesses.size;
    const ch = await chase(ms, r, u.items, { budget: 300, candidates: 1, rounds: 1 });
    expect(r.witnesses.size).toBeGreaterThan(before);
    expect(ch.rounds[0]!.found.length).toBeGreaterThan(0);
    const graph = buildGraph({
      model: m,
      analysis: a,
      universe: u,
      search: r,
      chase: ch,
      idle: idleCycle(m, r.nodes[0]!.state),
      lemmas: {},
      options: OPTS,
      verified: { paths: 0, failures: [] },
    });
    expect(Object.keys(graph).sort()).toEqual(['content', 'nightGraph', 'options', 'sceneGraph', 'schema', 'summary', 'witnesses']);
    // The map's input is connected: every scene and ending reached has a move into it (but the start, where a new game begins).
    const sg = graph.sceneGraph as { nodes: Array<{ id: string; witnessed: boolean }>; edges: Array<{ to: string }> };
    const into = new Set(sg.edges.map((e) => e.to));
    const startScene = r.nodes[0]!.state.scene;
    const stranded = sg.nodes.filter((n) => n.witnessed && n.id !== startScene && !into.has(n.id)).map((n) => n.id);
    expect(stranded).toEqual([]);
    for (const e of CONTENT.endings) expect(into.has(`ending:${e.id}`), e.id).toBe(true);
    expect(JSON.parse(stable(graph))).toEqual(JSON.parse(JSON.stringify(graph, (_, v) => (typeof v === 'number' && !Number.isFinite(v) ? null : v))));
  }, 120_000);
});

describe('playtester: the idle player (§4.4)', () => {
  it('waits for ever, and the key closes the cycle after the loop period', () => {
    const first = start(m, () => newGameState(m.observing, [], {}));
    const idle = idleCycle(m, first.state);
    expect(idle.repeats).not.toBeNull();
    expect(idle.repeats!.loopTo - idle.repeats!.loopFrom).toBe(a.thresholds.loopCycle);
    expect(idle.repeats!.loopFrom).toBeLessThanOrEqual(a.thresholds.loopCap + a.thresholds.loopsInActCap);
  });
  it('never repeats under the strict key, which keeps the loop', () => {
    const first = start(ms, () => newGameState(ms.observing, [], {}));
    expect(idleCycle(ms, first.state, 20).repeats).toBeNull();
  });
});
