/**
 * After the waves: goal searches in rounds (docs/PLAYTEST_PLAN.md §4.5). Each round pursues every
 * item still unwitnessed (`goal.ts`), from the explored 02:47 states and the ends of every witness so
 * far. Each path found is replayed through the model, and every item it shows on the way is offered
 * as a witness (the shortest still wins), whose end is a start in the next round. The rounds stop
 * when one finds nothing new, or at the limit. Goal searches use the strict key: a start may lack ids
 * the exact key dropped, which changes nothing that decides play (§4.3).
 */
import type { GameState } from '../../../src/engine/types.ts';
import { label, type Action, type Model } from './actions.ts';
import { endpoints, observeAlong, pursue, type GoalOptions, type GoalResult, type GoalStart } from './goal.ts';
import { better, type FullWitness, type SearchResult } from './search.ts';

export interface ChaseOptions extends GoalOptions {
  /** Rounds at most. */
  rounds: number;
  /** Pursue a round's items on worker threads (results in item order either way). */
  pursue?: (items: readonly string[], first: GameState, starts: readonly GoalStart[], opts: GoalOptions) => Promise<GoalResult[]>;
  /** Add a found path's nights to the night graph (the search's own model must do it: `search.ts` linkPath). */
  link?: (path: readonly Action[], source: string) => void;
}

export interface ChaseResult {
  rounds: Array<{ tried: number; found: string[]; witnessed: number }>;
  /** Items still unwitnessed after the last round, with how near the last search came. */
  unfound: Array<{ item: string; nearest: number; expanded: number }>;
}

/** Run the rounds, adding to `sr`'s witnesses, endings and scene edges in place. */
export async function chase(m: Model, sr: SearchResult, universe: readonly string[], opts: ChaseOptions): Promise<ChaseResult> {
  const first = sr.nodes[0]!.state;
  // Each round starts from the explored 02:47 states and the end of every witness so far.
  const startsNow = (): GoalStart[] => [...sr.nodes.map((n) => ({ state: n.state, path: n.path })), ...endpoints(m, first, [...sr.witnesses.values()].map((w) => w.path))];
  const run = opts.pursue ?? (async (items, f, st, o) => items.map((item) => pursue(m, item, f, st, o)));
  const rounds: ChaseResult['rounds'] = [];
  let last: GoalResult[] = [];
  const offer = (w: FullWitness) => {
    const was = sr.witnesses.get(w.item);
    if (!was || better(w, was)) sr.witnesses.set(w.item, w);
    if (w.item.startsWith('ending:')) {
      const id = w.item.slice(7);
      const e = sr.endings.get(id);
      if (!e || better(w, e)) sr.endings.set(id, w);
    }
  };
  for (let round = 0; round < opts.rounds; round++) {
    const missing = universe.filter((i) => !sr.witnesses.has(i));
    if (missing.length === 0) break;
    last = await run(missing, first, startsNow(), { budget: opts.budget, candidates: opts.candidates });
    const found: string[] = [];
    const before = sr.witnesses.size;
    last.forEach((g) => {
      if (!g.found || !g.path) return;
      found.push(g.item);
      const along = observeAlong(m, first, g.path);
      for (const s of along.seen) offer({ item: s.item, path: g.path.slice(0, s.upTo), nights: s.nights, via: 'goal', ...(s.extra ? { extra: s.extra } : {}) });
      for (const e of along.sceneEdges) sr.sceneEdges.add(e);
      opts.link?.(g.path, `goal:${g.item}`);
    });
    rounds.push({ tried: missing.length, found, witnessed: sr.witnesses.size - before });
    if (found.length === 0) break;
  }
  const unfound = universe
    .filter((i) => !sr.witnesses.has(i))
    .map((item) => {
      const g = last.find((x) => x.item === item);
      return { item, nearest: g?.nearest ?? Infinity, expanded: g?.expanded ?? 0 };
    });
  return { rounds, unfound };
}

/** A witness's actions as labels, for the outputs. */
export const labels = (path: readonly Action[]): string[] => path.map(label);
