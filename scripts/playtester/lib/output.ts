/**
 * `spoilers/graph.json` (docs/PLAYTEST_PLAN.md §4.5, §4.9): the night graph, the scene graph, every
 * witness and a summary, built from a run's results. Deterministic: no timings, hostnames or thread
 * counts, every list sorted, every object written with sorted keys.
 */
import { createHash } from 'node:crypto';
import type { Content } from '../../../src/engine/types.ts';
import { label, type Model } from './actions.ts';
import { consoleAnomalies, type Analysis } from './analysis.ts';
import type { ChaseResult } from './chase.ts';
import type { IdleCycle } from './idle.ts';
import type { LemmaResult } from './lemmas.ts';
import type { SearchResult } from './search.ts';
import type { Universe } from './items.ts';

/** Bumped when the file's shape changes. */
export const SCHEMA = 1;

const prim = (x: unknown) => x === null || typeof x !== 'object';

/** JSON with sorted keys; arrays of plain values and small flat objects on one line, for readable diffs. */
export function stable(v: unknown, indent = ''): string {
  if (Array.isArray(v)) {
    if (v.every(prim)) return JSON.stringify(v);
    const inner = `${indent}  `;
    return `[\n${v.map((x) => inner + stable(x, inner)).join(',\n')}\n${indent}]`;
  }
  if (v && typeof v === 'object') {
    const o = v as Record<string, unknown>;
    const keys = Object.keys(o)
      .filter((k) => o[k] !== undefined)
      .sort();
    if (keys.length === 0) return '{}';
    const inner = `${indent}  `;
    const flat = keys.every((k) => prim(o[k]) || (Array.isArray(o[k]) && (o[k] as unknown[]).every(prim)));
    const line = `{${keys.map((k) => `${JSON.stringify(k)}: ${stable(o[k], inner)}`).join(', ')}}`;
    if (flat && line.length <= 160) return line;
    return `{\n${keys.map((k) => `${inner}${JSON.stringify(k)}: ${stable(o[k], inner)}`).join(',\n')}\n${indent}}`;
  }
  if (typeof v === 'number' && !Number.isFinite(v)) return 'null';
  return JSON.stringify(v) ?? 'null';
}

/** A hash of the content the run explored (functions, such as text params, are left out). */
export const contentHash = (content: Content): string => createHash('sha256').update(JSON.stringify(content)).digest('hex').slice(0, 16);

export interface RunInputs {
  model: Model;
  analysis: Analysis;
  universe: Universe;
  search: SearchResult;
  chase: ChaseResult;
  idle: IdleCycle;
  lemmas: Record<string, LemmaResult>;
  /** Every option that changes the results (never the thread count). */
  options: Record<string, number | boolean>;
  /** Witnesses replayed on the plain engine: which failed, and why. */
  verified: { paths: number; failures: string[] };
  /** The hints the run seeded from (they change the results too): the file, or why none; how many; the file's SHA-256 (first 16 digits). */
  hints?: { from: string; count: number; sha256: string | null };
}

export function buildGraph(r: RunInputs): Record<string, unknown> {
  const { search: sr, model: m, universe: u } = r;
  const content = m.content;
  const kindOf = (item: string) => item.slice(0, item.indexOf(':'));

  // The night graph, and which endings each night can reach along it.
  const toEnding = new Map<number, Set<string>>();
  for (const e of sr.edges) {
    if (typeof e.to !== 'string') continue;
    const s = toEnding.get(e.from) ?? new Set<string>();
    s.add(e.to.slice(7));
    toEnding.set(e.from, s);
  }
  const reaches = new Map<number, Set<string>>(sr.nodes.map((n) => [n.id, new Set(toEnding.get(n.id) ?? [])]));
  for (let changed = true; changed; ) {
    changed = false;
    for (const e of sr.edges) {
      if (typeof e.to === 'string') continue;
      const from = reaches.get(e.from)!;
      for (const x of reaches.get(e.to)!) {
        if (from.has(x)) continue;
        from.add(x);
        changed = true;
      }
    }
  }
  const nightGraph = {
    nodes: sr.nodes.map((n) => ({
      id: n.id,
      key: n.key,
      wave: n.wave,
      source: n.source,
      nights: n.nights,
      actions: n.path.length,
      loop: n.state.loop,
      act: n.state.act,
      explored: n.explored ? { exhaustive: n.explored.exhaustive, truncated: n.explored.truncated, expanded: n.explored.expanded, distinct: n.explored.distinct } : null,
      reaches: [...reaches.get(n.id)!].sort(),
    })),
    edges: sr.edges.map((e) => ({ from: e.from, to: e.to, actions: e.actions })),
  };

  // The scene graph: every scene, the endings, and each move seen between them (with how, and in which acts).
  const moves = new Map<string, { via: Set<string>; acts: Set<number> }>();
  for (const e of sr.sceneEdges) {
    const [from, to, via, act] = e.split('|') as [string, string, string, string];
    const k = `${from}|${to}`;
    const x = moves.get(k) ?? { via: new Set<string>(), acts: new Set<number>() };
    x.via.add(via);
    x.acts.add(Number(act));
    moves.set(k, x);
  }
  const sceneGraph = {
    nodes: [
      ...content.scenes.map((s) => ({ id: s.id, location: s.location, hub: !!s.hub, witnessed: sr.witnesses.has(`scene:${s.id}`) })),
      ...content.endings.map((e) => ({ id: `ending:${e.id}`, ending: true, witnessed: sr.endings.has(e.id) })),
    ],
    edges: [...moves]
      .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
      .map(([k, x]) => ({ from: k.split('|')[0], to: k.split('|')[1], via: [...x.via].sort(), acts: [...x.acts].sort() })),
  };

  // Coverage by kind.
  const byKind: Record<string, { total: number; witnessed: number }> = {};
  for (const item of u.items) {
    const k = kindOf(item);
    byKind[k] ??= { total: 0, witnessed: 0 };
    byKind[k].total++;
    if (sr.witnesses.has(item)) byKind[k].witnessed++;
  }
  const witnessed = u.items.filter((i) => sr.witnesses.has(i)).length;

  const witnesses: Record<string, unknown> = {};
  for (const item of [...sr.witnesses.keys()].sort()) {
    const w = sr.witnesses.get(item)!;
    witnesses[item] = { actions: w.path.length, nights: w.nights, path: w.path.map(label), ...(w.extra ? { extra: w.extra } : {}), ...(w.via ? { via: w.via } : {}) };
  }
  const endings: Record<string, unknown> = {};
  for (const e of content.endings) {
    const w = sr.endings.get(e.id);
    endings[e.id] = w ? { actions: w.path.length, nights: w.nights, path: w.path.map(label), nightsLeadingHere: nightGraph.nodes.filter((n) => n.reaches.includes(e.id)).length } : null;
  }

  const explored = sr.nodes.filter((n) => n.explored);
  return {
    schema: SCHEMA,
    content: contentHash(content),
    options: r.options,
    ...(r.hints ? { hints: r.hints } : {}),
    summary: {
      coverage: { items: u.items.length, witnessed, byKind, outside: u.outside },
      unwitnessed: r.chase.unfound.map((x) => ({ item: x.item, nearest: Number.isFinite(x.nearest) ? Math.round(x.nearest * 100) / 100 : null })),
      endings,
      nights: {
        distinct: sr.nodes.length,
        explored: explored.length,
        exhaustive: explored.filter((n) => n.explored!.exhaustive).length,
        expanded: explored.reduce((n, x) => n + x.explored!.expanded, 0),
        waves: sr.waves,
        stopped: sr.stopped,
      },
      goals: r.chase.rounds.map((x) => ({ tried: x.tried, found: x.found.length, witnessed: x.witnessed })),
      counters: sr.counters.map((k) => ({ name: k.name, ceiling: Number.isFinite(k.ceiling) ? k.ceiling : null, why: k.why, max: sr.counterMax[k.name] ?? null })),
      idle: {
        nights: r.idle.nights,
        repeats: r.idle.repeats,
        ending: r.idle.ending,
        stuck: r.idle.stuck,
        verdict: r.idle.repeats
          ? `loop has no bound: waiting every night out runs it on for ever, and the key closes the cycle (night ${r.idle.repeats.to}, loop ${r.idle.repeats.loopTo}, plays as night ${r.idle.repeats.from}, loop ${r.idle.repeats.loopFrom})`
          : r.idle.ending
            ? `waiting ends the game (${r.idle.ending})`
            : `waiting never repeats a key within ${r.idle.nights} nights: the counter ceilings stop the search`,
      },
      lemmas: Object.fromEntries(Object.entries(r.lemmas).map(([k, l]) => [k, { holds: l.holds, checked: l.checked.length, failures: l.failures }])),
      puzzleReduction: { holds: m.reduced, ...m.analysis.puzzleFacts, openers: m.analysis.puzzleFacts.openers.length, darkPuzzles: m.analysis.puzzleFacts.darkPuzzles.length },
      outsideFinds: {
        console: consoleAnomalies(content).map((x) => x.id),
        keys: content.anomalies.filter((a) => a.trigger.kind === 'keys').map((a) => a.id),
        readByPlay: r.analysis.reads.filter((x) => [...consoleAnomalies(content).map((c) => `anomaly:${c.id}`), ...content.anomalies.filter((a) => a.trigger.kind === 'keys').map((a) => `anomaly:${a.id}`)].includes(x.atom) && !['achievement.if', 'aside.if'].includes(x.site)).map((x) => `${x.atom} at ${x.site} (${x.owner})`),
      },
      findings: sr.findings.map((f) => ({ kind: f.kind, detail: f.detail, nights: f.nights, path: f.path.map(label) })),
      selfChecks: sr.selfChecks,
      verified: r.verified,
    },
    nightGraph,
    sceneGraph,
    witnesses,
  };
}
