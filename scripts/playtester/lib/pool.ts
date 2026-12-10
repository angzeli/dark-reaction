/**
 * Run tasks on worker threads: nights to explore (`night.ts`) and items to pursue (`goal.ts`).
 * Results come back in the order the tasks were given, whichever worker finishes first, so the merge
 * (and the run) is the same with one thread or many.
 */
import { Worker } from 'node:worker_threads';
import type { GameState } from '../../../src/engine/types.ts';
import type { GoalOptions, GoalResult, GoalStart } from './goal.ts';
import type { NightOutput } from './night.ts';

export interface Pool {
  explore(nights: Array<{ id: number; state: GameState; key: string; check: string }>, known: ReadonlySet<string>): Promise<NightOutput[]>;
  pursue(items: readonly string[], first: GameState, starts: readonly GoalStart[], opts: GoalOptions): Promise<GoalResult[]>;
  close(): Promise<void>;
}

export function pool(size: number, opts: { budget: number; selfCheck: number; strict: boolean; graph?: boolean }): Pool {
  const workers = Array.from({ length: size }, () => new Worker(new URL('./worker.ts', import.meta.url), { workerData: { strict: opts.strict } }));
  const run = <T>(tasks: object[]): Promise<T[]> => {
    const out: T[] = new Array(tasks.length);
    let next = 0;
    let done = 0;
    return new Promise((resolve, reject) => {
      if (tasks.length === 0) return resolve(out);
      const feed = (w: Worker) => {
        if (next >= tasks.length) return;
        const i = next++;
        w.postMessage({ index: i, ...tasks[i]! });
      };
      for (const w of workers) {
        w.removeAllListeners('message').removeAllListeners('error');
        w.on('message', (msg: { index: number; out: T }) => {
          out[msg.index] = msg.out;
          if (++done === tasks.length) resolve(out);
          else feed(w);
        });
        w.on('error', reject);
        feed(w);
      }
    });
  };
  return {
    explore(nights, known) {
      const knownList = [...known].sort();
      return run<NightOutput>(nights.map((n) => ({ kind: 'night', root: n.state, rootKey: n.key, rootCheck: n.check, budget: opts.budget, selfCheck: opts.selfCheck, graph: opts.graph ?? false, known: knownList })));
    },
    pursue(items, first, starts, goal) {
      return run<GoalResult>(items.map((item) => ({ kind: 'goal', item, first, starts, opts: goal })));
    },
    async close() {
      await Promise.all(workers.map((w) => w.terminate()));
    },
  };
}
