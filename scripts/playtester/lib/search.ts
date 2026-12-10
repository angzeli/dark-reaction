/**
 * The explorer (docs/PLAYTEST_PLAN.md §4.5): nights in waves.
 *
 * Wave 0 holds the 02:47 of a new game and of every night the scripted routes pass through. Each
 * wave explores its nights (`night.ts`), each against the items known when the wave began, and merges
 * them in a fixed order. Each 02:47 state met is scored when it is first met by the persistent facts it
 * holds that no 02:47 met before it held; the next wave takes the unexplored nights with the highest
 * score, then fewest actions, then fewest nights, then key. The run stops when no new night is left or
 * the night budget is spent. Every result is a pure function of the content, the seeds and the budgets.
 */
import { newGameState, type Found } from '../../../src/engine/engine.ts';
import type { GameState } from '../../../src/engine/types.ts';
import { ROUTES, type RouteStep } from '../../../src/content/routes.ts';
import { actionsOf, label, puzzleContext, start, stateShows, step, type Action, type Model, type StepResult } from './actions.ts';
import { addCounts, emptyCounts, type AuditCounts } from './audit.ts';
import { canonical, counters, keyOf, type Counter } from './key.ts';
import { compareStates, exploreNight, sceneMoves, transitionItems, type Finding, type NightOutput, type Witness } from './night.ts';
import { paraId, renderProblem } from './parity.ts';
import { reducedResults } from './puzzles.ts';

export interface SearchOptions {
  /** States expanded per minute in each night. */
  budget: number;
  /** Nights explored in all. */
  nights: number;
  /** Nights per wave. */
  perWave: number;
  /** Self-check cases per scene per night (0: off). */
  selfCheck: number;
  /** Start from the routes' nights as well as a new game. */
  seeds: boolean;
  /** Explore a wave's nights in worker threads (results are merged in the same order either way). */
  explore?: (nights: Array<{ id: number; state: GameState; key: string; check: string }>, known: ReadonlySet<string>) => Promise<NightOutput[]>;
  /** New game+: anomalies seeded from the gallery. */
  found?: Found;
  /** Every edge each night expanded, as it is merged (`--full-graph`); the lines are not kept. */
  onGraph?: (night: number, lines: readonly string[]) => void;
  /** Hand-built lines of action labels, seeded like the routes (`spoilers/hints.json`). */
  hints?: ReadonlyArray<{ for: readonly string[]; reads?: readonly unknown[]; path: readonly string[] }>;
}

/** How a hint replayed: where it stopped, if it did, and which of the items it is for it no longer shows. */
export interface HintCheck {
  index: number;
  broken?: { at: number; label: string };
  missing: string[];
}

export interface NightNode {
  id: number;
  key: string;
  check: string;
  state: GameState;
  /** From a new game. */
  path: Action[];
  nights: number;
  wave: number;
  /** Persistent facts this 02:47 held that no earlier one did. */
  novelty: number;
  /** Where it came from: `start`, `route:<ending>` or `night:<id>`. */
  source: string;
  explored?: {
    exhaustive: boolean;
    truncated: number[];
    expanded: number;
    distinct: number;
  };
}

export interface FullWitness extends Witness {
  nights: number;
  /** Where the witness came from: `start`, `route:<ending>`, `hint:<n>`, `night:<id>` (a wave) or `goal` (a goal search). */
  via?: string;
}

export interface SearchResult {
  nodes: NightNode[];
  /** Night edges: from a 02:47 to the next, or to an ending, with the actions the shortest found took. */
  edges: Array<{ from: number; to: number | string; actions: number }>;
  endings: Map<string, FullWitness>;
  witnesses: Map<string, FullWitness>;
  findings: Array<Finding & { nights: number }>;
  sceneEdges: Set<string>;
  counterMax: Record<string, number>;
  counters: Counter[];
  selfChecks: number;
  waves: number;
  stopped: 'no nights left' | 'night budget spent';
  hints: HintCheck[];
  /** The condition audit over every night explored (`audit.ts`). */
  audit: AuditCounts;
  /** Every distinct paragraph put on screen in the explored nights (`parity.ts` paraId). */
  paragraphs: Set<string>;
  /** Paragraphs that render wrongly, each with the shortest path found that shows it. */
  renderFails: Map<string, { problem: string; path: Action[]; nights: number }>;
  /** Per explored night: its explored graph, for what each state can still reach (merged by key in `findings.ts`), and the states one action from each ending (`night.ts`). */
  reach: Array<{ night: number; reach: NightOutput['reach']; oneAway: NightOutput['oneAway'] }>;
}

/** Night edges in a fixed order, independent of locale: by night, then later nights (by id), then endings (by id). */
export function edgeOrder(a: { from: number; to: number | string }, b: { from: number; to: number | string }): number {
  if (a.from !== b.from) return a.from - b.from;
  if (typeof a.to === 'number' && typeof b.to === 'number') return a.to - b.to;
  if (typeof a.to === 'number') return -1;
  if (typeof b.to === 'number') return 1;
  return a.to < b.to ? -1 : a.to > b.to ? 1 : 0;
}

/** Is witness `a` better than `b`? Fewer actions, then fewer nights, then action labels in order (§4.5, D4). */
export function better(a: { path: readonly Action[]; nights: number }, b: { path: readonly Action[]; nights: number }): boolean {
  if (a.path.length !== b.path.length) return a.path.length < b.path.length;
  if (a.nights !== b.nights) return a.nights < b.nights;
  for (let i = 0; i < a.path.length; i++) {
    const x = label(a.path[i]!);
    const y = label(b.path[i]!);
    if (x !== y) return x < y;
  }
  return false;
}

/** The persistent facts of a 02:47 state, for novelty between nights. */
function persistentFacts(m: Model, s: GameState): string[] {
  const c = canonical(m.analysis, s, m.strict) as unknown[];
  // canonical(): 0 loop, 1 loop mod, 2 loops in act, 4 act, 9 flags, 11 known, 12 solved, 16 fudges, 17 fudged ever, 18 fragments, 19 obsession, 27 anomalies.
  const out = [`loop:${c[0]}`, `loopsInAct:${c[2]}`, `act:${c[4]}`, `fudgedEver:${c[17]}`, `obsession:${c[19]}`];
  for (const [i, name] of [
    [9, 'flag'],
    [11, 'know'],
    [12, 'solved'],
    [16, 'fudge'],
    [18, 'fragment'],
    [27, 'anomaly'],
  ] as const) {
    for (const id of c[i] as string[]) out.push(`${name}:${id}`);
  }
  return out;
}

/** What playing a fixed line of actions through the tool's own model met: its nights' 02:47 states, its ending, and what it showed. */
export interface Played {
  nights: Array<{ result: StepResult; path: Action[] }>;
  ending?: { ending: string; path: Action[] };
  witnesses: Witness[];
  sceneEdges: string[];
  /** Where a line of labels stopped, if one wasn't on offer (`labelNights`). */
  broken?: { at: number; label: string };
}

/** A player that takes actions one by one from `first`, recording as `routeNights` and `labelNights` need. */
function player(m: Model, first: StepResult) {
  let r = first;
  const path: Action[] = [];
  const out: Played = { nights: [], witnesses: [], sceneEdges: [] };
  /** What a state shows besides its text: the choices on offer and the asides beside its entries. */
  const shows = () => {
    const sh = stateShows(m, r.state);
    for (const id of sh.offered) out.witnesses.push({ item: `choice:${id}`, path: [...path] });
    for (const key of sh.asides) out.witnesses.push({ item: `aside:${key}`, path: [...path] });
  };
  const take = (a: Action) => {
    const loop = r.state.loop;
    const from = r.state;
    shows();
    r = step(m, r.state, a);
    path.push(a);
    out.sceneEdges.push(...sceneMoves(from, a, r));
    for (const item of [...transitionItems(r.obs), `act:${r.state.act}`]) out.witnesses.push({ item, path: [...path] });
    if (r.state.loop !== loop && !r.state.ending) out.nights.push({ result: r, path: [...path] });
  };
  const done = (): Played => {
    // The line's last state shows things too.
    shows();
    return r.state.ending ? { ...out, ending: { ending: r.state.ending, path } } : out;
  };
  return { take, done, get state() { return r.state; } };
}

/** Play a scripted route through the tool's own model (§4.5 Seeds): its nights' 02:47 states and its ending, with paths. */
export function routeNights(m: Model, steps: readonly RouteStep[], first: StepResult): Played {
  const p = player(m, first);
  const until = (minute: number) => {
    const loop = p.state.loop;
    for (let guard = 0; p.state.loop === loop && p.state.minute < minute && !p.state.ending && !p.state.puzzle; guard++) {
      if (guard > 200) throw new Error(`route: waiting never reached minute ${minute}`);
      if (!actionsOf(m, p.state).some((a) => a.t === 'wait')) {
        p.take({ t: 'back' });
        continue;
      }
      const gap = minute - p.state.minute;
      p.take({ t: 'wait', n: gap >= 10 ? 10 : gap >= 5 ? 5 : 1 });
    }
  };
  for (const st of steps) {
    if (p.state.ending) break;
    if ('do' in st) p.take(st.do === 'meta:back' ? { t: 'back' } : { t: 'c', id: st.do });
    else if ('go' in st) p.take({ t: 'go', to: st.go });
    else if ('wait' in st) p.take({ t: 'wait', n: st.wait });
    else if ('until' in st) until(st.until);
    else if ('night' in st) until(46);
    else if ('correct' in st) p.take({ t: 'strike', id: st.correct });
    else if ('solve' in st || 'fail' in st) {
      const ctx = puzzleContext(p.state);
      const id = p.state.puzzle!;
      // Any result the opening can really report will do as a seed: the quickest solve, or leaving at once.
      const results = reducedResults(id, ctx);
      const ending = 'fail' in st ? results[0]! : (results.find((e) => e.kind === 'solved') ?? null);
      if (!ending) throw new Error(`route: ${id} can't be solved here`);
      p.take({ t: 'pz', ending });
    }
  }
  return p.done();
}

/**
 * Play a line of action labels (`spoilers/hints.json`) through the tool's own model. Each label must be
 * on offer where it is taken: a puzzle result by its label, which names its kind and minutes, among the
 * results the opening can really report. A label not on offer stops the line, and says where.
 */
export function labelNights(m: Model, labels: readonly string[], first: StepResult): Played {
  const p = player(m, first);
  for (const [i, l] of labels.entries()) {
    const a = actionsOf(m, p.state).find((x) => label(x) === l);
    if (!a) return { ...p.done(), broken: { at: i, label: l } };
    p.take(a);
  }
  return p.done();
}

export async function search(m: Model, opts: SearchOptions): Promise<SearchResult> {
  const ks = counters(m.analysis, m.content.obsession);
  const first = start(m, () => newGameState(m.observing, [], opts.found ?? {}));
  const nodes: NightNode[] = [];
  const byKey = new Map<string, NightNode>();
  const edges = new Map<string, { from: number; to: number | string; actions: number }>();
  const endings = new Map<string, FullWitness>();
  const witnesses = new Map<string, FullWitness>();
  const findings: Array<Finding & { nights: number }> = [];
  const sceneEdges = new Set<string>();
  const counterMax: Record<string, number> = {};
  const factsSeen = new Set<string>();
  let selfChecks = 0;
  const audit = emptyCounts(m.sites);
  // The first screen's paragraphs, rendered like every other paragraph shown.
  const paragraphs = new Set<string>(first.obs.paras?.map(paraId) ?? []);
  const renderFails: SearchResult['renderFails'] = new Map();
  for (const id of [...paragraphs].sort()) {
    const problem = renderProblem(id);
    if (problem) renderFails.set(id, { problem, path: [], nights: 0 });
  }
  const reach: SearchResult['reach'] = [];

  // A witness's `nights` is provisional until the end (a route counts the 03:33s it passed, a wave's
  // ending its night too), so a tie in actions is settled on the 03:33s each path really passes.
  const exactNights = new WeakMap<object, number>();
  const nightsExact = (w: { path: readonly Action[] }) => {
    let k = exactNights.get(w);
    if (k === undefined) exactNights.set(w, (k = nightsOf(w.path, first.state, m)));
    return k;
  };
  const prefer = (w: { path: readonly Action[]; nights: number }, was: { path: readonly Action[]; nights: number } | undefined): boolean =>
    !was || (w.path.length !== was.path.length ? w.path.length < was.path.length : better({ path: w.path, nights: nightsExact(w) }, { path: was.path, nights: nightsExact(was) }));
  const offer = (w: FullWitness) => {
    const was = witnesses.get(w.item);
    if (prefer(w, was)) witnesses.set(w.item, w);
  };
  const checkedAt = new Map<string, number>();
  const addNight = (key: string, check: string, state: GameState, path: Action[], nights: number, wave: number, source: string): NightNode => {
    const was = byKey.get(key);
    if (was) {
      if (was.check !== check) findings.push({ kind: 'hash-mismatch', detail: `two checks for one key at 02:47 (${key})`, path, nights });
      // The self-check where the key folds the loop (§4.3): two 02:47s merged from different nights must play alike.
      const n = checkedAt.get(key) ?? 0;
      if (opts.selfCheck > 0 && n < opts.selfCheck && keyOf(m.analysis, state, true) !== keyOf(m.analysis, was.state, true)) {
        checkedAt.set(key, n + 1);
        selfChecks++;
        const problem = compareStates(m, state, was.state);
        if (problem) findings.push({ kind: 'key-self-check', detail: `at 02:47: ${problem}`, path, nights });
      }
      if (!was.explored && better({ path, nights }, was)) Object.assign(was, { path, nights, source });
      return was;
    }
    const facts = persistentFacts(m, state);
    const novelty = facts.filter((f) => !factsSeen.has(f)).length;
    for (const f of facts) factsSeen.add(f);
    const node: NightNode = { id: nodes.length, key, check, state, path, nights, wave, novelty, source };
    nodes.push(node);
    byKey.set(key, node);
    return node;
  };

  // What a new game shows before any action.
  for (const item of transitionItems(first.obs)) offer({ item, path: [], nights: 0, via: 'start' });
  addNight(first.key, first.check, first.state, [], 0, 0, 'start');
  const link = (from: number, to: number | string, actions: number) => {
    const k = `${from}|${to}`;
    if (!edges.has(k) || edges.get(k)!.actions > actions) edges.set(k, { from, to, actions });
  };
  /** A fixed line's witnesses, scene moves and nights join the run like any others: night to night, the last to its ending. */
  const seed = (r: Played, source: string) => {
    for (const w of r.witnesses) offer({ ...w, nights: 0, via: source });
    for (const e of r.sceneEdges) sceneEdges.add(e);
    let prev = 0;
    let prevAt = 0;
    r.nights.forEach((n, i) => {
      // (nights here counts the 03:33s passed: the n-th night's 02:47 follows n of them.)
      const node = addNight(n.result.key, n.result.check, n.result.state, n.path, i + 1, 0, source);
      link(prev, node.id, n.path.length - prevAt);
      prev = node.id;
      prevAt = n.path.length;
    });
    if (r.ending) {
      const w = { item: `ending:${r.ending.ending}`, path: r.ending.path, nights: r.nights.length, via: source };
      if (prefer(w, endings.get(r.ending.ending))) endings.set(r.ending.ending, w);
      link(prev, `ending:${r.ending.ending}`, r.ending.path.length - prevAt);
    }
  };
  if (opts.seeds) {
    for (const [ending, route] of Object.entries(ROUTES)) if (route) seed(routeNights(m, route.steps, first), `route:${ending}`);
  }
  // Hints (spoilers/hints.json): each must replay, and still show what it is for.
  const hints: HintCheck[] = [];
  for (const [i, h] of (opts.hints ?? []).entries()) {
    const r = labelNights(m, h.path, first);
    const shown = new Set(r.witnesses.map((w) => w.item));
    if (r.ending) shown.add(`ending:${r.ending.ending}`);
    hints.push({ index: i, ...(r.broken ? { broken: r.broken } : {}), missing: h.for.filter((item) => !shown.has(item)) });
    seed(r, `hint:${i}`);
  }

  const explore =
    opts.explore ??
    (async (batch: Array<{ id: number; state: GameState; key: string; check: string }>, known: ReadonlySet<string>) =>
      batch.map((n) => exploreNight(m, { root: n.state, rootKey: n.key, rootCheck: n.check, budget: opts.budget, known, counters: ks, selfCheck: opts.selfCheck, graph: !!opts.onGraph })));

  let explored = 0;
  let wave = 0;
  let stopped: SearchResult['stopped'];
  for (;;) {
    const queue = nodes
      .filter((n) => !n.explored)
      .sort((a, b) => b.novelty - a.novelty || a.path.length - b.path.length || a.nights - b.nights || (a.key < b.key ? -1 : 1))
      .slice(0, Math.min(opts.perWave, opts.nights - explored));
    if (queue.length === 0) {
      stopped = explored >= opts.nights && nodes.some((n) => !n.explored) ? 'night budget spent' : 'no nights left';
      break;
    }
    const known = new Set(witnesses.keys());
    const results = await explore(
      queue.map((n) => ({ id: n.id, state: n.state, key: n.key, check: n.check })),
      known,
    );
    queue.forEach((night, i) => {
      const out = results[i]!;
      if (out.graph) opts.onGraph?.(night.id, out.graph);
      night.explored = { exhaustive: out.exhaustive, truncated: out.truncated, expanded: out.expanded, distinct: out.distinct };
      explored++;
      selfChecks += out.selfChecks;
      for (const [k, v] of Object.entries(out.counterMax)) counterMax[k] = Math.max(counterMax[k] ?? -Infinity, v);
      for (const e of out.sceneEdges) sceneEdges.add(e);
      for (const w of out.witnesses) offer({ ...w, path: [...night.path, ...w.path], nights: night.nights, via: `night:${night.id}` });
      for (const f of out.findings) findings.push({ ...f, path: [...night.path, ...f.path], nights: night.nights });
      addCounts(audit, out.audit);
      for (const p of out.paragraphs) paragraphs.add(p);
      for (const f of out.renderFails) {
        const w = { problem: f.problem, path: [...night.path, ...f.path], nights: night.nights };
        if (prefer(w, renderFails.get(f.para))) renderFails.set(f.para, w);
      }
      reach.push({ night: night.id, reach: out.reach, oneAway: out.oneAway });
      for (const o of out.outcomes) {
        const next = addNight(o.key, o.check, o.state, [...night.path, ...o.path], night.nights + 1, wave + 1, `night:${night.id}`);
        link(night.id, next.id, o.path.length);
      }
      for (const e of out.endings) {
        const w = { item: `ending:${e.ending}`, path: [...night.path, ...e.path], nights: night.nights + 1, via: `night:${night.id}` };
        if (prefer(w, endings.get(e.ending))) endings.set(e.ending, w);
        link(night.id, `ending:${e.ending}`, e.path.length);
      }
    });
    wave++;
  }

  // Witnesses inside a night count that night as one of theirs.
  for (const w of witnesses.values()) w.nights = nightsOf(w.path, first.state, m);
  for (const [id, w] of endings) {
    endings.set(id, { ...w, nights: nightsOf(w.path, first.state, m) });
    const was = witnesses.get(w.item);
    if (!was || better(endings.get(id)!, was)) witnesses.set(w.item, endings.get(id)!);
  }
  return {
    nodes,
    edges: [...edges.values()].sort(edgeOrder),
    endings,
    witnesses,
    findings,
    sceneEdges,
    counterMax,
    counters: ks,
    selfChecks,
    waves: wave,
    stopped,
    hints,
    audit,
    paragraphs,
    renderFails,
    reach,
  };
}

/** The 03:33s a path passes, counted by replaying it through the model. */
function nightsOf(path: readonly Action[], from: GameState, m: Model): number {
  let s = from;
  let n = 0;
  for (const a of path) {
    const r = step(m, s, a);
    if (r.state.loop !== s.loop) n++;
    s = r.state;
  }
  return n;
}

/**
 * Add the nights a path passes through to the night graph (as unexplored nodes, if new) and link them
 * in order, the last to an ending if the path ends the game. For paths found after the waves (goal
 * searches): `m` must be the search's own model, so the keys match.
 */
export function linkPath(m: Model, sr: SearchResult, path: readonly Action[], source: string): void {
  const byKey = new Map(sr.nodes.map((n) => [n.key, n]));
  const at = new Map(sr.edges.map((e, i) => [`${e.from}|${e.to}`, i]));
  const link = (from: number, to: number | string, actions: number) => {
    const i = at.get(`${from}|${to}`);
    if (i === undefined) {
      sr.edges.push({ from, to, actions });
      at.set(`${from}|${to}`, sr.edges.length - 1);
    } else if (sr.edges[i]!.actions > actions) sr.edges[i]!.actions = actions;
  };
  let s = sr.nodes[0]!.state;
  let prev = 0;
  let prevAt = 0;
  let nights = 0;
  path.forEach((a, i) => {
    const r = step(m, s, a);
    if (r.state.ending) link(prev, `ending:${r.state.ending}`, i + 1 - prevAt);
    else if (r.state.loop !== s.loop) {
      nights++;
      let node = byKey.get(r.key);
      if (!node) {
        node = { id: sr.nodes.length, key: r.key, check: r.check, state: r.state, path: path.slice(0, i + 1), nights, wave: sr.waves, novelty: 0, source };
        sr.nodes.push(node);
        byKey.set(r.key, node);
      }
      link(prev, node.id, i + 1 - prevAt);
      prev = node.id;
      prevAt = i + 1;
    }
    s = r.state;
  });
  sr.edges.sort(edgeOrder);
}
