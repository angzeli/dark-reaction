/**
 * The idle player (docs/PLAYTEST_PLAN.md §4.4): from a new game, wait every night out and do nothing
 * else. The loop counter then grows without bound, so a search that followed it would never end. The
 * key folds the counter (min(loop, cap), (loop − 1) mod cycle, min(loop − actLoop, cap)), so the
 * 02:47 keys must repeat within `cap + cycle` nights; this finds where, and reports the counter as
 * unbounded and closed by the key, instead of following it.
 */
import type { GameState } from '../../../src/engine/types.ts';
import { keys } from './key.ts';
import { waitOut } from './goal.ts';
import type { Action, Model } from './actions.ts';

export interface IdleCycle {
  /** The 02:47 key repeats: night `from` (loop `loopFrom`) looks like night `to` (loop `loopTo`). */
  repeats: { from: number; to: number; loopFrom: number; loopTo: number } | null;
  /** Or waiting ends the game (an ending reached by doing nothing). */
  ending: string | null;
  /** Or waiting stopped being possible. */
  stuck: boolean;
  nights: number;
  path: Action[];
}

export function idleCycle(m: Model, first: GameState, limit = 100): IdleCycle {
  const seen = new Map<string, { night: number; loop: number }>();
  const path: Action[] = [];
  let cur = first;
  for (let night = 0; night <= limit; night++) {
    const { key } = keys(m.analysis, cur, m.strict);
    const was = seen.get(key);
    if (was) return { repeats: { from: was.night, to: night, loopFrom: was.loop, loopTo: cur.loop }, ending: null, stuck: false, nights: night, path };
    seen.set(key, { night, loop: cur.loop });
    const steps = waitOut(m, cur);
    if (steps.length === 0) return { repeats: null, ending: null, stuck: true, nights: night, path };
    for (const s of steps) path.push(s.action);
    cur = steps.at(-1)!.result.state;
    if (cur.ending) return { repeats: null, ending: cur.ending, stuck: false, nights: night + 1, path };
  }
  return { repeats: null, ending: null, stuck: false, nights: limit, path };
}
