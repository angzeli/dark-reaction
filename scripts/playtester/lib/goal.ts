/**
 * Goal searches (docs/PLAYTEST_PLAN.md §4.5). For an item the waves didn't witness, a best-first
 * search from the explored 02:47 states towards the condition that would show it, with the same
 * `step` as everything else, until the item is observed or the budget is spent.
 *
 * States are ranked by a distance to that condition: each unmet atom counts 1, or how far a counter
 * is short of its threshold; an unmet id (a flag, an entry, an item…) adds half the distance to the
 * nearest thing that writes it, one level down; and an atom only a later night can meet pulls towards
 * 03:33. Ties go to fewer actions, then key. Besides the actions of §4.2, a search may *wait the night
 * out* (Back to the hub, then the longest waits that fit; leave a puzzle the dark opens at once) as
 * one move, which is recorded as the real actions it takes. A goal search that fails proves nothing:
 * the item stays unknown until G2's proofs say otherwise.
 */
import { holds, uncorrectedFudges } from '../../../src/engine/conditions.ts';
import type { Cond, Content, GameState } from '../../../src/engine/types.ts';
import { actionsOf, label, outsideFind, stateShows, step, type Action, type Model, type StepResult } from './actions.ts';
import { atomOf, kindOf, type Analysis } from './analysis.ts';
import { keys } from './key.ts';
import { sceneMoves, transitionItems } from './night.ts';

const all = (...cs: Array<Cond | null | undefined>): Cond => {
  const kept = cs.filter((c): c is Cond => !!c);
  return kept.length === 1 ? kept[0]! : { all: kept };
};
const anyOf = (cs: Cond[]): Cond | null => (cs.length === 0 ? null : cs.length === 1 ? cs[0]! : { any: cs });
/** Lights-out rules match at 03:33. */
const LATE: Cond = { minuteGte: 40 };

interface Enablers {
  /** Moves between two scenes in the content's scene graph, conditions ignored (a lower bound). */
  moves(from: string, to: string): number;
  /** A location's hub. */
  hub(location: string): string;
  choice(id: string): Cond | null;
  event(id: string): Cond | null;
  rule(id: string): Cond | null;
  openers(puzzle: string): Cond[];
  scene(id: string): Cond | null;
  atom(atom: string): Cond | null;
  /** What raises a counter by one: `fragment`, `fudge` or `chase`. */
  raise(kind: 'fragment' | 'fudge' | 'chase'): Cond | null;
}

const cache = new WeakMap<Content, Enablers>();

/** What makes each thing happen, as conditions on the state one action before (content-derived, cached). */
function enablers(content: Content, analysis: Analysis): Enablers {
  const hit = cache.get(content);
  if (hit) return hit;
  const choiceIn = new Map<string, Cond>();
  for (const s of content.scenes) {
    for (const c of s.choices) choiceIn.set(c.id, all({ scene: s.id }, c.if, c.once === 'loop' ? { not: { used: c.id } } : null));
  }
  const choice = (id: string) => choiceIn.get(id) ?? null;
  const event = (id: string) => {
    const e = content.events.find((x) => x.id === id);
    return e ? all(e.if, { minuteGte: e.minute }, e.until !== undefined ? { minuteLt: e.until } : null) : null;
  };
  const rule = (id: string) => {
    const r = content.lightsOut.find((x) => x.id === id);
    return r ? all(r.if, LATE) : null;
  };
  const openers = (puzzle: string): Cond[] => [
    ...analysis.puzzleFacts.openers.filter((o) => o.puzzle === puzzle).map((o) => choice(o.choice)!),
    ...analysis.puzzleFacts.darkPuzzles.filter((o) => o.puzzle === puzzle).map((o) => rule(o.rule)!),
  ];
  const sceneConds = new Map<string, Cond | null>();
  for (const s of content.scenes) {
    const ways: Cond[] = [];
    for (const from of content.scenes) {
      for (const c of from.choices) if (c.to === s.id || (c.effects ?? []).some((e) => 'scene' in e && e.scene === s.id)) ways.push(choice(c.id)!);
    }
    for (const l of content.locations) for (const e of l.entry ?? []) if (e.scene === s.id) ways.push(all(e.if, { at: l.id }));
    // A hub: Back (or a `hub` effect) from inside its location, travel from another hub, a `go` effect, and 03:33 for the start's.
    const home = content.locations.find((l) => l.hub === s.id);
    if (home) {
      ways.push({ at: home.id });
      for (const l of content.locations) if (l.id !== home.id) ways.push({ scene: l.hub });
      for (const from of content.scenes) for (const c of from.choices) if ((c.effects ?? []).some((e) => 'go' in e && e.go === home.id)) ways.push(choice(c.id)!);
      if (home.id === content.start.location) ways.push(LATE);
    }
    sceneConds.set(s.id, anyOf(ways));
  }
  const byWriter = (by: string): Cond | null => {
    const kind = by.slice(0, by.indexOf(':'));
    const id = by.slice(by.indexOf(':') + 1);
    if (kind === 'choice') return choice(id);
    if (kind === 'event') return event(id);
    if (kind === 'lightsout') return rule(id);
    if (kind === 'puzzle.solve' || kind === 'puzzle.fail') return anyOf(openers(id));
    if (kind === 'scene.enter') return sceneConds.get(id) ?? null;
    return null;
  };
  const atoms = new Map<string, Cond[]>();
  for (const w of analysis.writes) {
    if (w.kind !== 'set') continue;
    const c = byWriter(w.by);
    if (c) atoms.set(w.atom, [...(atoms.get(w.atom) ?? []), c]);
  }
  const raisers = { fragment: [] as Cond[], fudge: [] as Cond[], chase: [] as Cond[] };
  const raises = (effects: readonly object[] | undefined, c: Cond | null) => {
    for (const e of effects ?? []) for (const k of ['fragment', 'fudge', 'chase'] as const) if (c && k in e) raisers[k].push(c);
  };
  for (const sc of content.scenes) for (const c of sc.choices) raises(c.effects, choice(c.id));
  for (const e of content.events) raises(e.effects, event(e.id));
  for (const r of content.lightsOut) raises(r.effects, rule(r.id));
  for (const p of content.puzzles) raises([...p.onSolve, ...(p.onFail ?? [])], anyOf(openers(p.id)));
  // The scene graph with every condition ignored: choices' targets, scene, hub and go effects, Back,
  // and travel from every hub to every other location's hub and entry scenes.
  const hubs = new Map<string, string>(content.locations.map((l) => [l.id, l.hub]));
  const arrive = (loc: string) => [hubs.get(loc)!, ...(content.locations.find((l) => l.id === loc)?.entry ?? []).map((e) => e.scene)];
  const next = new Map<string, Set<string>>();
  for (const sc of content.scenes) {
    const out = new Set<string>();
    for (const c of sc.choices) {
      if (c.to) out.add(c.to);
      for (const e of c.effects ?? []) {
        if ('scene' in e) out.add(e.scene);
        if ('hub' in e) for (const x of arrive(sc.location)) out.add(x);
        if ('go' in e) for (const x of arrive(e.go)) out.add(x);
      }
    }
    if (!sc.hub && !sc.noBack) out.add(hubs.get(sc.location)!);
    if (sc.hub) for (const l of content.locations) if (l.id !== sc.location) for (const x of arrive(l.id)) out.add(x);
    next.set(sc.id, out);
  }
  const far = new Map<string, Map<string, number>>();
  const moves = (from: string, to: string): number => {
    let d = far.get(from);
    if (!d) {
      d = new Map([[from, 0]]);
      for (const q = [from]; q.length; ) {
        const x = q.shift()!;
        for (const y of next.get(x) ?? []) {
          if (d.has(y)) continue;
          d.set(y, d.get(x)! + 1);
          q.push(y);
        }
      }
      far.set(from, d);
    }
    return d.get(to) ?? Infinity;
  };
  const out: Enablers = {
    moves,
    hub: (l) => hubs.get(l)!,
    choice,
    event,
    rule,
    openers,
    scene: (id) => sceneConds.get(id) ?? null,
    atom: (a) => {
      const kind = kindOf(a);
      if (kind === 'scene') return sceneConds.get(a.slice(6)) ?? null;
      if (kind === 'used' || kind === 'usedEver') return choice(a.slice(kind.length + 1));
      return anyOf(atoms.get(a) ?? []);
    },
    raise: (k) => anyOf(raisers[k]),
  };
  cache.set(content, out);
  return out;
}

/** The condition under which an item can be observed within about one action: `any` over everything that can show it. */
export function enabling(content: Content, analysis: Analysis, item: string): Cond | null {
  const en = enablers(content, analysis);
  const kind = item.slice(0, item.indexOf(':'));
  const id = item.slice(item.indexOf(':') + 1);
  const any: Cond[] = [];
  const push = (c: Cond | null | undefined) => {
    if (c) any.push(c);
  };
  const atom = (a: string) => push(en.atom(a));
  switch (kind) {
    case 'choice':
      push(en.choice(id));
      break;
    case 'scene':
      push(en.scene(id));
      break;
    case 'event':
      push(en.event(id));
      break;
    case 'lightsout':
      push(en.rule(id));
      break;
    case 'phantom':
      for (const p of content.phantoms) if (p.entry === id) push(p.when);
      break;
    case 'nb':
      atom(`know:${id}`);
      for (const p of content.phantoms) if (p.entry === id) push(p.when);
      break;
    case 'anomaly':
      atom(`anomaly:${id}`);
      break;
    case 'achievement':
      for (const a of content.achievements) {
        if (a.id !== id) continue;
        if (a.choice) push(all(en.choice(a.choice), a.if));
        else if (a.if) push(a.if);
        for (const x of content.anomalies) if (x.achievement === id) atom(`anomaly:${x.id}`);
      }
      break;
    case 'ending':
      for (const s of content.scenes) for (const c of s.choices) if ((c.effects ?? []).some((e) => 'ending' in e && e.ending === id)) push(en.choice(c.id));
      for (const r of content.lightsOut) if (r.ending === id) push(en.rule(r.id));
      for (const p of content.puzzles) if ([...p.onSolve, ...(p.onFail ?? [])].some((e) => 'ending' in e && e.ending === id)) any.push(...en.openers(p.id));
      // The engine's own: 03:33 with obsession at its ceiling, late enough (engine.ts reset; the loop before it turns).
      if (id === 'infinite') push(all({ obsessionGte: content.obsession.infinite }, { loopGte: content.obsession.infiniteFromLoop }, LATE));
      break;
    case 'puzzle':
      any.push(...en.openers(id.slice(0, id.indexOf(':'))));
      break;
    case 'aside':
      for (const n of content.notebook) for (const a of n.asides ?? []) if (a.key === id) push(all({ know: n.id }, a.if));
      break;
    case 'act':
      for (const a of content.acts) if (`${a.act}` === id) push(a.when);
      break;
    case 'text': {
      for (const s of content.scenes) {
        // A scene's text is shown on arriving, so the move before is what's wanted.
        const arrive = en.scene(s.id);
        // (No known way in: the text has no enabler, rather than an unconditional one.)
        if (arrive) for (const r of s.text) if (r.key === id) push(all(arrive, r.if));
        for (const c of s.choices) for (const r of c.text ?? []) if (r.key === id) push(all(en.choice(c.id), r.if));
      }
      for (const e of content.events) for (const r of e.text) if (r.key === id) push(all(en.event(e.id), r.if));
      for (const x of content.lightsOut) for (const r of x.text ?? []) if (r.key === id) push(all(en.rule(x.id), r.if));
      for (const p of content.puzzles) {
        for (const r of [...(p.solvedText ?? []), ...(p.failedText ?? []), ...(p.leftText ?? [])]) if (r.key === id) any.push(...en.openers(p.id).map((o) => all(o, r.if)));
      }
      for (const e of content.endings) {
        const ending = e.epilogue.some((r) => r.key === id) ? enabling(content, analysis, `ending:${e.id}`) : null;
        if (ending) for (const r of e.epilogue) if (r.key === id) push(all(ending, r.if));
      }
      for (const r of content.loopStart) if (r.key === id) push(all(r.if, { minuteLt: 1 }));
      break;
    }
  }
  return anyOf(any);
}

/** Pulls towards 03:33 when only a later night can help: under half an atom. */
/** How many levels down an unmet id looks for what writes it. */
export let DEPTH = 1;
export const setDepth = (d: number) => {
  DEPTH = d;
};
const late = (s: GameState) => (46 - s.minute) / 100;

/** How far a state is from a condition (see the module comment). */
export function distance(content: Content, analysis: Analysis, c: Cond | null | undefined, s: GameState, depth = DEPTH): number {
  const en = enablers(content, analysis);
  const memo = new Map<string, number>();
  const d = (c: Cond | null | undefined, depth: number): number => {
    if (!c) return 0;
    if ('all' in c) return c.all.reduce((n, x) => n + d(x, depth), 0);
    if ('any' in c) return c.any.length ? Math.min(...c.any.map((x) => d(x, depth))) : 0;
    if ('not' in c) {
      if (!holds(c.not, s)) return 0;
      // A loop flag or a use is undone only by the next night.
      return 'lflag' in c.not || 'used' in c.not ? 1 + late(s) : 1;
    }
    if (holds(c, s)) return 0;
    // A counter short of its threshold: the shortfall, and half the way to the nearest thing that raises it.
    const short = (n: number, k: 'fragment' | 'fudge' | 'chase') => n + (depth > 0 ? Math.min(4, d(en.raise(k), depth - 1)) / 2 : 0);
    if ('loopGte' in c) return c.loopGte - s.loop + late(s);
    if ('loopsInActGte' in c) return c.loopsInActGte - (s.loop - s.actLoop) + late(s);
    if ('loopMod' in c) {
      const [k, r] = c.loopMod;
      return ((((r - ((s.loop - 1) % k)) % k) + k) % k) + late(s);
    }
    if ('minuteGte' in c) return 1 + (c.minuteGte - s.minute) / 100;
    if ('minuteLt' in c) return 1 + late(s);
    if ('actGte' in c) return c.actGte - s.act;
    if ('act' in c) return c.act > s.act ? c.act - s.act : 10;
    if ('fragmentsGte' in c) return short(c.fragmentsGte - s.fragments.length, 'fragment');
    if ('obsessionGte' in c) return short(c.obsessionGte - s.obsession, 'chase');
    if ('uncorrectedGte' in c) return short(c.uncorrectedGte - uncorrectedFudges(s), 'fudge');
    if ('fudgedEver' in c) return short(1, 'fudge');
    if ('scene' in c) return Math.min(5, en.moves(s.scene, c.scene));
    if ('at' in c) return Math.min(5, en.moves(s.scene, en.hub(c.at)));
    const atom = atomOf(c)!;
    if (depth <= 0 || ['ended', 'obsessionLt'].includes(kindOf(atom))) return 1;
    const k = `${depth}|${atom}`;
    let v = memo.get(k);
    if (v === undefined) {
      memo.set(k, 1);
      const w = en.atom(atom);
      v = w ? 1 + Math.min(4, d(w, depth - 1)) / 2 : 1;
      memo.set(k, v);
    }
    return v;
  };
  return d(c, depth);
}

/** Wait the night out from here: Back to a hub, the longest waits that fit, and leave at once a puzzle the dark opens. */
export function waitOut(m: Model, s: GameState): Array<{ action: Action; result: StepResult }> {
  const out: Array<{ action: Action; result: StepResult }> = [];
  const loop = s.loop;
  let cur = s;
  for (let guard = 0; cur.loop === loop && !cur.ending; guard++) {
    if (guard > 100) return [];
    const offered = actionsOf(m, cur);
    let a: Action | undefined;
    if (cur.puzzle) a = offered.find((x) => x.t === 'pz' && x.ending.kind === 'left' && x.ending.minutes === 0) ?? offered[0];
    else {
      const gap = 46 - cur.minute;
      a = offered.find((x) => x.t === 'wait' && x.n === (gap >= 10 ? 10 : gap >= 5 ? 5 : 1)) ?? offered.find((x) => x.t === 'back');
    }
    if (!a) return [];
    const result = step(m, cur, a);
    out.push({ action: a, result });
    cur = result.state;
  }
  return out;
}

export interface GoalStart {
  state: GameState;
  path: readonly Action[];
}

/**
 * The states at the ends of some paths from `first`, for goal searches to start from: the paths are
 * replayed in sorted order through the model, sharing prefixes, so memory stays one path deep.
 */
export function endpoints(m: Model, first: GameState, paths: ReadonlyArray<readonly Action[]>): GoalStart[] {
  const sorted = paths.map((p) => ({ p, labels: p.map(label) })).sort((a, b) => (a.labels.join(' ') < b.labels.join(' ') ? -1 : a.labels.join(' ') > b.labels.join(' ') ? 1 : 0));
  const stack: GameState[] = [first];
  let prev: string[] = [];
  const out: GoalStart[] = [];
  for (const { p, labels } of sorted) {
    let common = 0;
    while (common < prev.length && common < labels.length && prev[common] === labels[common]) common++;
    stack.length = common + 1;
    for (let i = common; i < p.length; i++) stack.push(step(m, stack[i]!, p[i]!).state);
    prev = labels;
    out.push({ state: stack[p.length]!, path: p });
  }
  return out;
}

export interface GoalResult {
  item: string;
  found: boolean;
  /** From a new game. */
  path?: Action[];
  extra?: string;
  expanded: number;
  /** The nearest the search came, and the state and path there. */
  nearest: number;
  best?: { state: GameState; path: Action[] };
}

interface Entry {
  h: number;
  depth: number;
  key: string;
  state: GameState;
  root: number;
  parent: number;
  actions: Action[];
}

/** Search towards one item from the given states (the `roots` closest to it) with `budget` expansions. */
export function goalSearch(m: Model, item: string, starts: readonly GoalStart[], budget: number, roots = 8): GoalResult {
  const target = enabling(m.content, m.analysis, item);
  if (!target) return { item, found: false, expanded: 0, nearest: Infinity };
  const h = (s: GameState) => distance(m.content, m.analysis, target, s);
  const entries: Entry[] = [];
  const seen = new Set<string>();
  const open: number[] = [];
  const before = (a: Entry, b: Entry) => (a.h !== b.h ? a.h < b.h : a.depth !== b.depth ? a.depth < b.depth : a.key < b.key);
  const push = (e: Entry) => {
    entries.push(e);
    open.push(entries.length - 1);
    for (let i = open.length - 1; i > 0; ) {
      const p = (i - 1) >> 1;
      if (!before(entries[open[i]!]!, entries[open[p]!]!)) break;
      [open[i], open[p]] = [open[p]!, open[i]!];
      i = p;
    }
  };
  const pop = (): number => {
    const top = open[0]!;
    const last = open.pop()!;
    if (open.length) {
      open[0] = last;
      for (let i = 0; ; ) {
        const l = 2 * i + 1;
        const r = l + 1;
        let x = i;
        if (l < open.length && before(entries[open[l]!]!, entries[open[x]!]!)) x = l;
        if (r < open.length && before(entries[open[r]!]!, entries[open[x]!]!)) x = r;
        if (x === i) break;
        [open[i], open[x]] = [open[x]!, open[i]!];
        i = x;
      }
    }
    return top;
  };
  const pathOf = (i: number, extra: Action[] = []): Action[] => {
    const out: Action[][] = [extra];
    let e = entries[i]!;
    while (e.parent >= 0) {
      out.push(e.actions);
      e = entries[e.parent]!;
    }
    return [...starts[e.root]!.path, ...out.reverse().flat()];
  };
  const ranked = starts
    .map((st, i) => ({ i, h: h(st.state), n: st.path.length, key: keys(m.analysis, st.state, m.strict).key }))
    .sort((a, b) => a.h - b.h || a.n - b.n || (a.key < b.key ? -1 : 1));
  for (const r of ranked.slice(0, roots)) {
    if (seen.has(r.key)) continue;
    seen.add(r.key);
    push({ h: r.h, depth: 0, key: r.key, state: starts[r.i]!.state, root: r.i, parent: -1, actions: [] });
  }
  let nearest = Infinity;
  let bestAt = -1;
  let expanded = 0;
  while (open.length && expanded < budget) {
    const i = pop();
    const e = entries[i]!;
    expanded++;
    if (e.h < nearest) {
      nearest = e.h;
      bestAt = i;
    }
    const shows = stateShows(m, e.state);
    if (shows.offered.some((x) => `choice:${x}` === item) || shows.asides.some((x) => `aside:${x}` === item)) return { item, found: true, path: pathOf(i), expanded, nearest: 0 };
    for (const [ids, how] of [
      [shows.consoleFinds, 'console'],
      [shows.keyFinds, 'keys'],
    ] as const) {
      for (const id of ids) if (outsideFind(m, e.state, id).includes(item)) return { item, found: true, path: pathOf(i), extra: `${how}:${id}`, expanded, nearest: 0 };
    }
    const moves: Array<Array<{ action: Action; result: StepResult }>> = [];
    for (const a of actionsOf(m, e.state)) {
      try {
        moves.push([{ action: a, result: step(m, e.state, a) }]);
      } catch {
        // An action the engine refuses is the explorer's finding to report, not this search's.
      }
    }
    if (!e.state.puzzle && !e.state.ending) {
      let night: Array<{ action: Action; result: StepResult }> = [];
      try {
        night = waitOut(m, e.state);
      } catch {
        // As above.
      }
      if (night.length > 1) moves.push(night);
    }
    for (const move of moves) {
      const done: Action[] = [];
      let hit = false;
      for (const { action, result } of move) {
        done.push(action);
        if ([...transitionItems(result.obs), `act:${result.state.act}`].includes(item)) {
          hit = true;
          break;
        }
      }
      if (hit) return { item, found: true, path: pathOf(i, done), expanded, nearest: 0 };
      const r = move.at(-1)!.result;
      if (r.state.ending || seen.has(r.key)) continue;
      seen.add(r.key);
      push({ h: h(r.state), depth: e.depth + move.length, key: r.key, state: r.state, root: e.root, parent: i, actions: done });
    }
  }
  return { item, found: false, expanded, nearest, ...(bestAt >= 0 ? { best: { state: entries[bestAt]!.state, path: pathOf(bestAt) } } : {}) };
}

/**
 * Play a list of actions loosely: a choice no longer on offer is replaced by an offered one of its
 * family (its first two id segments, as a shortcut is named), or else skipped, and a puzzle result
 * by the quickest of the same kind on offer (or leaving). Returns the actions really taken,
 * the state after each, and the first index at which `item` was observed (or -1).
 */
function loose(m: Model, from: GameState, actions: readonly Action[], item: string, tail: boolean): { taken: Action[]; states: GameState[]; hit: number; extra?: string } {
  const taken: Action[] = [];
  const states: GameState[] = [from];
  let cur = from;
  const check = (): string | undefined => {
    const shows = stateShows(m, cur);
    if (shows.offered.some((x) => `choice:${x}` === item) || shows.asides.some((x) => `aside:${x}` === item)) return '';
    for (const [ids, how] of [
      [shows.consoleFinds, 'console'],
      [shows.keyFinds, 'keys'],
    ] as const) {
      for (const id of ids) if (outsideFind(m, cur, id).includes(item)) return `${how}:${id}`;
    }
    return undefined;
  };
  const take = (a: Action): boolean => {
    const r = step(m, cur, a);
    taken.push(a);
    cur = r.state;
    states.push(cur);
    return [...transitionItems(r.obs), `act:${r.state.act}`].includes(item);
  };
  let x = check();
  if (x !== undefined) return { taken, states, hit: 0, ...(x ? { extra: x } : {}) };
  for (const want of actions) {
    if (cur.ending) break;
    const offered = actionsOf(m, cur);
    let a = offered.find((o) => label(o) === label(want));
    if (!a && want.t === 'c') {
      // On a later night a choice is often offered as its shortcut (`nmr.ups` as `nmr.ups.again`): take one of the same family.
      const family = want.id.split('.').slice(0, 2).join('.');
      a = offered.find((o) => o.t === 'c' && o.id !== want.id && o.id.startsWith(`${family}.`) && o.id.split('.').length > 2);
    }
    if (!a && want.t === 'pz' && cur.puzzle) {
      const same = offered.filter((o) => o.t === 'pz' && o.ending.kind === want.ending.kind);
      a = same[0] ?? offered.find((o) => o.t === 'pz' && o.ending.kind === 'left');
    }
    if (!a) continue;
    if (take(a)) return { taken, states, hit: taken.length };
    x = check();
    if (x !== undefined) return { taken, states, hit: taken.length, ...(x ? { extra: x } : {}) };
  }
  if (tail && !cur.ending && cur.minute > 0) {
    for (const { action, result } of waitOut(m, cur)) {
      taken.push(action);
      cur = result.state;
      states.push(cur);
      if ([...transitionItems(result.obs), `act:${result.state.act}`].includes(item)) return { taken, states, hit: taken.length };
      x = check();
      if (x !== undefined) return { taken, states, hit: taken.length, ...(x ? { extra: x } : {}) };
    }
  }
  return { taken, states, hit: -1 };
}

/**
 * Edits of near-miss paths, tried before the best-first search: each candidate path with one action
 * left out (the last `window` actions, latest first), with its last night played again after the
 * night ends, and both together. Every edit is played loosely through the model, and the night is
 * then waited out. Catches what a best-first search can't: a variant that needs something *not* done
 * earlier in the night (an atom that can't be undone), or the same night twice. Returns the first
 * edit that shows the item, in a fixed order.
 */
export function mutate(m: Model, item: string, first: GameState, candidates: ReadonlyArray<readonly Action[]>, window = 40): GoalResult | null {
  let tried = 0;
  // An edit the engine refuses fails like any other (an engine error is the explorer's finding).
  const play = (from: GameState, actions: readonly Action[], want: string, tail: boolean) => {
    try {
      return loose(m, from, actions, want, tail);
    } catch {
      return null;
    }
  };
  for (const path of candidates) {
    // The states along the path, to start each edit from the action before it, and the last night's actions.
    const along = play(first, path, '', false);
    if (!along || along.taken.length !== path.length) continue;
    // The last night begins after the last reset, not counting one the path's final action makes.
    let nightFrom = 0;
    for (let i = 1; i < along.states.length - 1; i++) if (along.states[i]!.loop !== along.states[i - 1]!.loop) nightFrom = i;
    const night = path.slice(nightFrom);
    const edits: Array<{ at: number; rest: Action[] }> = [];
    for (let i = path.length - 1; i >= Math.max(0, path.length - window); i--) edits.push({ at: i, rest: path.slice(i + 1) });
    edits.push({ at: path.length, rest: [] });
    for (const again of [false, true]) {
      for (const { at, rest } of edits) {
        if (at === path.length && !again) continue;
        tried++;
        const r1 = play(along.states[at]!, rest, item, true);
        // (`loose` waits the night out unless the edit already ends at a 02:47.)
        if (!r1) continue;
        if (r1.hit >= 0) return { item, found: true, path: [...path.slice(0, at), ...r1.taken.slice(0, r1.hit)], ...(r1.extra ? { extra: r1.extra } : {}), expanded: tried, nearest: 0 };
        if (!again) continue;
        const end = r1.states.at(-1)!;
        if (end.ending) continue;
        const r2 = play(end, night, item, true);
        if (r2 && r2.hit >= 0) return { item, found: true, path: [...path.slice(0, at), ...r1.taken, ...r2.taken.slice(0, r2.hit)], ...(r2.extra ? { extra: r2.extra } : {}), expanded: tried, nearest: 0 };
      }
    }
  }
  return null;
}

export interface GoalOptions {
  /** Best-first expansions per item. */
  budget: number;
  /** Near-miss paths to edit, before and after the best-first search. */
  candidates: number;
}

/**
 * Pursue one item: edit the witness paths that end nearest it, then search best-first from the
 * nearest starts, then edit the path to the nearest state that search reached.
 */
export function pursue(m: Model, item: string, first: GameState, starts: readonly GoalStart[], opts: GoalOptions): GoalResult {
  const target = enabling(m.content, m.analysis, item);
  if (!target) return { item, found: false, expanded: 0, nearest: Infinity };
  const near = starts
    .map((st, i) => ({ st, i, h: distance(m.content, m.analysis, target, st.state) }))
    .filter((x) => x.st.path.length > 0)
    .sort((a, b) => a.h - b.h || a.st.path.length - b.st.path.length || a.i - b.i)
    .slice(0, opts.candidates)
    .map((x) => x.st.path);
  const edited = mutate(m, item, first, near);
  if (edited) return edited;
  const g = goalSearch(m, item, starts, opts.budget);
  if (g.found || !g.best) return g;
  const again = mutate(m, item, first, [g.best.path]);
  return again ? { ...again, expanded: g.expanded + again.expanded } : g;
}

/** Everything a path shows, each with the length of the shortest prefix that shows it, and where it ends. */
export function observeAlong(
  m: Model,
  first: GameState,
  path: readonly Action[],
): { seen: Array<{ item: string; upTo: number; extra?: string; nights: number }>; end: GameState; sceneEdges: string[] } {
  const seen: Array<{ item: string; upTo: number; extra?: string; nights: number }> = [];
  const sceneEdges: string[] = [];
  let cur = first;
  let nights = 0;
  const shows = (i: number) => {
    const s = stateShows(m, cur);
    for (const x of s.offered) seen.push({ item: `choice:${x}`, upTo: i, nights });
    for (const x of s.asides) seen.push({ item: `aside:${x}`, upTo: i, nights });
    for (const id of s.consoleFinds) for (const item of outsideFind(m, cur, id)) seen.push({ item, upTo: i, extra: `console:${id}`, nights });
    for (const id of s.keyFinds) for (const item of outsideFind(m, cur, id)) seen.push({ item, upTo: i, extra: `keys:${id}`, nights });
  };
  shows(0);
  path.forEach((a, i) => {
    const r = step(m, cur, a);
    if (r.state.loop !== cur.loop) nights++;
    sceneEdges.push(...sceneMoves(cur, a, r));
    cur = r.state;
    for (const item of [...transitionItems(r.obs), `act:${r.state.act}`]) seen.push({ item, upTo: i + 1, nights });
    shows(i + 1);
  });
  return { seen, end: cur, sceneEdges };
}
