/**
 * The playtester's state key and its model of a step (scripts/playtester, docs/PLAYTEST_PLAN.md §4.2,
 * §4.3): the copy, the slim state, the key's reductions, and the outputs' determinism.
 */
import { describe, expect, it } from 'vitest';
import { CONTENT } from '../src/content/index.ts';
import { newGameState } from '../src/engine/engine.ts';
import type { GameState } from '../src/engine/types.ts';
import { actionsOf, cloneState, label, makeModel, start, step } from '../scripts/playtester/lib/actions.ts';
import { analyse } from '../scripts/playtester/lib/analysis.ts';
import { canonical, fnv64, keyOf, keys, sha128, slim } from '../scripts/playtester/lib/key.ts';
import { stable } from '../scripts/playtester/lib/output.ts';

const a = analyse(CONTENT);
const m = makeModel(CONTENT, a);

/** A deterministic walk: always the first action on offer that isn't a wait, else a wait. */
function walk(n: number): GameState[] {
  const out: GameState[] = [];
  let s = start(m, () => newGameState(m.observing, [], {})).state;
  for (let i = 0; i < n; i++) {
    const offered = actionsOf(m, s);
    const pick = offered[i % offered.length]!;
    const r = step(m, s, pick);
    out.push(r.full!);
    s = r.state;
    if (s.ending) break;
  }
  return out;
}

describe('playtester: copying a state', () => {
  it('copies every field, deeply, as structuredClone does', () => {
    for (const s of walk(40)) {
      const c = cloneState(s);
      expect(Object.keys(c).sort()).toEqual(Object.keys(s).sort());
      expect(c).toEqual(structuredClone(s));
      // Deep: no object or array is shared with the original, at any depth (a field left to the spread would be).
      const shared = (x: unknown, y: unknown, at: string): void => {
        if (x === null || typeof x !== 'object') return;
        expect(x, at).not.toBe(y);
        for (const k of Object.keys(x)) shared((x as Record<string, unknown>)[k], (y as Record<string, unknown>)[k], `${at}.${k}`);
      };
      for (const k of Object.keys(s) as Array<keyof GameState>) shared(c[k], s[k], k);
    }
  });
});

describe('playtester: the key', () => {
  const states = walk(40);
  it('is unchanged by slimming, and stable', () => {
    for (const s of states) {
      expect(keyOf(a, slim(a, s), false)).toBe(keyOf(a, s, false));
      expect(keys(a, s).key).toBe(keyOf(a, s));
    }
  });
  it('tells apart states that differ in anything a condition reads', () => {
    const s = states[5]!;
    for (const change of [(x: GameState) => (x.minute += 1), (x: GameState) => x.flags.push('perfect.offered'), (x: GameState) => x.inventory.push('item.foil'), (x: GameState) => (x.act = 2)]) {
      const t = cloneState(s);
      change(t);
      expect(keyOf(a, t)).not.toBe(keyOf(a, s));
    }
  });
  it('folds the loop counter, and the strict key does not', () => {
    const s = cloneState(states[0]!);
    s.loop = 4;
    s.actLoop = 1;
    const t = cloneState(s);
    t.loop = 4 + a.thresholds.loopCycle;
    expect(keyOf(a, t)).toBe(keyOf(a, s));
    expect(keyOf(a, t, true)).not.toBe(keyOf(a, s, true));
    const u = cloneState(s);
    u.loop = 5;
    expect(keyOf(a, u)).not.toBe(keyOf(a, s));
  });
  it('ignores ids no condition reads, unless strict', () => {
    const s = cloneState(states[3]!);
    const t = cloneState(s);
    t.known.push({ id: 'nb.nobody.reads.this', loop: 1, minute: 0 } as GameState['known'][number]);
    expect(keyOf(a, t)).toBe(keyOf(a, s));
    expect(keyOf(a, t, true)).not.toBe(keyOf(a, s, true));
  });
  it('has a canonical form with sorted sets', () => {
    const s = cloneState(states[2]!);
    const t = cloneState(s);
    t.flags = [...t.flags, 'b.flag', 'a.flag'];
    s.flags = [...s.flags, 'a.flag', 'b.flag'];
    expect(JSON.stringify(canonical(a, t))).toBe(JSON.stringify(canonical(a, s)));
  });
  it('hashes with two independent functions', () => {
    expect(sha128('x')).toMatch(/^[0-9a-f]{32}$/);
    expect(fnv64('x')).toMatch(/^[0-9a-f]{16}$/);
    expect(fnv64('x')).toBe(fnv64('x'));
    expect(new Set(['a', 'b', 'ab', 'ba', ''].map(fnv64)).size).toBe(5);
  });
});

describe('playtester: a step', () => {
  it('records what the engine shows, through its own methods', () => {
    const first = start(m, () => newGameState(m.observing, [], {}));
    expect(first.obs.scenes).toEqual([CONTENT.locations.find((l) => l.id === CONTENT.start.location)!.hub]);
    const wait = actionsOf(m, first.state).find((x) => x.t === 'wait')!;
    const r = step(m, first.state, wait);
    expect(r.state.minute).toBeGreaterThan(first.state.minute);
    expect(label(wait)).toMatch(/^wait:\d+$/);
  });
  it('refuses an action that is not on offer', () => {
    const first = start(m, () => newGameState(m.observing, [], {}));
    expect(() => step(m, first.state, { t: 'c', id: 'no.such.choice' })).toThrow();
  });
});

describe('playtester: output', () => {
  it('writes JSON with sorted keys, the same however it was built', () => {
    const x = stable({ b: 1, a: { d: [1, 2], c: null }, e: [{ z: 1, y: 2 }] });
    const y = stable({ e: [{ y: 2, z: 1 }], a: { c: null, d: [1, 2] }, b: 1 });
    expect(x).toBe(y);
    expect(JSON.parse(x)).toEqual({ a: { c: null, d: [1, 2] }, b: 1, e: [{ y: 2, z: 1 }] });
    expect(stable(Infinity)).toBe('null');
  });
});
