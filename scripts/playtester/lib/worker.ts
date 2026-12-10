/**
 * A worker thread for the pool in `pool.ts`: it explores nights (`night.ts`) and pursues items
 * (`goal.ts`, always with the strict key). It builds its own models from the content, so nothing but
 * plain data crosses the thread boundary.
 */
import { parentPort, workerData } from 'node:worker_threads';
import { CONTENT } from '../../../src/content/index.ts';
import type { GameState } from '../../../src/engine/types.ts';
import { makeModel } from './actions.ts';
import { analyse } from './analysis.ts';
import { pursue, type GoalOptions, type GoalStart } from './goal.ts';
import { counters } from './key.ts';
import { exploreNight, type NightInput } from './night.ts';

const { strict } = workerData as { strict: boolean };
const analysis = analyse(CONTENT);
const model = makeModel(CONTENT, analysis, strict);
const strictModel = strict ? model : makeModel(CONTENT, analysis, true);
const ks = counters(model.analysis, model.content.obsession);

export type Task =
  | ({ kind: 'night'; index: number; known: string[] } & Omit<NightInput, 'known' | 'counters'>)
  | { kind: 'goal'; index: number; item: string; first: GameState; starts: GoalStart[]; opts: GoalOptions };

parentPort!.on('message', (task: Task) => {
  if (task.kind === 'night') {
    const { index, known, kind: _k, ...rest } = task;
    parentPort!.postMessage({ index, out: exploreNight(model, { ...rest, known: new Set(known), counters: ks }) });
  } else {
    parentPort!.postMessage({ index: task.index, out: pursue(strictModel, task.item, task.first, task.starts, task.opts) });
  }
});
