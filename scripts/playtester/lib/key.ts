/**
 * The state key (docs/PLAYTEST_PLAN.md §4.3, §4.4).
 *
 * Key = the first 128 bits of SHA-256 over a canonical JSON of the behaviour state: every field the
 * engine or a condition can read, set-like arrays sorted, ids no condition names left out, and the
 * unbounded loop counter reduced to what conditions can tell apart. A second, independent 64-bit
 * hash rides along so a SHA-256 match is checked twice.
 *
 * `strict` keeps every id and the loop exactly: the self-check compares the two.
 */
import { createHash } from 'node:crypto';
import { uncorrectedFudges } from '../../../src/engine/conditions.ts';
import type { GameState } from '../../../src/engine/types.ts';
import type { Analysis } from './analysis.ts';

const sorted = (xs: readonly string[]): string[] => [...xs].sort();

/** The canonical behaviour state, as the array that gets hashed. */
export function canonical(a: Analysis, s: GameState, strict = false): unknown[] {
  const t = a.thresholds;
  const known = s.known.map((k) => k.id);
  return [
    strict ? s.loop : Math.min(s.loop, t.loopCap),
    strict ? 0 : (s.loop - 1) % t.loopCycle,
    strict ? s.actLoop : Math.min(s.loop - s.actLoop, t.loopsInActCap),
    s.minute,
    s.act,
    s.location,
    s.scene,
    s.menu,
    sorted(s.inventory),
    sorted(s.flags),
    sorted(s.lflags),
    sorted(strict ? known : known.filter((id) => a.keep.know.has(id))),
    sorted(s.solved),
    sorted(strict ? s.usedLoop : s.usedLoop.filter((id) => a.onceLoop.has(id) || a.keep.used.has(id))),
    sorted(strict ? s.usedEver : s.usedEver.filter((id) => a.onceGame.has(id) || a.keep.usedEver.has(id))),
    sorted(s.firedEvents),
    sorted(s.fudges.map((f) => `${f.id}:${f.corrected ? 1 : 0}`)),
    strict ? s.fudgesEver : s.fudgesEver > 0 ? 1 : 0,
    sorted(s.fragments),
    s.obsession,
    s.chasedThisLoop,
    s.restedThisLoop,
    sorted(s.chaseUsed),
    sorted(s.restUsed),
    s.puzzle,
    s.darkRun,
    s.ending,
    sorted(strict ? s.anomalies : s.anomalies.filter((id) => a.keep.anomaly.has(id))),
  ];
}

/** The key: 32 hex digits (128 bits) of SHA-256. */
export function keyOf(a: Analysis, s: GameState, strict = false): string {
  return sha128(JSON.stringify(canonical(a, s, strict)));
}

export const sha128 = (text: string): string => createHash('sha256').update(text).digest('hex').slice(0, 32);

/**
 * An independent 64-bit hash, as 16 hex digits, to check SHA-256 matches with (§4.3): two 32-bit lanes,
 * FNV-1a and a multiply–rotate hash with other constants, over the same text.
 */
export function fnv64(text: string): string {
  let a = 0x811c9dc5;
  let b = 0x9747b28c;
  for (let i = 0; i < text.length; i++) {
    const c = text.charCodeAt(i);
    a = Math.imul(a ^ c, 0x01000193);
    b = Math.imul(b ^ c, 0x5bd1e995);
    b = (b << 13) | (b >>> 19);
  }
  b = Math.imul(b ^ (b >>> 15), 0x85ebca6b);
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/** Both hashes of one canonical text. */
export function keys(a: Analysis, s: GameState, strict = false): { key: string; check: string } {
  const text = JSON.stringify(canonical(a, s, strict));
  return { key: sha128(text), check: fnv64(text) };
}

/**
 * The working copy of a state the search keeps and expands: what nothing reads is dropped, so a
 * representative never carries history that could hide what a step observes (an entry already
 * learnt, an anomaly already found, an achievement already earned). Behaviour is unchanged: every
 * dropped value is one the key leaves out.
 */
export function slim(a: Analysis, s: GameState, strict = false): GameState {
  const out: GameState = {
    ...s,
    display: [],
    cards: [],
    loops: [],
    hints: {},
    margins: [],
    puzzleData: {},
    achievements: [],
    turns: 0,
  };
  if (!strict) {
    out.known = s.known.filter((k) => a.keep.know.has(k.id)).map((k) => ({ id: k.id, loop: 0, minute: 0 }));
    out.anomalies = s.anomalies.filter((id) => a.keep.anomaly.has(id));
    out.usedLoop = s.usedLoop.filter((id) => a.onceLoop.has(id) || a.keep.used.has(id));
    out.usedEver = s.usedEver.filter((id) => a.onceGame.has(id) || a.keep.usedEver.has(id));
    out.fudges = s.fudges.map((f) => ({ ...f, loop: 0 }));
  }
  return out;
}

/** A counter the key keeps, with the ceiling past which a state is reported and not expanded (§4.4). */
export interface Counter {
  name: string;
  value: (s: GameState) => number;
  ceiling: number;
  /** How the ceiling was found. */
  why: string;
}

/**
 * The numeric fields and their ceilings: the derived bound, or twice the largest threshold where none
 * is derived. A state past a ceiling is reported as an unbounded counter and not expanded. `loop` and
 * `fudgesEver` are in the key only in reduced form, so their raw values are watched, not keyed.
 */
export function counters(a: Analysis, obsession: { infinite: number; infiniteFromLoop: number }): Counter[] {
  const t = a.thresholds;
  const allLoop = Math.max(t.loopCap, ...(t.displayOnly['loopGte'] ?? []));
  // Each chase id raises obsession once a night, and 03:33 adds one more after a chase with no rest.
  const perNight = a.ids.chases + 1;
  // Entering a night it is below the obsession ending's threshold, or the night is too early for that ending to fire.
  const obsessionBound = Math.max(obsession.infinite - 1, (obsession.infiniteFromLoop - 1) * perNight) + perNight;
  return [
    { name: 'loop', value: (s) => s.loop, ceiling: 2 * allLoop, why: `no bound (in the key as min(loop, ${t.loopCap}), (loop − 1) mod ${t.loopCycle}, min(loop − actLoop, ${t.loopsInActCap})); ceiling twice the largest loop threshold read anywhere (${allLoop})` },
    { name: 'minute', value: (s) => s.minute, ceiling: 46, why: 'the night is 46 minutes' },
    { name: 'obsession', value: (s) => s.obsession, ceiling: obsessionBound, why: `${a.ids.chases} chase ids, each once a night, plus one at 03:33; the obsession ending at ${obsession.infinite} from night ${obsession.infiniteFromLoop}` },
    { name: 'fragments', value: (s) => s.fragments.length, ceiling: a.ids.fragments, why: 'distinct fragment ids content writes' },
    { name: 'uncorrected fudges', value: (s) => uncorrectedFudges(s), ceiling: a.ids.fudges, why: 'distinct fudge ids content writes' },
    { name: 'fudgesEver', value: (s) => s.fudgesEver, ceiling: Number.POSITIVE_INFINITY, why: 'in the key only as > 0 (the only test); the raw count is watched, not bounded' },
  ];
}
