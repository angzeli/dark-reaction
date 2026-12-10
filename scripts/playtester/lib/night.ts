/**
 * One night, explored (docs/PLAYTEST_PLAN.md §4.5).
 *
 * From a 02:47 state, every state of the night is searched minute by minute: a minute is finished,
 * zero-minute moves included, before the next one starts. Within a minute, states are taken in a
 * fixed order: first those whose step showed something this night hadn't (and the run hadn't, as of
 * the wave), then fewest actions, then key. Each minute expands at most `budget` states; past that the
 * night is marked not exhaustive. The night ends at the next 02:47 states and the endings it reaches.
 *
 * Pure: the result is a function of the content, the root, the budget and the items already known.
 * Paths are lists of actions from the root.
 */
import type { GameState } from '../../../src/engine/types.ts';
import { actionsOf, label, outsideFind, stateShows, step, type Action, type Model, type Observed } from './actions.ts';
import { AUDIT, emptyCounts, type AuditCounts } from './audit.ts';
import { keyOf, type Counter } from './key.ts';
import { paraId, renderProblem } from './parity.ts';

export interface NightInput {
  root: GameState;
  rootKey: string;
  rootCheck: string;
  /** States expanded per minute, at most. */
  budget: number;
  /** Items witnessed before this night's wave: novelty is judged against these and the night's own. */
  known: ReadonlySet<string>;
  counters: readonly Counter[];
  /** Self-check cases per scene (0: off): two states with one key, but different strict keys, must play alike (§4.3). */
  selfCheck: number;
  /** Also return every edge expanded (`--full-graph`). */
  graph?: boolean;
}

export interface Witness {
  item: string;
  path: Action[];
  /** Something the UI does at the end of the path, outside the engine's actions (the console's hidden commands). */
  extra?: string;
}

export interface Finding {
  kind: 'dead-end' | 'unbounded-counter' | 'stuck-wait' | 'key-self-check' | 'hash-mismatch' | 'engine-error';
  detail: string;
  path: Action[];
}

export interface NightOutput {
  exhaustive: boolean;
  /** Minutes where the budget ran out. */
  truncated: number[];
  expanded: number;
  /** Distinct states met this night (by key). */
  distinct: number;
  /** The next 02:47 states reached, each with its shortest path from the root found. */
  outcomes: Array<{ key: string; check: string; state: GameState; path: Action[] }>;
  /** Each ending reached, with its shortest path found. */
  endings: Array<{ ending: string; path: Action[] }>;
  /** Each item observed, with its shortest witness found. */
  witnesses: Witness[];
  findings: Finding[];
  /** Moves between scenes: `from|to|via|act`. */
  sceneEdges: string[];
  /** The largest value each counter reached. */
  counterMax: Record<string, number>;
  selfChecks: number;
  /** With `graph`: every edge expanded, `from action to` (keys; `to` may be `ending:<id>`), in expansion order. */
  graph?: string[];
  /**
   * This night's explored graph, for what each state can still reach (§5, D3), merged with every other
   * night's by key in `findings.ts` (endingStats). Node `i`'s key is `keys[2i]`, `keys[2i + 1]` (the
   * first 16 hex digits, as two 32-bit words); `kind[i]` is 2 if it was expanded, 1 if it was only met,
   * 0 if it has no state of its own (a path's end at an ending or a 02:47, never an edge's end). Edge `j`
   * goes from node `from[j]` to node `to[j]`, or, if `to[j]` < 0, to exit `-1 - to[j]`: an ending
   * (`ending:<id>`) or a 02:47 state (its full key). `edges` counts the moves.
   */
  reach: { exits: string[]; keys: Uint32Array; kind: Uint8Array; from: Int32Array; to: Int32Array; edges: number };
  /** For each ending: the expanded states one action from it (key prefixes, sorted). */
  oneAway: Record<string, string[]>;
  /** The condition audit's counts for this night (`audit.ts`). */
  audit: AuditCounts;
  /** Every distinct paragraph shown this night (`parity.ts` paraId), sorted. */
  paragraphs: string[];
  /** Paragraphs that render wrongly in either language, each with the first path found that shows it. */
  renderFails: Array<{ para: string; problem: string; path: Action[] }>;
}

/** Problems rendering a paragraph, cached per thread: a pure function of the paragraph. */
const rendered = new Map<string, string | null>();
const renderOnce = (id: string): string | null => {
  if (!rendered.has(id)) rendered.set(id, renderProblem(id));
  return rendered.get(id)!;
};

/** The items a step shows (§5's vocabulary). */
export function transitionItems(o: Observed): string[] {
  const out: string[] = [];
  for (const k of o.texts) out.push(`text:${k}`);
  for (const e of o.events) out.push(`event:${e}`);
  for (const n of o.learnt) out.push(`nb:${n}`);
  for (const a of o.found) out.push(`anomaly:${a}`);
  for (const a of o.earned) out.push(`achievement:${a}`);
  for (const r of o.rules) out.push(`lightsout:${r}`);
  for (const p of o.phantoms) out.push(`phantom:${p}`);
  for (const s of o.scenes) out.push(`scene:${s}`);
  if (o.puzzle) out.push(`puzzle:${o.puzzle}`);
  if (o.ending) out.push(`ending:${o.ending}`);
  return out;
}

interface Cand {
  node: number;
  novelty: number;
  depth: number;
  key: string;
  state: GameState;
}

/** A binary heap: most novel first, then fewest actions, then key. */
class Heap {
  private a: Cand[] = [];
  get size(): number {
    return this.a.length;
  }
  private static before(x: Cand, y: Cand): boolean {
    return x.novelty !== y.novelty ? x.novelty > y.novelty : x.depth !== y.depth ? x.depth < y.depth : x.key < y.key;
  }
  push(c: Cand): void {
    const a = this.a;
    a.push(c);
    for (let i = a.length - 1; i > 0; ) {
      const p = (i - 1) >> 1;
      if (!Heap.before(a[i]!, a[p]!)) break;
      [a[i], a[p]] = [a[p]!, a[i]!];
      i = p;
    }
  }
  pop(): Cand | undefined {
    const a = this.a;
    const top = a[0];
    const last = a.pop();
    if (a.length && last) {
      a[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1;
        const r = l + 1;
        let m = i;
        if (l < a.length && Heap.before(a[l]!, a[m]!)) m = l;
        if (r < a.length && Heap.before(a[r]!, a[m]!)) m = r;
        if (m === i) break;
        [a[i], a[m]] = [a[m]!, a[i]!];
        i = m;
      }
    }
    return top;
  }
}

/** How an action moves you: a choice by its id, otherwise `back`, `walk`, `puzzle`, `wait` or `strike`. */
const viaOf = (a: Action): string => (a.t === 'c' ? a.id : a.t === 'back' ? 'back' : a.t === 'go' ? 'walk' : a.t === 'pz' ? 'puzzle' : a.t);

/**
 * The scene-graph edges a step makes (`from|to|via|act`), including one into an ending. A move made
 * after the night reset is 03:33's, and so is an ending that came with the end of the night; every
 * other move is the action's own, even when the same step then runs into 03:33.
 */
export function sceneMoves(s: GameState, a: Action, r: { state: GameState; obs: Observed }): string[] {
  const out: string[] = [];
  let from = s.scene;
  r.obs.scenes.forEach((to, i) => {
    out.push(`${from}|${to}|${r.obs.resetAt !== undefined && i >= r.obs.resetAt ? '03:33' : viaOf(a)}|${s.act}`);
    from = to;
  });
  if (r.state.ending) out.push(`${from}|ending:${r.state.ending}|${r.obs.nightEnded ? '03:33' : viaOf(a)}|${s.act}`);
  return out;
}

export function exploreNight(m: Model, input: NightInput): NightOutput {
  // The night's search tree: a node per distinct key, with its parent and the action from it.
  const parent: number[] = [-1];
  const via: Array<Action | null> = [null];
  const depth: number[] = [0];
  const expandedFlag: boolean[] = [false];
  const pathTo = (n: number, extra?: Action): Action[] => {
    const out: Action[] = extra ? [extra] : [];
    for (let i = n; i > 0; i = parent[i]!) out.push(via[i]!);
    return out.reverse();
  };
  const addNode = (p: number, a: Action): number => {
    parent.push(p);
    via.push(a);
    depth.push(depth[p]! + 1);
    expandedFlag.push(false);
    return parent.length - 1;
  };
  // Each node's key, for the nodes that are states of this night: its first 16 hex digits as two numbers
  // (a slice of the key would keep the whole digest alive); `| 0` keeps them small, and the Uint32Array below undoes it.
  const metHi: number[] = [];
  const metLo: number[] = [];
  const met = (node: number, key: string) => {
    metHi[node] = parseInt(key.slice(0, 8), 16) | 0;
    metLo[node] = parseInt(key.slice(8, 16), 16) | 0;
  };

  // Keys seen, by minute (a key includes the minute, so a minute's map can go once it's done).
  const seen: Array<Map<string, { node: number; check: string; strict?: string; scene: string }>> = Array.from({ length: 48 }, () => new Map());
  const buckets: Heap[] = Array.from({ length: 48 }, () => new Heap());
  const outcomes = new Map<string, { node: number; check: string; state: GameState; strict?: string }>();
  const endings = new Map<string, number>();
  const best = new Map<string, { parent: number; action: Action | null; depth: number; extra?: string }>();
  const nightSeen = new Set<string>();
  const findings: Finding[] = [];
  const sceneEdges = new Set<string>();
  const counterMax: Record<string, number> = {};
  const selfChecked = new Map<string, number>();
  let selfChecks = 0;
  let expanded = 0;
  let distinct = 1;
  const truncated: number[] = [];
  const graph: string[] | undefined = input.graph ? [] : undefined;
  // The explored graph, for what each state can still reach: edges between nodes, or to an exit (−1 − index).
  const nodeKey: string[] = [];
  met(0, input.rootKey);
  const edgeFrom: number[] = [];
  const edgeTo: number[] = [];
  const exitIndex = new Map<string, number>();
  const exitOf = (name: string): number => {
    let i = exitIndex.get(name);
    if (i === undefined) exitIndex.set(name, (i = exitIndex.size));
    return -1 - i;
  };
  // The root is also its own exit: whatever the night graph says its 02:47 can reach (routes, hints and goal searches link nights this night's budget may not).
  edgeFrom.push(0);
  edgeTo.push(exitOf(input.rootKey));
  const oneAway = new Map<string, Set<string>>();
  const audit = emptyCounts(m.sites);
  const paras = new Set<string>();
  const renderFails: NightOutput['renderFails'] = [];

  /** Note an item observed at the end of `parent` + `action` (action null: in the state `parent` itself). */
  const witness = (item: string, p: number, action: Action | null, extra?: string): boolean => {
    const d = depth[p]! + (action ? 1 : 0);
    const was = best.get(item);
    if (!was || d < was.depth) best.set(item, { parent: p, action, depth: d, ...(extra ? { extra } : {}) });
    if (input.known.has(item) || nightSeen.has(item)) return false;
    nightSeen.add(item);
    return true;
  };

  const root = input.root;
  seen[root.minute]!.set(input.rootKey, { node: 0, check: input.rootCheck, scene: root.scene });
  buckets[root.minute]!.push({ node: 0, novelty: 0, depth: 0, key: input.rootKey, state: root });
  witness(`act:${root.act}`, 0, null);

  for (let minute = root.minute; minute <= 47; minute++) {
    const heap = buckets[minute]!;
    let spent = 0;
    while (heap.size) {
      if (spent >= input.budget) {
        truncated.push(minute);
        break;
      }
      const c = heap.pop()!;
      if (expandedFlag[c.node]) continue;
      expandedFlag[c.node] = true;
      spent++;
      expanded++;
      const s = c.state;

      // The guard: a counter past its ceiling is a finding, and the state isn't expanded.
      let over = false;
      for (const k of input.counters) {
        const v = k.value(s);
        counterMax[k.name] = Math.max(counterMax[k.name] ?? -Infinity, v);
        if (v > k.ceiling) {
          findings.push({ kind: 'unbounded-counter', detail: `${k.name} = ${v} > ${k.ceiling} (${k.why})`, path: pathTo(c.node) });
          over = true;
        }
      }
      if (over) continue;
      nodeKey[c.node] = c.key.slice(0, 16);

      // The audit watches what the state shows and every step out of it, and nothing else (not the self-check's replays).
      AUDIT.counts = audit;
      let shows: ReturnType<typeof stateShows>;
      let actions: Action[];
      try {
        shows = stateShows(m, s);
        actions = actionsOf(m, s);
      } finally {
        AUDIT.counts = null;
      }
      for (const id of shows.offered) witness(`choice:${id}`, c.node, null);
      for (const key of shows.asides) witness(`aside:${key}`, c.node, null);
      for (const id of shows.consoleFinds) for (const item of outsideFind(m, s, id)) witness(item, c.node, null, `console:${id}`);
      for (const id of shows.keyFinds) for (const item of outsideFind(m, s, id)) witness(item, c.node, null, `keys:${id}`);

      if (actions.length === 0 && !s.ending) findings.push({ kind: 'dead-end', detail: `nothing to do in ${s.scene} at minute ${s.minute}`, path: pathTo(c.node) });

      for (const a of actions) {
        let r;
        AUDIT.counts = audit;
        try {
          r = step(m, s, a);
        } catch (e) {
          findings.push({ kind: 'engine-error', detail: `${label(a)}: ${(e as Error).message}`, path: pathTo(c.node, a) });
          continue;
        } finally {
          AUDIT.counts = null;
        }
        const o = r.obs;
        for (const p of o.paras ?? []) {
          const id = paraId(p);
          if (paras.has(id)) continue;
          paras.add(id);
          const problem = renderOnce(id);
          if (problem) renderFails.push({ para: id, problem, path: pathTo(c.node, a) });
        }
        if (o.stuckWait) findings.push({ kind: 'stuck-wait', detail: `${label(a)} in ${s.scene} at minute ${s.minute} didn't move the clock`, path: pathTo(c.node, a) });
        let novelty = 0;
        for (const item of transitionItems(o)) if (witness(item, c.node, a)) novelty++;
        if (witness(`act:${r.state.act}`, c.node, a)) novelty++;
        for (const e of sceneMoves(s, a, r)) sceneEdges.add(e);
        graph?.push(`${c.key} ${label(a)} ${r.state.ending ? `ending:${r.state.ending}` : r.key}`);

        if (r.state.ending) {
          edgeFrom.push(c.node);
          edgeTo.push(exitOf(`ending:${r.state.ending}`));
          let near = oneAway.get(r.state.ending);
          if (!near) oneAway.set(r.state.ending, (near = new Set()));
          near.add(nodeKey[c.node]!);
          if (!endings.has(r.state.ending)) endings.set(r.state.ending, addNode(c.node, a));
          else {
            const n = endings.get(r.state.ending)!;
            if (depth[c.node]! + 1 < depth[n]!) endings.set(r.state.ending, addNode(c.node, a));
          }
          continue;
        }
        if (o.nightEnded) {
          edgeFrom.push(c.node);
          edgeTo.push(exitOf(r.key));
          const was = outcomes.get(r.key);
          if (!was) {
            const strict = input.selfCheck > 0 && r.full ? keyOf(m.analysis, r.full, true) : undefined;
            outcomes.set(r.key, { node: addNode(c.node, a), check: r.check, state: r.state, ...(strict ? { strict } : {}) });
          } else {
            if (was.check !== r.check) findings.push({ kind: 'hash-mismatch', detail: `two checks for one key at 02:47`, path: pathTo(c.node, a) });
            if (depth[c.node]! + 1 < depth[was.node]!) outcomes.set(r.key, { ...was, node: addNode(c.node, a) });
            selfCheck('02:47', r.full, was.strict, was.state, c.node, a);
          }
          continue;
        }

        const map = seen[r.state.minute]!;
        const was = map.get(r.key);
        if (!was) {
          const node = addNode(c.node, a);
          met(node, r.key);
          edgeFrom.push(c.node);
          edgeTo.push(node);
          distinct++;
          const strict = input.selfCheck > 0 && r.full ? keyOf(m.analysis, r.full, true) : undefined;
          map.set(r.key, { node, check: r.check, ...(strict ? { strict } : {}), scene: r.state.scene });
          buckets[r.state.minute]!.push({ node, novelty, depth: depth[node]!, key: r.key, state: r.state });
        } else {
          edgeFrom.push(c.node);
          edgeTo.push(was.node);
          if (was.check !== r.check) findings.push({ kind: 'hash-mismatch', detail: `SHA-256 matched and FNV-1a didn't (key ${r.key})`, path: pathTo(c.node, a) });
          if (!expandedFlag[was.node] && depth[c.node]! + 1 < depth[was.node]!) {
            parent[was.node] = c.node;
            via[was.node] = a;
            depth[was.node] = depth[c.node]! + 1;
          }
          selfCheck(was.scene, r.full, was.strict, () => stateOfNode(was.node), c.node, a);
        }
      }
    }
    // Free the minute: its states can't come back (keys include the minute).
    buckets[minute] = new Heap();
    seen[minute] = new Map();
  }

  /**
   * The self-check (§4.3): a state merged into one already met under the same key, but with a different
   * strict key. Do both play alike, one step on? At most `selfCheck` cases per scene (02:47's apart).
   */
  function selfCheck(scene: string, full: GameState | undefined, strictWas: string | undefined, was: GameState | (() => GameState), p: number, a: Action): void {
    if (input.selfCheck <= 0 || !full || !strictWas) return;
    const n = selfChecked.get(scene) ?? 0;
    if (n >= input.selfCheck || keyOf(m.analysis, full, true) === strictWas) return;
    selfChecked.set(scene, n + 1);
    selfChecks++;
    const problem = compareStates(m, full, typeof was === 'function' ? was() : was);
    if (problem) findings.push({ kind: 'key-self-check', detail: problem, path: pathTo(p, a) });
  }

  /** The slim state of a node, for the self-check: replayed from the root along its path. */
  function stateOfNode(node: number): GameState {
    let s = input.root;
    for (const a of pathTo(node)) s = step(m, s, a).state;
    return s;
  }

  // The explored graph, as it is (§5, D3): what each state can still reach is worked out over every night's at once.
  const keys = new Uint32Array(parent.length * 2);
  const kind = new Uint8Array(parent.length);
  metHi.forEach((hi, node) => {
    keys[node * 2] = hi;
    keys[node * 2 + 1] = metLo[node]!;
    kind[node] = nodeKey[node] === undefined ? 1 : 2;
  });
  const reach = {
    exits: [...exitIndex.keys()],
    keys,
    kind,
    from: Int32Array.from(edgeFrom),
    to: Int32Array.from(edgeTo),
    // Less the root's edge to its own 02:47, which is no move.
    edges: edgeFrom.length - 1,
  };

  const witnesses: Witness[] = [...best]
    .map(([item, w]) => ({ item, path: pathTo(w.parent, w.action ?? undefined), ...(w.extra ? { extra: w.extra } : {}) }))
    .sort((x, y) => (x.item < y.item ? -1 : x.item > y.item ? 1 : 0));
  return {
    exhaustive: truncated.length === 0,
    truncated,
    expanded,
    distinct,
    outcomes: [...outcomes].map(([key, o]) => ({ key, check: o.check, state: o.state, path: pathTo(o.node) })).sort((x, y) => (x.key < y.key ? -1 : 1)),
    endings: [...endings].map(([ending, n]) => ({ ending, path: pathTo(n) })).sort((x, y) => (x.ending < y.ending ? -1 : 1)),
    witnesses,
    findings,
    sceneEdges: [...sceneEdges].sort(),
    counterMax,
    selfChecks,
    ...(graph ? { graph } : {}),
    reach,
    oneAway: Object.fromEntries([...oneAway].sort((x, y) => (x[0] < y[0] ? -1 : 1)).map(([e, ks]) => [e, [...ks].sort()])),
    audit,
    paragraphs: [...paras].sort(),
    renderFails,
  };
}

/** Two states with one key must offer the same actions, and each must lead to one key. Returns what differs, if anything. */
export function compareStates(m: Model, x: GameState, y: GameState): string | null {
  const ax = actionsOf(m, x).map(label);
  const ay = actionsOf(m, y).map(label);
  if (ax.join() !== ay.join()) return `same key, different actions in ${x.scene} at minute ${x.minute}: [${ax.join(' ')}] vs [${ay.join(' ')}]`;
  const actions = actionsOf(m, x);
  for (const a of actions) {
    const kx = step(m, x, a).key;
    const ky = step(m, y, a).key;
    if (kx !== ky) return `same key in ${x.scene} at minute ${x.minute}, but ${label(a)} leads to different keys`;
  }
  return null;
}
