/**
 * The playtester's puzzle model (scripts/playtester/lib/puzzles.ts, docs/PLAYTEST_PLAN.md §4.7): the
 * three-result reduction against the exact result sets, and the replay of a result's moves.
 */
import { describe, expect, it } from 'vitest';
import { CONTENT } from '../src/content/index.ts';
import { PUZZLE_LOGIC } from '../src/puzzles/logic.ts';
import { asks, exactResults, modelled, reducedResults, replayEnding, startFree, type PuzzleContext } from '../scripts/playtester/lib/puzzles.ts';

const DARK = new Set(CONTENT.lightsOut.flatMap((r) => (r.puzzle ? [r.puzzle] : [])));
/** A sample of start minutes (schlenk, at about 66,000 frame states, at fewer); 03:33 only for the puzzle the dark opens. */
const STARTS = (id: string) => (DARK.has(id) ? [46] : id === 'schlenk' ? [33, 45] : [0, 12, 30, 40, 45]);
/** Schlenk opens only in Act III, and its logic ignores the act. */
const ACTS = (id: string) => (id === 'schlenk' ? ([3] as const) : ([1, 3] as const));

describe('playtester: puzzle model', () => {
  it('models every puzzle the content has', () => {
    expect(modelled().sort()).toEqual(CONTENT.puzzles.map((p) => p.id).sort());
    for (const id of modelled()) expect(PUZZLE_LOGIC[id], id).toBeDefined();
  });

  for (const id of modelled()) {
    it(`${id}: the reduced results are the quickest of each kind the exact search finds`, () => {
      const items = asks(id);
      for (const start of STARTS(id)) {
        for (const act of ACTS(id)) {
          for (const carrying of items.length ? [[], items] : [[]]) {
            const ctx: PuzzleContext = { start, act, carrying };
            const exact = exactResults(id, ctx);
            const reduced = reducedResults(id, ctx);
            expect(reduced[0]!.kind).toBe('left');
            expect(reduced[0]!.minutes).toBe(0);
            for (const kind of ['solved', 'failed'] as const) {
              const quickest = exact.endings.filter((e) => e.kind === kind).sort((x, y) => x.minutes - y.minutes)[0];
              const r = reduced.find((e) => e.kind === kind);
              expect(r?.minutes, `${id} ${kind} from ${start} in act ${act}`).toBe(quickest?.minutes);
            }
            // Every reduced result replays through the logic to the result it claims.
            for (const e of reduced) expect(() => replayEnding(id, ctx, e)).not.toThrow();
            if (startFree(id)) expect(exact.monotone).toBe(true);
          }
        }
      }
    }, 30_000);
  }

  it('refuses to open a puzzle that counts minutes at 03:33', () => {
    const id = modelled().find((x) => !DARK.has(x))!;
    expect(() => exactResults(id, { start: 46, act: 1, carrying: [] })).toThrow(/03:33/);
  });

  it('rejects a result its moves do not reach', () => {
    const id = 'glovebox';
    const ctx: PuzzleContext = { start: 10, act: 1, carrying: [] };
    const solved = reducedResults(id, ctx).find((e) => e.kind === 'solved')!;
    expect(() => replayEnding(id, ctx, { ...solved, kind: 'failed', closing: 'button' })).toThrow();
    expect(() => replayEnding(id, ctx, { ...solved, minutes: solved.minutes + 1 })).toThrow();
  });
});
