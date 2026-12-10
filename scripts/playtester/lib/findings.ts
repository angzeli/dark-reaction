/**
 * What the report says (docs/PLAYTEST_PLAN.md §5), computed from a run: the endings' numbers, the
 * softlock check, the flag tables, the constant reads and the choices with no later effect. Pure:
 * content, analysis and the search's results in, tables out.
 */
import { holds } from '../../../src/engine/conditions.ts';
import { Game, newGameState } from '../../../src/engine/engine.ts';
import type { ChoiceDef, Content, Effect, GameState } from '../../../src/engine/types.ts';
import { actionsOf, label, start, stateShows, step, type Action, type Model, type StepResult } from './actions.ts';
import { DISPLAY_ONLY_SITES, kindOf, writeOf, type Analysis, type Site } from './analysis.ts';
import { addCounts, AUDIT, emptyCounts, type AuditCounts, type AuditSite } from './audit.ts';
import { goalSearch } from './goal.ts';
import { paraId, renderProblem } from './parity.ts';
import { replay } from './replay.ts';
import type { FullWitness, SearchResult } from './search.ts';

// ── Along the witnesses ──────────────────────────────────────────────────────

/**
 * Replay every witness with the audit on, to the state it leads to, so the states the routes, hints
 * and goal searches visited count as visited too (the waves' own nights are audited as they are explored): their conditions'
 * evaluations go into `audit`, their paragraphs into `paragraphs`, and any that render wrongly into
 * `renderFails`, each with the witness prefix that shows it. Witnesses are taken in item order, then
 * each of `lines` (the hints, as action labels) in its order, up to a label not on offer. Returns
 * whether the start was audited (`auditStart`) and, for each line, the audit's counts along it alone
 * (also added into `sr.audit`).
 */
export function alongWitnesses(m: Model, sr: SearchResult, lines: ReadonlyArray<readonly string[]> = []): { startAudited: boolean; lineCounts: AuditCounts[] } {
  const startAudited = auditStart(m, sr.audit);
  const first = sr.nodes[0]!.state;
  const replay = (path: readonly Action[], nights: number, into: AuditCounts) => {
    let s = first;
    path.forEach((a, i) => {
      AUDIT.counts = into;
      let r: StepResult;
      try {
        stateShows(m, s);
        r = step(m, s, a);
      } finally {
        AUDIT.counts = null;
      }
      for (const p of r.obs.paras ?? []) {
        const id = paraId(p);
        if (sr.paragraphs.has(id)) continue;
        sr.paragraphs.add(id);
        const problem = renderProblem(id);
        if (problem) sr.renderFails.set(id, { problem, path: path.slice(0, i + 1), nights });
      }
      s = r.state;
    });
    // The state the line leads to: where its choice is on offer, or its aside shows.
    AUDIT.counts = into;
    try {
      stateShows(m, s);
    } finally {
      AUDIT.counts = null;
    }
  };
  for (const [, w] of [...sr.witnesses].sort((a, b) => (a[0] < b[0] ? -1 : 1))) replay(w.path, w.nights, sr.audit);
  const lineCounts = lines.map((labels) => {
    const path: Action[] = [];
    let s = first;
    for (const l of labels) {
      const a = actionsOf(m, s).find((x) => label(x) === l);
      if (!a) break;
      path.push(a);
      s = step(m, s, a).state;
    }
    const scratch = emptyCounts(m.sites);
    replay(path, 0, scratch);
    addCounts(sr.audit, scratch);
    return scratch;
  });
  return { startAudited, lineCounts };
}

// ── Hints ────────────────────────────────────────────────────────────────────

/** A condition a hint is for (`spoilers/hints.json` `reads`): read with this value somewhere along the line. */
export interface HintRead {
  site: string;
  owner: string;
  cond: unknown;
  value: boolean;
}

export interface HintResult {
  index: number;
  broken?: { at: number; label: string };
  /** Items in `for` the line didn't show. */
  missing: string[];
  /** Reads in `reads` the line didn't read with their value, as `owner (site) cond = value`. */
  unread: string[];
}

export const describeRead = (r: HintRead): string => `${r.owner} (${r.site}) ${JSON.stringify(r.cond)} = ${r.value}`;

/**
 * Each hint's check: whether it replays and shows its items (the search's own check, `checks`), and
 * whether, along it alone (`lineCounts`, from alongWitnesses), each condition in its `reads` was
 * read with the value it is for. A read names no site of the content, or one the line never read
 * that way, and the hint is reported.
 */
export function checkHints(sites: readonly AuditSite[], hints: ReadonlyArray<{ reads?: readonly HintRead[] }>, checks: ReadonlyArray<{ index: number; broken?: { at: number; label: string }; missing: string[] }>, lineCounts: readonly AuditCounts[]): HintResult[] {
  return hints.map((h, index) => {
    const c = checks.find((x) => x.index === index);
    const counts = lineCounts[index];
    const unread = (h.reads ?? []).filter((r) => {
      const cond = JSON.stringify(r.cond);
      const at = sites.filter((x) => x.site === r.site && x.owner === r.owner && JSON.stringify(x.cond) === cond);
      return !counts || !at.some((x) => (r.value ? counts.t : counts.f)[x.id]! > 0);
    });
    return { index, ...(c?.broken ? { broken: c.broken } : {}), missing: c?.missing ?? [], unread: unread.map(describeRead) };
  });
}

// ── The tool finding itself wrong ────────────────────────────────────────────

/** The 03:33 lemma (§4): every scene has a zero-minute way to its hub, and every hub can wait. Both parts must hold. */
export const clockLemmaHolds = (lemmas: Readonly<Record<string, { holds: boolean }>>): boolean => lemmas['clock']?.holds === true && lemmas['hubsWait']?.holds === true;

/**
 * Play labels from a new game on the engine's own states (the search's slim states drop what no
 * condition reads, and with it what the engine would skip), with the audit on into `counts` before
 * each action and on the state the labels lead to. Returns the actions, and the label that isn't on
 * offer if one isn't.
 */
export function auditLabels(m: Model, labels: readonly string[], counts: AuditCounts): { path: Action[]; broken?: string } {
  const s0 = newGameState(m.observing, [], {});
  s0.cards = [];
  let s: GameState = s0;
  const path: Action[] = [];
  for (const l of labels) {
    const a = actionsOf(m, s).find((x) => label(x) === l);
    if (!a) return { path, broken: l };
    path.push(a);
    AUDIT.counts = counts;
    try {
      stateShows(m, s);
      s = step(m, s, a).full!;
    } finally {
      AUDIT.counts = null;
    }
  }
  AUDIT.counts = counts;
  try {
    stateShows(m, s);
  } finally {
    AUDIT.counts = null;
  }
  return { path };
}

/** The atoms a write check can test on the engine's state, as conditions. */
const ATOM_COND: Record<string, (id: string) => Parameters<typeof holds>[0]> = { flag: (id) => ({ flag: id }), lflag: (id) => ({ lflag: id }), item: (id) => ({ item: id }), fragment: (id) => ({ fragment: id }), know: (id) => ({ know: id }) };

/**
 * Every reproduction the report prints, checked (each run): a read's play must evaluate its
 * condition, with the audit on (one placed at a new game's start, in the rebuilt start that
 * `auditStart` checks); a write's play, replayed on the plain engine, must leave its atom set. A read
 * with no place at all is a failure too, since the run did evaluate it. Returns what fails, in words.
 */
export function checkPlaces(
  m: Model,
  reads: ReadonlyArray<{ id: number; what: string; place: Place | null }>,
  writes: ReadonlyArray<{ atom: string; by: string; place: Place | null }>,
): string[] {
  const out: string[] = [];
  for (const r of reads) {
    if (!r.place) {
      out.push(`${r.what}: evaluated in the run, but no reproduction places it`);
      continue;
    }
    const counts = emptyCounts(m.sites);
    const played = r.place.atStart ? (auditStart(m, counts), {}) : auditLabels(m, r.place.labels, counts);
    if ('broken' in played && played.broken) out.push(`${r.what}: its reproduction breaks at ${played.broken}`);
    else if (counts.t[r.id]! + counts.f[r.id]! === 0) out.push(`${r.what}: its reproduction (${r.place.what}) never evaluates it`);
  }
  for (const w of writes) {
    if (!w.place) continue;
    const played = auditLabels(m, w.place.labels, emptyCounts(m.sites));
    const kind = kindOf(w.atom);
    const cond = ATOM_COND[kind]?.(w.atom.slice(kind.length + 1));
    if (played.broken) out.push(`${w.atom} by ${w.by}: its reproduction breaks at ${played.broken}`);
    else if (cond && !holds(cond, replay(m, played.path).state)) out.push(`${w.atom} by ${w.by}: its reproduction (${w.place.what}) doesn't leave it set`);
  }
  return out;
}

/**
 * Every way the run found the tool wrong (the exit code, and REPORT.md §8): a key self-check, a hash
 * disagreement or an engine error; a dead end met while the dead-end lemma holds, or a stuck wait
 * while the 03:33 lemma holds; a witness that doesn't replay, or one under its lower bound; a lemma
 * that fails; an audit that couldn't rebuild a new game's start; a reproduction in the report that
 * doesn't show what it reproduces (checkPlaces).
 */
export function toolFailures(r: {
  findings: ReadonlyArray<{ kind: string; detail: string; path: Action[] }>;
  lemmas: Readonly<Record<string, { holds: boolean; failures: readonly string[] }>>;
  verified: { failures: readonly string[] };
  boundFailures: readonly string[];
  startAudited: boolean;
  /** From checkPlaces: reproductions that don't show what they reproduce. */
  places?: readonly string[];
}): Array<{ what: string; path?: Action[] }> {
  const out: Array<{ what: string; path?: Action[] }> = [];
  for (const f of r.findings) {
    if (['key-self-check', 'hash-mismatch', 'engine-error'].includes(f.kind)) out.push({ what: `${f.kind}: ${f.detail}`, path: f.path });
    else if (f.kind === 'dead-end' && r.lemmas['deadEnd']?.holds === true) out.push({ what: `a dead end, though the dead-end lemma holds: ${f.detail}`, path: f.path });
    else if (f.kind === 'stuck-wait' && clockLemmaHolds(r.lemmas)) out.push({ what: `a stuck wait, though the 03:33 lemma holds: ${f.detail}`, path: f.path });
  }
  for (const f of r.verified.failures) out.push({ what: `a witness fails on the plain engine: ${f}` });
  for (const f of r.boundFailures) out.push({ what: `a witness under its lower bound: ${f}` });
  for (const [k, l] of Object.entries(r.lemmas)) if (!l.holds) out.push({ what: `the ${k} lemma fails: ${l.failures.join('; ')}` });
  if (!r.startAudited) out.push({ what: "the audit couldn't rebuild a new game's start (newGameState differs)" });
  for (const f of r.places ?? []) out.push({ what: `a reproduction is wrong: ${f}` });
  return out;
}

/**
 * A new game plays its first 02:47 inside `newGameState`, on a state the audit can't see. So build
 * that state as it stands before its first 02:47 (a new game's, with everything its start writes
 * cleared), play the start on it with the audit on, and keep the counts only if it comes out exactly
 * as `newGameState` made it. Returns whether it did.
 */
function auditStart(m: Model, audit: AuditCounts): boolean {
  const made = newGameState(m.content);
  const pre: GameState = {
    ...structuredClone(made),
    scene: m.content.locations.find((l) => l.id === m.content.start.location)!.hub,
    location: m.content.start.location,
    inventory: [],
    flags: [],
    lflags: [],
    known: [],
    usedLoop: [],
    usedEver: [],
    firedEvents: [],
    fragments: [],
    display: [],
    cards: [{ kind: 'act', act: 1 }],
    anomalies: [],
    achievements: [],
  };
  const scratch = emptyCounts(m.sites);
  // Built before the audit is on: building a game's index walks the conditions without evaluating them.
  const g = new Game(m.observing, pre);
  AUDIT.counts = scratch;
  AUDIT.state = pre;
  try {
    g.startLoop([]);
  } finally {
    AUDIT.counts = null;
    AUDIT.state = null;
  }
  if (JSON.stringify(pre) !== JSON.stringify(made)) return false;
  addCounts(audit, scratch);
  return true;
}

// ── Endings ──────────────────────────────────────────────────────────────────

/** In-game minutes a path takes from a new game: 46 for each night it passes, and the minute it ends on. */
export function minutesOf(m: Model, first: GameState, path: readonly Action[]): number {
  let s = first;
  let nights = 0;
  for (const a of path) {
    const r = step(m, s, a);
    if (r.state.loop !== s.loop) nights++;
    s = r.state;
  }
  return nights * 46 + s.minute;
}

export interface EndingStats {
  /** The explored graph the counts are within (D3). */
  graph: { states: number; edges: number; nightsExplored: number; nightNodes: number; nightEdges: number };
  endings: Array<{ ending: string; oneAway: number; canReach: number; nights: number }>;
  /** Which endings each 02:47 state met can reach in the night graph alone (by node id), for the softlock check. */
  nightReach: Map<number, Set<string>>;
}

/** A set of 64-bit keys (two 32-bit words), each given a dense id in the order added. */
class KeyIds {
  private hi: Uint32Array;
  private lo: Uint32Array;
  private ids: Int32Array;
  size = 0;
  constructor(expected: number) {
    let cap = 1024;
    while (cap < expected * 2) cap *= 2;
    this.hi = new Uint32Array(cap);
    this.lo = new Uint32Array(cap);
    this.ids = new Int32Array(cap).fill(-1);
  }
  private slot(hi: number, lo: number): number {
    const mask = this.ids.length - 1;
    let i = (Math.imul(hi ^ Math.imul(lo, 0x9e3779b1), 0x85ebca6b) >>> 0) & mask;
    while (this.ids[i] !== -1 && (this.hi[i] !== hi || this.lo[i] !== lo)) i = (i + 1) & mask;
    return i;
  }
  get(hi: number, lo: number): number {
    return this.ids[this.slot(hi, lo)]!;
  }
  add(hi: number, lo: number): number {
    if (this.size * 2 >= this.ids.length) this.grow();
    const i = this.slot(hi, lo);
    if (this.ids[i] === -1) {
      this.hi[i] = hi;
      this.lo[i] = lo;
      this.ids[i] = this.size++;
    }
    return this.ids[i]!;
  }
  private grow(): void {
    const { hi, lo, ids } = this;
    this.hi = new Uint32Array(hi.length * 2);
    this.lo = new Uint32Array(hi.length * 2);
    this.ids = new Int32Array(hi.length * 2).fill(-1);
    for (let i = 0; i < ids.length; i++) {
      if (ids[i] === -1) continue;
      const j = this.slot(hi[i]!, lo[i]!);
      this.hi[j] = hi[i]!;
      this.lo[j] = lo[i]!;
      this.ids[j] = ids[i]!;
    }
  }
}

/** A key's first 16 hex digits, as two 32-bit words. */
const words = (key: string): [number, number] => [parseInt(key.slice(0, 8), 16), parseInt(key.slice(8, 16), 16)];

/**
 * States leading to each ending (D3), within the explored graph: the states the waves expanded and
 * their moves, the night graph (which also carries the nights of the routes, the hints and the goal
 * searches), and the states and steps along each ending's shortest witness, all merged by key (the
 * first 16 hex digits), so a state met in two nights, or in a night and on a witness, is one state, and
 * a path may go on from it in either. *One action away*: some action from the state ends the game that
 * way. *Can still reach*: some path in that graph leads from the state to the ending. Counted are the
 * states some night expanded and those on the witnesses (a state one night only met counts if another
 * expanded it). The night graph's other 02:47 states are steps on paths, not counted. A state no night
 * expanded and no witness passes has no moves out, so it is left out.
 */
export function endingStats(m: Model, sr: SearchResult): EndingStats {
  const content = m.content;
  // The night graph, backwards: each 02:47 met, the endings it can reach.
  const nightReach = new Map<number, Set<string>>(sr.nodes.map((n) => [n.id, new Set<string>()]));
  for (let changed = true; changed; ) {
    changed = false;
    for (const e of sr.edges) {
      const from = nightReach.get(e.from)!;
      const add = typeof e.to === 'string' ? [e.to.slice(7)] : [...nightReach.get(e.to)!];
      for (const x of add) {
        if (!from.has(x)) {
          from.add(x);
          changed = true;
        }
      }
    }
  }
  const ids: string[] = content.endings.map((e) => e.id);
  // An ending a bit, in 32-bit masks.
  if (ids.length > 31) throw new Error(`endingStats: ${ids.length} endings, at most 31`);
  const bit = new Map<string, number>(ids.map((id, i) => [id, 1 << i]));
  const oneAway = new Map<string, Set<string>>(ids.map((id) => [id, new Set()]));
  for (const r of sr.reach) for (const [e, keys] of Object.entries(r.oneAway)) for (const k of keys) oneAway.get(e)?.add(k);

  // Each ending's shortest witness, played again: its states (keys) in order.
  const witnessKeys = new Map<string, string[]>();
  for (const [id, w] of sr.endings) {
    let s = sr.nodes[0]!.state;
    const keys = [sr.nodes[0]!.key];
    for (const a of w.path.slice(0, -1)) {
      const r = step(m, s, a);
      s = r.state;
      keys.push(r.key);
    }
    witnessKeys.set(id, keys);
    oneAway.get(id)!.add(keys[keys.length - 1]!.slice(0, 16));
  }

  // Every state, merged by key: the counted ones first (expanded, then on a witness), then the 02:47s
  // (the night graph's and the nights' exits); a state a night only met has an id only if it is one of these.
  // Sized by what will be added at most: the expanded states, the witnesses' states, the 02:47s.
  let expected = sr.nodes.length;
  for (const r of sr.reach) {
    expected += r.reach.exits.length;
    for (const k of r.reach.kind) if (k === 2) expected++;
  }
  for (const keys of witnessKeys.values()) expected += keys.length;
  const at = new KeyIds(expected);
  for (const r of sr.reach) {
    const { keys, kind } = r.reach;
    for (let i = 0; i < kind.length; i++) if (kind[i] === 2) at.add(keys[2 * i]!, keys[2 * i + 1]!);
  }
  for (const keys of witnessKeys.values()) for (const k of keys) at.add(...words(k));
  const counted = at.size;
  const nightNode = sr.nodes.map((n) => at.add(...words(n.key)));
  // The endings are nodes too, numbered −1 − their index.
  const endingNode = (id: string) => {
    const i = ids.indexOf(id);
    if (i < 0) throw new Error(`endingStats: no ending ${id} in the content`);
    return -1 - i;
  };
  const exits = sr.reach.map((r) => r.reach.exits.map((x) => (x.startsWith('ending:') ? endingNode(x.slice(7)) : at.add(...words(x)))));

  // The edges (a negative target is an ending). A move into a state met only there leads nowhere, so it is left out.
  let most = sr.edges.length;
  for (const r of sr.reach) most += r.reach.from.length;
  for (const keys of witnessKeys.values()) most += keys.length;
  const from = new Int32Array(most);
  const to = new Int32Array(most);
  let n = 0;
  const edge = (f: number, t: number) => {
    if (f === t) return;
    from[n] = f;
    to[n++] = t;
  };
  let edges = 0;
  sr.reach.forEach((r, x) => {
    const g = r.reach;
    edges += g.edges;
    const node = new Int32Array(g.kind.length);
    for (let i = 0; i < g.kind.length; i++) node[i] = g.kind[i] === 0 ? -1 : at.get(g.keys[2 * i]!, g.keys[2 * i + 1]!);
    for (let j = 0; j < g.from.length; j++) {
      const t = g.to[j]!;
      if (t >= 0 && node[t] === -1) continue;
      edge(node[g.from[j]!]!, t < 0 ? exits[x]![-1 - t]! : node[t]!);
    }
  });
  for (const e of sr.edges) edge(nightNode[e.from]!, typeof e.to === 'string' ? endingNode(e.to.slice(7)) : nightNode[e.to]!);
  for (const [id, keys] of witnessKeys) {
    const g = keys.map((k) => at.get(...words(k)));
    for (let i = 0; i + 1 < g.length; i++) edge(g[i]!, g[i + 1]!);
    edge(g[g.length - 1]!, endingNode(id));
  }

  // Backwards from the endings, an ending's bit at a time is enough: a state's bits only grow, at most once per ending.
  const total = at.size + ids.length;
  const idx = (n: number) => (n < 0 ? at.size + (-1 - n) : n);
  const start = new Int32Array(total + 1);
  for (let j = 0; j < n; j++) start[idx(to[j]!) + 1]!++;
  for (let i = 0; i < total; i++) start[i + 1]! += start[i]!;
  const fill = start.slice(0, total);
  const back = new Int32Array(n);
  for (let j = 0; j < n; j++) back[fill[idx(to[j]!)]!++] = idx(from[j]!);
  const mask = new Uint32Array(total);
  const queue: number[] = [];
  ids.forEach((id, i) => {
    mask[at.size + i] = bit.get(id)!;
    queue.push(at.size + i);
  });
  while (queue.length) {
    const v = queue.pop()!;
    for (let j = start[v]!; j < start[v + 1]!; j++) {
      const u = back[j]!;
      const was = mask[u]!;
      const now = was | mask[v]!;
      if (now !== was) {
        mask[u] = now;
        queue.push(u);
      }
    }
  }

  const count = (b: number, among: Iterable<number>) => {
    let c = 0;
    for (const i of among) if (mask[i]! & b) c++;
    return c;
  };
  const countedIds = Array.from({ length: counted }, (_, i) => i);
  return {
    graph: { states: counted, edges, nightsExplored: sr.reach.length, nightNodes: sr.nodes.length, nightEdges: sr.edges.length },
    endings: ids.map((id) => ({ ending: id, oneAway: oneAway.get(id)!.size, canReach: count(bit.get(id)!, countedIds), nights: count(bit.get(id)!, nightNode) })),
    nightReach,
  };
}

// ── Softlocks ────────────────────────────────────────────────────────────────

export interface SoftlockCheck {
  /** 02:47 states met. */
  checked: number;
  /** …shown to reach an ending in the night graph. */
  byGraph: number;
  /** …shown by playing on from them (each, the play and the ending it reached). */
  byPlay: Array<{ node: number; ending: string; via: string; actions: number }>;
  /** …not shown to reach an ending: listed, never called softlocks (§4.6.6). */
  unresolved: Array<{ node: number; path: Action[] }>;
}

/**
 * Take a label where it is on offer: an exact match, or a puzzle result of the same kind (the minutes
 * depend on when it opened). Leniently, a choice that opens a puzzle already solved stands for the
 * content's own shortcut past it (a choice tagged `shortcut` in the same scene, on offer).
 */
type ChoiceIndex = ReadonlyMap<string, { scene: string; choice: ChoiceDef }>;

function resolve(m: Model, s: GameState, l: string, choices?: ChoiceIndex): Action | null {
  const actions = actionsOf(m, s);
  const exact = actions.find((a) => label(a) === l);
  if (exact) return exact;
  if (l.startsWith('pz:')) {
    const kind = l.split(':')[1];
    return actions.find((a) => a.t === 'pz' && a.ending.kind === kind) ?? null;
  }
  if (!choices || !l.startsWith('c:')) return null;
  const opener = choices.get(l.slice(2));
  const puzzle = opener?.choice.effects?.find((e) => 'puzzle' in e);
  if (!opener || !puzzle || !('puzzle' in puzzle) || !s.solved.includes(puzzle.puzzle)) return null;
  return actions.find((a) => a.t === 'c' && choices.get(a.id)?.scene === opener.scene && choices.get(a.id)?.choice.tags?.includes('shortcut')) ?? null;
}

/**
 * Every 02:47 state met must reach an ending (§4.6.3, §4.6.6). First the night graph; then, for each
 * state still unshown, the plays that ended the game before: each ending's shortest witness, from
 * each of its 02:47s, played on from the state (shortest first). A play succeeds when it ends the game,
 * or reaches a 02:47 already shown to. The 03:33 lemma carries the result to every state within a
 * night whose next 02:47s were all checked.
 */
export function softlocks(m: Model, sr: SearchResult, nightReach: ReadonlyMap<number, ReadonlySet<string>>, goal?: { model: Model; budget: number }, cap = 400): SoftlockCheck {
  /** 02:47 keys shown to reach an ending, with how (the ending, or the play that showed it). */
  const shown = new Map<string, string>();
  for (const n of sr.nodes) if (nightReach.get(n.id)!.size) shown.set(n.key, [...nightReach.get(n.id)!].sort()[0]!);
  // The plays: each ending witness's tail from each 02:47 it passes, shortest first.
  const plays: Array<{ via: string; labels: string[] }> = [];
  const first = sr.nodes[0]!.state;
  for (const [id, w] of [...sr.endings].sort((a, b) => (a[0] < b[0] ? -1 : 1))) {
    let s = first;
    const cuts = [0];
    w.path.forEach((a, i) => {
      const r = step(m, s, a);
      if (r.state.loop !== s.loop && !r.state.ending) cuts.push(i + 1);
      s = r.state;
    });
    for (const c of cuts) plays.push({ via: `ending:${id} from action ${c + 1}`, labels: w.path.slice(c).map(label) });
  }
  plays.sort((a, b) => a.labels.length - b.labels.length || (a.via < b.via ? -1 : 1));
  const out: SoftlockCheck = { checked: sr.nodes.length, byGraph: shown.size, byPlay: [], unresolved: [] };
  const choices = new Map(m.content.scenes.flatMap((sc) => sc.choices.map((c) => [c.id, { scene: sc.id, choice: c }] as const)));
  /** Keys being checked (so a play that comes back to one doesn't recurse), and keys checked and not shown. */
  const open = new Set<string>();
  const failed = new Set<string>();
  let followed = 0;
  /**
   * Whether the 02:47 state `s` (key `key`) reaches an ending, and how: by a play from it, strictly
   * (stop at a label not on offer) or leniently (skip it). A play succeeds when it ends the game or
   * reaches a 02:47 already shown to; at a 02:47 not yet checked, it checks that state first (the
   * same way but without the goal searches, memoised by key, at most `cap` such states in all), and
   * carries on with the play if that fails.
   */
  const check = (s0: GameState, key: string, top: boolean): { ending: string; via: string; actions: number } | null => {
    open.add(key);
    try {
      for (const lenient of [false, true]) {
        for (const p of plays) {
          let s = s0;
          for (const l of p.labels) {
            const a = resolve(m, s, l, lenient ? choices : undefined);
            if (!a) {
              if (lenient) continue;
              break;
            }
            const r = step(m, s, a);
            const via = `${p.via}${lenient ? ', leniently' : ''}`;
            if (r.state.ending) return { ending: r.state.ending, via, actions: p.labels.length };
            if (r.obs.nightEnded) {
              const known = shown.get(r.key);
              if (known) return { ending: known, via: `${via}, to a 02:47 already shown`, actions: p.labels.length };
              if (!open.has(r.key) && !failed.has(r.key) && followed < cap) {
                followed++;
                const next = check(r.state, r.key, false);
                if (next) return { ending: next.ending, via: `${via}, to a new 02:47, then ${next.via}`, actions: p.labels.length };
              }
            }
            s = r.state;
          }
        }
      }
      // Last, for a state the run met, a goal search for each ending in turn (the goal searches' own model, as in chase.ts).
      for (const e of goal && top ? m.content.endings : []) {
        const g = goalSearch(goal!.model, `ending:${e.id}`, [{ state: s0, path: [] }], goal!.budget, 1);
        if (g.found && g.path) return { ending: e.id, via: 'a goal search', actions: g.path.length };
      }
      failed.add(key);
      return null;
    } finally {
      open.delete(key);
    }
  };
  for (const n of sr.nodes) {
    if (shown.has(n.key)) continue;
    const r = check(n.state, n.key, true);
    if (!r) {
      out.unresolved.push({ node: n.id, path: n.path });
      continue;
    }
    shown.set(n.key, r.ending);
    out.byPlay.push({ node: n.id, ...r });
  }
  return out;
}

// ── Flags ────────────────────────────────────────────────────────────────────

/** The atom kinds the flag report covers, and whether "set but never read" is a finding (a notebook entry or an anomaly is written for the notebook or the gallery). */
export const FLAG_KINDS: ReadonlyArray<{ kind: string; setNeverReadIsInfo: boolean }> = [
  { kind: 'flag', setNeverReadIsInfo: false },
  { kind: 'lflag', setNeverReadIsInfo: false },
  { kind: 'item', setNeverReadIsInfo: false },
  { kind: 'fragment', setNeverReadIsInfo: false },
  { kind: 'solved', setNeverReadIsInfo: true },
  { kind: 'know', setNeverReadIsInfo: true },
  { kind: 'anomaly', setNeverReadIsInfo: true },
  { kind: 'used', setNeverReadIsInfo: true },
  { kind: 'usedEver', setNeverReadIsInfo: true },
];

export interface FlagTable {
  kind: string;
  set: number;
  read: number;
  setNeverRead: Array<{ atom: string; by: string[] }>;
  /** Never read by name, but counted by a condition that reads how many are held (`fragmentsGte`). */
  readAsCount: Array<{ atom: string; by: string[]; counted: string[] }>;
  readNeverSet: Array<{ atom: string; owners: string[] }>;
  /** Cleared but never set (`unflag`, `take`…). */
  clearedNeverSet: Array<{ atom: string; by: string[] }>;
}

/** The conditions that read how many of a kind are held. */
const COUNTS: Readonly<Record<string, string>> = { fragment: 'fragmentsGte' };

export function flagTables(a: Analysis): FlagTable[] {
  return FLAG_KINDS.map(({ kind }) => {
    const sets = new Map<string, string[]>();
    const clears = new Map<string, string[]>();
    for (const w of a.writes) {
      if (kindOf(w.atom) !== kind) continue;
      const into = w.kind === 'set' ? sets : clears;
      into.set(w.atom, [...(into.get(w.atom) ?? []), w.by]);
    }
    // `used` atoms are written by every choice; a read of `usedEver` is met by the same writes.
    if (kind === 'used' || kind === 'usedEver') for (const w of a.writes) if (kindOf(w.atom) === kind) sets.set(w.atom, [w.by]);
    const reads = new Map<string, string[]>();
    for (const r of a.reads) if (kindOf(r.atom) === kind && !r.byOrder) reads.set(r.atom, [...new Set([...(reads.get(r.atom) ?? []), r.owner])]);
    const sorted = <T extends { atom: string }>(xs: T[]) => xs.sort((x, y) => (x.atom < y.atom ? -1 : 1));
    // A count of the kind (only fragments have one) reads every atom of it.
    const countKind = COUNTS[kind];
    const counted = countKind ? [...new Set(a.reads.filter((r) => kindOf(r.atom) === countKind && !r.byOrder).map((r) => `${r.atom} (${r.owner})`))].sort() : [];
    const unread = [...sets].filter(([atom]) => !reads.has(atom)).map(([atom, by]) => ({ atom, by: [...new Set(by)].sort() }));
    return {
      kind,
      set: sets.size,
      read: reads.size,
      setNeverRead: sorted(counted.length ? [] : unread),
      readAsCount: sorted(counted.length ? unread.map((x) => ({ ...x, counted })) : []),
      readNeverSet: sorted([...reads].filter(([atom]) => !sets.has(atom)).map(([atom, owners]) => ({ atom, owners: owners.sort() }))),
      clearedNeverSet: sorted([...clears].filter(([atom]) => !sets.has(atom)).map(([atom, by]) => ({ atom, by: [...new Set(by)].sort() }))),
    };
  });
}

// ── Constant reads ───────────────────────────────────────────────────────────

export interface ConstantRead {
  /** The audit site's id. */
  id: number;
  site: Site;
  /** For a puzzle's text: the outcome whose list holds it. */
  part?: AuditSite['part'];
  owner: string;
  /** The whole condition, as content writes it. */
  cond: string;
  value: 'always true' | 'always false';
  evaluations: number;
}

/** Conditions that were true, or false, every time a visited state evaluated them (§5); and those never evaluated. */
export function constantReads(sites: readonly AuditSite[], audit: AuditCounts): { constant: ConstantRead[]; neverEvaluated: Array<{ site: Site; owner: string; cond: string }>; evaluated: number } {
  const constant: ConstantRead[] = [];
  const neverEvaluated: Array<{ site: Site; owner: string; cond: string }> = [];
  let evaluated = 0;
  for (const s of sites) {
    const t = audit.t[s.id]!;
    const f = audit.f[s.id]!;
    const cond = JSON.stringify(s.cond);
    if (t + f === 0) neverEvaluated.push({ site: s.site, owner: s.owner, cond });
    else {
      evaluated++;
      const where = { id: s.id, site: s.site, owner: s.owner, ...(s.part ? { part: s.part } : {}), cond };
      if (f === 0) constant.push({ ...where, value: 'always true', evaluations: t });
      else if (t === 0) constant.push({ ...where, value: 'always false', evaluations: f });
    }
  }
  return { constant, neverEvaluated, evaluated };
}

// ── Choices with no later effect ─────────────────────────────────────────────

export const TEXT_SITES: ReadonlySet<Site> = new Set<Site>(['choice.text', 'scene.text', 'loopStart', 'event.text', 'lightsout.text', 'puzzle.text', 'epilogue']);

export type ChoiceGroup = 'no later effect' | 'changes only later text' | 'changes play' | 'pure look';

export interface ChoiceEffect {
  choice: string;
  scene: string;
  group: ChoiceGroup;
  /** Why: the atoms it writes that were decisive, and where; or what it does that changes play by itself. */
  reasons: string[];
  /** What it writes that never decided anything (and what only the notebook or the gallery shows). */
  inert: string[];
  /** Minutes it spends (time is put aside by definition). */
  minutes: number;
}

/** The atoms a leaf read can stand for, given what an effect writes. */
function atomsWritten(e: Effect): string[] {
  const w = writeOf(e);
  const out = w ? [w.atom] : [];
  if ('fudge' in e) out.push('uncorrectedGte', 'fudgedEver');
  if ('fragment' in e) out.push('fragmentsGte');
  return out;
}

/** What a site decides, at most: 0 nothing (or only what the notebook and the gallery show), 1 only text, 2 play. */
type Weight = 0 | 1 | 2;

/** An effect that changes play by itself: a move, a puzzle, an ending, a chase or a rest. Time is put aside (§5). */
const playEffect = (e: Effect): boolean => 'go' in e || 'scene' in e || 'hub' in e || 'puzzle' in e || 'ending' in e || 'chase' in e || 'rest' in e;

/**
 * How much each atom (or counting kind) decides, from where the audit saw it decisive: 2 if it ever
 * decided play, 1 if only text, and which owner first gave it that weight. A choice's condition and a
 * room's entry decide play; a text's condition decides text; an achievement's and an aside's decide
 * only what the gallery and the notebook show, which is nothing here, as for notebook entries and
 * anomalies themselves. A phantom, an event or a lights-out rule decides what it then does: a phantom
 * teaches its entry, which decides what that entry decides, and a page in your handwriting (an entry
 * of kind `phantom`) also puts its text on screen as it's learnt, so at least text; an event or a rule with a move, a puzzle,
 * an ending, a chase or a rest decides play, and otherwise what it writes decides (a rule's own text,
 * at least text); a lights-out rule also decides whether the rules after it get their turn (the first
 * match wins). An act opening decides play. So the weights are a fixpoint. A choice's own used-mark,
 * read only by its own condition, decides nothing here.
 */
function decisiveWeights(content: Content, sites: readonly AuditSite[], audit: AuditCounts): { w: Map<string, Weight>; by: Map<string, string> } {
  const w = new Map<string, Weight>();
  const by = new Map<string, string>();
  const of = (key: string): Weight => w.get(key) ?? 0;
  const max = (xs: Iterable<Weight>): Weight => {
    let m: Weight = 0;
    for (const x of xs) if (x > m) m = x;
    return m;
  };
  const writes = (effects: readonly Effect[] | undefined): Weight => ((effects ?? []).some(playEffect) ? 2 : max((effects ?? []).flatMap(atomsWritten).map(of)));
  const events = new Map(content.events.map((e) => [e.id, e] as const));
  const pages = new Set(content.notebook.filter((n) => n.kind === 'phantom').map((n) => n.id));
  const rule = (r: (typeof content.lightsOut)[number]): Weight => (r.ending || r.puzzle ? 2 : max([1, writes(r.effects)]));
  const site = (s: AuditSite): Weight => {
    if (TEXT_SITES.has(s.site)) return 1;
    if (DISPLAY_ONLY_SITES.has(s.site)) return 0;
    if (s.site === 'phantom.when') {
      const entry = s.owner.slice('phantom:'.length);
      return max([pages.has(entry) ? 1 : 0, of(`know:${entry}`)]);
    }
    if (s.site === 'event.if') {
      const ev = events.get(s.owner.slice('event:'.length));
      return ev ? max([1, writes(ev.effects)]) : 2;
    }
    if (s.site === 'lightsout.if') {
      const i = content.lightsOut.findIndex((r) => r.id === s.owner.slice('lightsout:'.length));
      return i < 0 ? 2 : max(content.lightsOut.slice(i).map(rule));
    }
    return 2;
  };
  for (let changed = true; changed; ) {
    changed = false;
    for (const s of sites) {
      const weight = site(s);
      s.leaves.forEach((l, i) => {
        const j = s.at + i;
        if (audit.ldt[j]! + audit.ldf[j]! === 0) return;
        for (const key of [l.atom, kindOf(l.atom)]) {
          if (s.site === 'choice.if' && (key === `used:${s.owner.slice(7)}` || key === `usedEver:${s.owner.slice(7)}`)) continue;
          if (weight > of(key)) {
            w.set(key, weight);
            by.set(key, s.owner);
            changed = true;
          }
        }
      });
    }
  }
  return { w, by };
}

/**
 * Each choice, by whether anything it writes is ever decisive afterwards (§5): flipping that atom
 * would flip a condition in a visited state where it was read. A move, a puzzle, an ending and a
 * chase or rest (the obsession the engine reads at 02:47) change play by themselves. A choice's own
 * used-mark counts only where a `used` or `usedEver` condition reads it. Time is put aside.
 */
export function choiceEffects(content: Content, sites: readonly AuditSite[], audit: AuditCounts): ChoiceEffect[] {
  // Where each atom (or counting kind) was decisive: 'play' or 'text'.
  const { w: weights, by } = decisiveWeights(content, sites, audit);
  const decisive = new Map<string, Set<'play' | 'text'>>([...weights].filter(([, w]) => w > 0).map(([k, w]) => [k, new Set([w === 2 ? 'play' : 'text'] as const)]));
  const reads = new Set(sites.flatMap((s) => s.leaves.map((l) => l.atom)));
  /** The owners whose conditions read an atom, and those where the audit saw it decisive, for an atom that decides nothing. */
  const readers = new Map<string, Set<string>>();
  const decisiveAt = new Map<string, Set<string>>();
  for (const x of sites) {
    x.leaves.forEach((l, i) => {
      readers.set(l.atom, (readers.get(l.atom) ?? new Set()).add(x.owner));
      if (audit.ldt[x.at + i]! + audit.ldf[x.at + i]! > 0) decisiveAt.set(l.atom, (decisiveAt.get(l.atom) ?? new Set()).add(x.owner));
    });
  }
  const list = (xs: Set<string> | undefined) => [...(xs ?? [])].sort().join(', ');
  const out: ChoiceEffect[] = [];
  for (const scene of content.scenes) {
    for (const c of scene.choices) {
      const reasons: string[] = [];
      const inert: string[] = [];
      let play = false;
      let text = false;
      const because = (how: 'play' | 'text', why: string) => {
        if (how === 'play') play = true;
        else text = true;
        reasons.push(why);
      };
      const decides = (atom: string) => {
        const where = decisive.get(atom);
        if (where?.has('play')) because('play', `${atom}: decides play (${by.get(atom) ?? by.get(kindOf(atom))})`);
        else if (where?.has('text')) because('text', `${atom}: decides text (${by.get(atom) ?? by.get(kindOf(atom))})`);
        return !!where;
      };
      const effects = c.effects ?? [];
      let minutes = c.cost ?? 0;
      for (const e of effects) {
        if ('time' in e) minutes += e.time;
        if ('go' in e) because('play', `walks to ${e.go}`);
        if ('scene' in e) because('play', `moves to ${e.scene}`);
        if ('hub' in e) because('play', 'moves to the hub');
        if ('puzzle' in e) because('play', `opens ${e.puzzle}`);
        if ('ending' in e) because('play', `ends the game (${e.ending})`);
        if ('chase' in e) because('play', `obsession +1 (${e.chase})`);
        if ('rest' in e) because('play', `obsession −${e.amount ?? 1} (${e.rest})`);
        if ('timeTo' in e) reasons.push(`runs the clock on to minute ${e.timeTo}`);
        for (const atom of atomsWritten(e)) {
          if (decides(atom) || atom !== writeOf(e)?.atom) continue;
          inert.push(
            decisiveAt.has(atom)
              ? `${atom} (decisive only for ${list(decisiveAt.get(atom))}, which change nothing later)`
              : reads.has(atom)
                ? `${atom} (read by ${list(readers.get(atom))}; never decisive)`
                : `${atom} (never read${['know', 'anomaly'].includes(kindOf(atom)) ? ': the notebook or the gallery shows it' : ''})`,
          );
        }
      }
      if (c.to) because('play', `moves to ${c.to}`);
      decides(`used:${c.id}`);
      decides(`usedEver:${c.id}`);
      const looks = effects.length === 0 && !c.to && !reads.has(`used:${c.id}`) && !reads.has(`usedEver:${c.id}`);
      const group: ChoiceGroup = looks ? 'pure look' : play ? 'changes play' : text ? 'changes only later text' : 'no later effect';
      out.push({ choice: c.id, scene: scene.id, group, reasons: [...new Set(reasons)], inert: [...new Set(inert)], minutes });
    }
  }
  return out;
}

/** A play that reaches a place, as labels from a new game, and what to look at there. */
export interface Place {
  labels: string[];
  /** Read inside `newGameState`, at a new game's first 02:47 (the labels are then empty). */
  atStart?: true;
  /** Something the UI does at the end, outside the engine's actions. */
  extra?: string;
  /** What happens there, in words. */
  what: string;
}

/**
 * Play `from` (labels, from a new game), then wait until the clock reaches `minute` of that night
 * (46: until 03:33 has passed), taking the longest wait that fits. Returns every label.
 */
export function waitLabels(m: Model, minute: number, from: readonly string[] = []): string[] {
  let s = start(m, () => newGameState(m.observing, [], {})).state;
  const out: string[] = [];
  for (const l of from) {
    const a = actionsOf(m, s).find((x) => label(x) === l);
    if (!a) return out;
    out.push(l);
    s = step(m, s, a).state;
  }
  const loop = s.loop;
  for (let guard = 0; guard < 100 && s.loop === loop && s.minute < minute && !s.ending; guard++) {
    const waits = actionsOf(m, s).filter((a): a is Extract<Action, { t: 'wait' }> => a.t === 'wait');
    const a = waits.filter((w) => w.n <= Math.max(1, minute - s.minute)).sort((x, y) => y.n - x.n)[0] ?? actionsOf(m, s).find((x) => x.t === 'back');
    if (!a) break;
    out.push(label(a));
    s = step(m, s, a).state;
  }
  return out;
}

/**
 * Where a site's condition is evaluated, as a play from a new game (§5's reproductions). Its owner's
 * own witness where that shows the evaluation (a choice's text is read as it is taken, so the choice
 * is taken; a puzzle's text at the outcome whose list holds it); otherwise a place where the engine
 * reads it whatever its value: the scene that lists a choice, the minute an event is checked, 03:33
 * for the lights-out rules, the act before's next 03:33 for an act, the next 02:47 for a phantom (while
 * its entry is unknown) and the loop's own text, the choice an achievement is tied to (the others are
 * checked after every action). A text read only when its owner fires (an event's, a lights-out rule's)
 * has no place but its owner's witness. Null where none is witnessed.
 */
export function readPlace(m: Model, site: { site: string; owner: string; cond: string; part?: AuditSite['part'] }, witnesses: ReadonlyMap<string, FullWitness>): Place | null {
  const [kind, rest = ''] = site.owner.split(/:(.*)/su, 2) as [string, string?];
  const from = (item: string, what: string, then: string[] = []): Place | null => {
    const w = witnesses.get(item);
    return w ? { labels: [...w.path.map(label), ...then], ...(w.extra ? { extra: w.extra } : {}), what } : null;
  };
  const sceneOf = (choice: string) => m.content.scenes.find((sc) => sc.choices.some((c) => c.id === choice))?.id;
  switch (site.site) {
    case 'choice.if':
      return from(`choice:${rest}`, `${rest} is on offer`) ?? from(`scene:${sceneOf(rest)}`, `${sceneOf(rest)} lists its choices`);
    case 'choice.text':
      return from(`choice:${rest}`, `taking ${rest}`, [`c:${rest}`]);
    case 'scene.text': {
      // A new game shows its first room inside newGameState, out of the audit's sight: play on to the next 02:47, which shows it again.
      const p = from(`scene:${rest}`, `${rest} is shown`);
      return p && p.labels.length === 0 ? { labels: waitLabels(m, 46), what: `the next 02:47, which shows ${rest} again` } : p;
    }
    case 'entry': {
      const [loc = '', scene = ''] = rest.split('->');
      const hub = m.content.locations.find((l) => l.id === loc)?.hub ?? '';
      return from(`scene:${scene}`, `arriving at ${loc}`) ?? from(`scene:${hub}`, `arriving at ${loc}`);
    }
    case 'event.if': {
      const ev = m.content.events.find((e) => e.id === rest);
      return from(`event:${rest}`, `${rest} fires`) ?? (ev ? { labels: waitLabels(m, ev.minute), what: `the clock reaches minute ${ev.minute}, where ${rest} is checked` } : null);
    }
    case 'event.text':
      // Read only when the event fires.
      return from(`event:${rest}`, `${rest} fires`);
    case 'lightsout.if':
      return from(`lightsout:${rest}`, `the dark falls on ${rest}`) ?? { labels: waitLabels(m, 46), what: '03:33, where the lights-out rules are checked in order' };
    case 'lightsout.text':
      // Read only when this rule is the one that holds.
      return from(`lightsout:${rest}`, `the dark falls on ${rest}`);
    case 'act.when': {
      // Read at each 03:33 of the act before it: the act's own witness ends where it was read and held;
      // otherwise the act before's witness, played on to its next 03:33.
      const n = Number(rest);
      const before = n === 2 ? [] : witnesses.get(`act:${n - 1}`)?.path.map(label);
      return from(`act:${n}`, `act ${n} opens`) ?? (before ? { labels: waitLabels(m, 46, before), what: `the next 03:33 in act ${n - 1}, where act ${n} is checked` } : null);
    }
    case 'phantom.when': {
      // Read at every 02:47 while its entry is unknown. A page a new game learns at once is read only there, inside newGameState.
      if (newGameState(m.content).known.some((k) => k.id === rest)) return { labels: [], atStart: true, what: `a new game's first 02:47, which learns ${rest}` };
      return { labels: waitLabels(m, 46), what: 'the next 02:47 (every 02:47 reads it while the page is unknown)' };
    }
    case 'loopStart':
      // Read at every 02:47; a new game's own is played inside newGameState, out of the audit's sight.
      return { labels: waitLabels(m, 46), what: 'the next 02:47 (every 02:47 reads it)' };
    case 'puzzle.text': {
      // The outcome whose list holds the text (all three share the owner).
      const outcome = site.part ?? 'solved';
      return from(`puzzle:${rest}:${outcome}`, `${rest} is ${outcome}`);
    }
    case 'epilogue':
      return from(`ending:${rest}`, `the game ends: ${rest}`);
    case 'achievement.if': {
      // One tied to a choice is checked only as that choice is taken; the rest after every action.
      const choice = m.content.achievements.find((x) => x.id === rest)?.choice;
      if (choice) return from(`achievement:${rest}`, `${rest} is earned`) ?? from(`choice:${choice}`, `taking ${choice}, where ${rest} is checked`, [`c:${choice}`]);
      return from(`achievement:${rest}`, `${rest} is earned`) ?? { labels: waitLabels(m, 1), what: 'a new game\'s first action (achievements are checked after every action)' };
    }
    case 'aside.if':
      return from(`nb:${rest.split('#')[0]}`, `the entry ${rest.split('#')[0]} is in the notebook`);
    default:
      void kind;
      return null;
  }
}

/** Where an atom is written, as a play from a new game: the writer's own witness (a choice, then taking it; a puzzle result; an event; a rule; entering a scene; a new game's 02:47). */
export function writePlace(by: string, witnesses: ReadonlyMap<string, FullWitness>): Place | null {
  const [kind, id = ''] = by.split(/:(.*)/su, 2) as [string, string?];
  if (kind === 'loopStart') return { labels: [], what: `a new game's 02:47 sets it (${by})` };
  const item = kind === 'choice' ? `choice:${id}` : kind === 'puzzle.solve' ? `puzzle:${id}:solved` : kind === 'puzzle.fail' ? `puzzle:${id}:failed` : kind === 'scene.enter' ? `scene:${id}` : ['event', 'lightsout'].includes(kind) ? by : null;
  const w = item ? witnesses.get(item) : undefined;
  if (!w) return null;
  return { labels: [...w.path.map(label), ...(kind === 'choice' ? [`c:${id}`] : [])], what: `sets it (${by})` };
}
