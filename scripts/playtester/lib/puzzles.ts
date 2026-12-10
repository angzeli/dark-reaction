/**
 * Puzzle results (docs/PLAYTEST_PLAN.md §4.7).
 *
 * The engine never sees a puzzle's moves, only the result its view or the frame reports: solved,
 * failed or left, and the minutes spent. This module runs each puzzle's real logic
 * (`src/puzzles/logic.ts`) under a model of its view and of the frame (`src/puzzles/frame.ts`), and
 * searches every reachable logic state breadth-first to list the exact results an opening can
 * report, each with the moves that produce it.
 *
 * The model of the views is the tool's only knowledge of DOM code, so it is kept small and points
 * at the lines it copies:
 * - `moves`: the inputs a view offers, reduced to classes that behave alike (the console's free
 *   text, for one, becomes its distinct commands);
 * - `finish`: `auto` if the view finishes by itself once solved (tlc/view.ts:58,
 *   doorlog/view.ts:83); `console` if it finishes when the console closes (console/view.ts:43);
 *   `button` if it waits for its own last button;
 * - `buttons`: what that last button reports, from the logic state;
 * - `marks`: when the view calls `api.solved()`, after which leaving reports solved;
 * - `minutes`: whether the view reports minutes at all (peakmatch's never does).
 *
 * The frame's rules: Leave reports solved if the view marked it, and left otherwise; after each move
 * the view reports its minutes first, and the frame ends the puzzle at 03:33 (reporting as Leave
 * would) before the view can act on the move.
 */
import { LOOP_LENGTH } from '../../../src/engine/clock.ts';
import type { Act, Content } from '../../../src/engine/types.ts';
import { ANSWER as DL_ANSWER, USUAL_PI } from '../../../src/puzzles/doorlog/logic.ts';
import { EN_LINE, RADICALS, ZH_LINE } from '../../../src/puzzles/cipher/logic.ts';
import { ANSWER as FZ_ANSWER, CELLS, capAt } from '../../../src/puzzles/freezer/logic.ts';
import { HIDDEN } from '../../../src/puzzles/console/logic.ts';
import { PUZZLE_LOGIC } from '../../../src/puzzles/logic.ts';
import { PORTS, TAPS } from '../../../src/puzzles/schlenk/logic.ts';
import type { PuzzleLogic } from '../../../src/puzzles/types.ts';

/* eslint-disable @typescript-eslint/no-explicit-any */
type S = any;
type M = any;

/** What an opening depends on: the start minute, the act, and the items the view asks about. */
export interface PuzzleContext {
  start: number;
  act: Act;
  /** The items this puzzle's view asks about (`PuzzleApi.has`) that you carry. */
  carrying: readonly string[];
}

export type ResultKind = 'solved' | 'failed' | 'left';
/** How the puzzle closed: the frame's Leave, the view's own last button, by itself, the console's exit, or 03:33. */
export type Closing = 'leave' | 'button' | 'auto' | 'exit' | 'cutoff';

export interface PuzzleEnding {
  kind: ResultKind;
  minutes: number;
  /** The moves, in order, through the logic. */
  moves: readonly unknown[];
  closing: Closing;
}

interface ViewModel {
  id: string;
  /** Items the view asks about. */
  asks: readonly string[];
  finish: 'auto' | 'console' | 'button';
  reportsMinutes: boolean;
  moves(s: S, ctx: PuzzleContext): M[];
  /** A key that, with the minutes spent and the solved mark, tells apart logic states that can still end differently. */
  key(s: S): string;
  buttons(s: S, logic: PuzzleLogic<S, M>): Array<{ solved: boolean; failed: boolean }>;
  marks(s: S, logic: PuzzleLogic<S, M>): boolean;
}

const NONCARD = CELLS.filter((c) => capAt(c) && c !== FZ_ANSWER);
const EMPTY_CELL = CELLS.find((c) => !capAt(c))!;
const solvedButton = (s: S, l: PuzzleLogic<S, M>) => (l.isSolved(s) ? [{ solved: true, failed: false }] : []);
const isSolvedMark = (s: S, l: PuzzleLogic<S, M>) => l.isSolved(s);

/** The views, as far as results go. Each entry cites the view code it follows. */
export const VIEWS: readonly ViewModel[] = [
  {
    // tlc/view.ts:53-58: minutes, then finish(true) once solved.
    id: 'tlc',
    asks: [],
    finish: 'auto',
    reportsMinutes: true,
    moves: () => [{ type: 'uv' }, ...[10, 11, 12, 13, 14, 15, 16].map((lane) => ({ type: 'toggle', lane })), { type: 'combine' }, { type: 'measure', lane: 12, compound: 'P' }],
    key: (s) => JSON.stringify([s.uv, s.selected, s.wrong, s.solved]),
    buttons: () => [],
    marks: () => false,
  },
  {
    // glovebox/view.ts:74-79: marks solved when done; Done reports solved, Give up reports failed.
    id: 'glovebox',
    asks: [],
    finish: 'button',
    reportsMinutes: true,
    moves: () => ['outer', 'load', 'evacuate', 'refill', 'inner', 'transfer'],
    key: (s) => JSON.stringify([s.outer, s.inner, s.vacuum, Math.min(3, s.cycles), s.pumped, s.vial, Math.min(10, s.spike), s.ruined, s.done, s.minutes]),
    buttons: (s) => (s.done ? [{ solved: true, failed: false }] : s.ruined ? [{ solved: false, failed: true }] : []),
    marks: (s) => s.done,
  },
  {
    // console/view.ts:41-53: minutes, then finish(isSolved) when the console closes; marks solved; Done reports solved.
    id: 'console',
    asks: [],
    finish: 'console',
    reportsMinutes: true,
    moves: () => ['', 'help', 'queue --all', 'info 13', 'clear', 'exit'],
    key: (s) => JSON.stringify([s.sawAll, s.saw13, s.commands, s.closed]),
    buttons: solvedButton,
    marks: isSolvedMark,
  },
  {
    // freezer/view.ts:81-147: marks solved; the last button reports finish(solved, !solved).
    id: 'freezer',
    asks: [],
    finish: 'button',
    reportsMinutes: true,
    moves: (s) => {
      const next = NONCARD.find((c) => !s.lifted.includes(c));
      const done = s.lifted.find((c: string) => c !== FZ_ANSWER);
      return [{ type: 'select', cell: FZ_ANSWER }, ...(next ? [{ type: 'select', cell: next }] : []), ...(done ? [{ type: 'select', cell: done }] : []), { type: 'select', cell: EMPTY_CELL }, { type: 'lift' }];
    },
    key: (s) =>
      JSON.stringify([
        s.selected === null ? 'null' : s.selected === FZ_ANSWER ? 'ans' : !capAt(s.selected) ? 'empty' : s.lifted.includes(s.selected) ? 'lifted' : 'fresh',
        s.lifted.filter((c: string) => c !== FZ_ANSWER).length,
        s.lifted.includes(FZ_ANSWER),
      ]),
    buttons: (s, l) => {
      const solved = l.isSolved(s);
      return solved || l.isFailed!(s) ? [{ solved, failed: !solved }] : [];
    },
    marks: isSolvedMark,
  },
  {
    // doorlog/view.ts:81-83: minutes, then finish(true) once solved.
    id: 'doorlog',
    asks: [],
    finish: 'auto',
    reportsMinutes: true,
    moves: () => [
      { type: 'mark', row: 'pi', start: DL_ANSWER.pi },
      { type: 'mark', row: 'pi', start: USUAL_PI },
      { type: 'mark', row: 'exit', start: DL_ANSWER.exit },
      { type: 'mark', row: 'exit', start: 0 },
      { type: 'write' },
      { type: 'older' },
    ],
    key: (s) =>
      JSON.stringify([
        s.marks.pi === null ? 'n' : s.marks.pi === DL_ANSWER.pi ? 'ok' : s.marks.pi === USUAL_PI ? 'usual' : 'x',
        s.marks.exit === null ? 'n' : s.marks.exit === DL_ANSWER.exit ? 'ok' : 'x',
        s.wrong,
        s.solved,
      ]),
    buttons: () => [],
    marks: () => false,
  },
  {
    // cipher/view.ts:66-263: marks solved; Copy reports solved.
    id: 'cipher',
    asks: [],
    finish: 'button',
    reportsMinutes: true,
    moves: (s) => [
      { v: 'en', type: 'pick', z: EN_LINE[s.en.slot] },
      { v: 'en', type: 'pick', z: EN_LINE[s.en.slot] === 1 ? 2 : 1 },
      { v: 'zh', type: 'strip', radical: ZH_LINE[s.zh.char]!.radical },
      { v: 'zh', type: 'strip', radical: RADICALS.find((r) => r !== ZH_LINE[s.zh.char]!.radical) },
    ],
    key: (s) => JSON.stringify([s.en.filled, s.en.slot, s.zh.stripped, s.zh.char, s.en.wrong + s.zh.wrong]),
    buttons: solvedButton,
    marks: isSolvedMark,
  },
  {
    // schlenk/view.ts:120-226: asks whether you carry foil; marks solved once wrapped; the last button reports finish(wrapped, spoiled).
    id: 'schlenk',
    asks: ['item.foil'],
    finish: 'button',
    reportsMinutes: true,
    moves: (_s, ctx) => [
      { type: 'n2' },
      ...PORTS.flatMap((port) => TAPS.map((to) => ({ type: 'tap', port, to }))),
      { type: 'bleed', which: 'tube' },
      { type: 'bleed', which: 'flask' },
      { type: 'jy' },
      { type: 'wrap', foil: ctx.carrying.includes('item.foil') },
    ],
    key: (s) => JSON.stringify([s.n2, s.taps, s.bleed.tube, s.bleed.flask, s.jyOpen, s.pumped, s.cycles, s.filled, s.wrapped, s.spoiled, s.minutes]),
    buttons: (s) => (s.wrapped || s.spoiled ? [{ solved: s.wrapped, failed: s.spoiled }] : []),
    marks: (s) => s.wrapped,
  },
  {
    // chirp/view.ts:121-182: marks solved once armed; Done reports solved.
    id: 'chirp',
    asks: [],
    finish: 'button',
    reportsMinutes: true,
    moves: () => [...[2, 4, 1, 3, 0].map((digit) => ({ type: 'digit', digit })), { type: 'clear' }, { type: 'enter' }],
    key: (s) => JSON.stringify([s.entered, s.wrong, s.armed]),
    buttons: (s) => (s.armed ? [{ solved: true, failed: false }] : []),
    marks: (s) => s.armed,
  },
  {
    // fabrication/view.ts:60-187: marks solved; Done reports solved.
    id: 'fabrication',
    asks: [],
    finish: 'button',
    reportsMinutes: true,
    moves: () => [{ type: 'overlay' }, ...['noise', 'solvent', 'satellites', 'integral', 'acquired', 'peak'].map((feature) => ({ type: 'mark', feature }))],
    key: (s) => JSON.stringify([s.overlay, s.marked]),
    buttons: solvedButton,
    marks: isSolvedMark,
  },
  {
    // peakmatch/view.ts:78-150: never reports minutes; marks solved once found; Done reports solved.
    id: 'peakmatch',
    asks: [],
    finish: 'button',
    reportsMinutes: false,
    moves: () => [...[-10, -1, 1, 10].map((by) => ({ type: 'nudge', by })), ...['product', 'decoy', 'solvent', 'bump'].map((peak) => ({ type: 'pick', peak }))],
    key: (s) => JSON.stringify([s.offset, s.found]),
    buttons: (s) => (s.found ? [{ solved: true, failed: false }] : []),
    marks: (s) => s.found,
  },
];

const VIEW_BY_ID = new Map(VIEWS.map((v) => [v.id, v] as const));

/** The items a puzzle's view asks about. */
export const asks = (id: string): readonly string[] => VIEW_BY_ID.get(id)?.asks ?? [];

export interface ExactResults {
  /** One ending per distinct (kind, minutes), the first the breadth-first search met, sorted by kind then minutes. */
  endings: PuzzleEnding[];
  /** Distinct frame states searched. */
  states: number;
  /** No move ever lowered the minutes spent. */
  monotone: boolean;
}

/**
 * Every result an opening can report, each with its moves (§4.7). With `uncut`, the frame's 03:33
 * cut-off is left out, as if the night never ended: `reducedResults` derives every start minute from
 * that one search for a logic that doesn't depend on the start.
 */
export function exactResults(id: string, ctx: PuzzleContext, uncut = false): ExactResults {
  const view = VIEW_BY_ID.get(id);
  const logic = PUZZLE_LOGIC[id];
  if (!view || !logic) throw new Error(`No model for puzzle ${id}`);
  // Opened at 03:33 (only the dark can do that), a puzzle that counts minutes has no cut-off to end it.
  if (!uncut && ctx.start >= LOOP_LENGTH && view.reportsMinutes) throw new Error(`${id} counts minutes, so it can't be opened at 03:33`);
  interface Node {
    s: S;
    spent: number;
    solvedNow: boolean;
    parent: number;
    move: M;
  }
  const nodes: Node[] = [];
  const found = new Map<string, PuzzleEnding>();
  const movesTo = (i: number): unknown[] => {
    const out: unknown[] = [];
    for (let n = i; n > 0; n = nodes[n]!.parent) out.push(nodes[n]!.move);
    return out.reverse();
  };
  const emit = (kind: ResultKind, minutes: number, at: number, closing: Closing, extra?: M) => {
    const k = `${kind}:${minutes}`;
    if (found.has(k)) return;
    const moves = movesTo(at);
    if (extra !== undefined) moves.push(extra);
    found.set(k, { kind, minutes, moves, closing });
  };
  const seen = new Set<string>();
  const fkey = (s: S, spent: number, solvedNow: boolean) => `${view.key(s)}|${spent}|${+solvedNow}`;
  const s0 = logic.init({ minute: ctx.start, act: ctx.act });
  nodes.push({ s: s0, spent: 0, solvedNow: false, parent: -1, move: null });
  seen.add(fkey(s0, 0, false));
  let monotone = true;
  for (let i = 0; i < nodes.length; i++) {
    const f = nodes[i]!;
    emit(f.solvedNow ? 'solved' : 'left', f.spent, i, 'leave');
    for (const b of view.buttons(f.s, logic)) emit(b.solved ? 'solved' : b.failed ? 'failed' : 'left', f.spent, i, 'button');
    for (const m of view.moves(f.s, ctx)) {
      const s = logic.apply(f.s, m);
      let spent = f.spent;
      if (view.reportsMinutes) {
        spent = Math.max(0, Math.floor(logic.minutes(s)));
        if (spent < f.spent) monotone = false;
        // Without the cut-off the minutes are unbounded; a result of a night or more fits no start.
        if (uncut && spent >= LOOP_LENGTH) continue;
        // The frame ends the puzzle at 03:33 before the view acts on the move (frame.ts setMinutes).
        if (!uncut && ctx.start < LOOP_LENGTH && ctx.start + spent >= LOOP_LENGTH) {
          emit(f.solvedNow ? 'solved' : 'left', spent, i, 'cutoff', m);
          continue;
        }
      }
      if (view.finish === 'auto' && logic.isSolved(s)) {
        emit('solved', spent, i, 'auto', m);
        continue;
      }
      if (view.finish === 'console' && s.closed) {
        emit(logic.isSolved(s) ? 'solved' : 'left', spent, i, 'exit', m);
        continue;
      }
      const solvedNow = f.solvedNow || view.marks(s, logic);
      const k = fkey(s, spent, solvedNow);
      if (seen.has(k)) continue;
      seen.add(k);
      nodes.push({ s, spent, solvedNow, parent: i, move: m });
    }
  }
  const order: Record<ResultKind, number> = { solved: 0, failed: 1, left: 2 };
  const endings = [...found.values()].sort((a, b) => order[a.kind] - order[b.kind] || a.minutes - b.minutes);
  return { endings, states: seen.size, monotone };
}

/**
 * The three results that stand for every result of an opening (§4.7): left after 0 minutes, and the
 * quickest solve and the quickest failure where they exist. Sound when the three facts of
 * `analysis.ts` (`puzzleFacts`) hold: any other result reaches, by key, the same state as one of
 * these followed by waiting at the hub.
 */
export function reducedResults(id: string, ctx: PuzzleContext): PuzzleEnding[] {
  const carrying = asks(id).filter((i) => ctx.carrying.includes(i));
  const k = `${id}|${ctx.start}|${ctx.act}|${carrying.join(',')}`;
  let out = reducedCache.get(k);
  if (out) return out;
  const uncut = startFree(id) ? cachedUncut(id, carrying) : null;
  if (uncut) {
    // The logic is the same at every start and act, and no move lowers the minutes, so a result found
    // without the cut-off is reported from this start exactly when it ends before 03:33. A solve the
    // cut-off reports needs the puzzle marked solved earlier, and leaving then is a quicker solve.
    const fits = (e: PuzzleEnding) => !VIEW_BY_ID.get(id)!.reportsMinutes || ctx.start >= LOOP_LENGTH || ctx.start + e.minutes < LOOP_LENGTH;
    out = [uncut.endings.find((e) => e.kind === 'left' && e.minutes === 0)!];
    for (const kind of ['solved', 'failed'] as const) {
      const quickest = uncut.endings.filter((e) => e.kind === kind).sort((a, b) => a.minutes - b.minutes)[0];
      if (quickest && fits(quickest)) out.push(quickest);
    }
  } else {
    const { endings } = cachedExact(id, { ...ctx, carrying });
    out = [endings.find((e) => e.kind === 'left' && e.minutes === 0)!];
    for (const kind of ['solved', 'failed'] as const) {
      const quickest = endings.filter((e) => e.kind === kind).sort((a, b) => a.minutes - b.minutes)[0];
      if (quickest) out.push(quickest);
    }
  }
  reducedCache.set(k, out);
  return out;
}
const reducedCache = new Map<string, PuzzleEnding[]>();

const freeCache = new Map<string, boolean>();
/** The logic starts in the same state at every start minute and in every act (checked, not assumed). */
export function startFree(id: string): boolean {
  let r = freeCache.get(id);
  if (r === undefined) {
    const logic = PUZZLE_LOGIC[id]!;
    const base = JSON.stringify(logic.init({ minute: 0, act: 1 }));
    r = ([1, 2, 3] as const).every((act) => Array.from({ length: LOOP_LENGTH + 1 }, (_, m) => m).every((m) => JSON.stringify(logic.init({ minute: m, act })) === base));
    freeCache.set(id, r);
  }
  return r;
}

const uncutCache = new Map<string, ExactResults | null>();
/** The uncut search for a start-free logic, or null if some move lowers the minutes (then each start is searched). */
function cachedUncut(id: string, carrying: readonly string[]): ExactResults | null {
  const k = `${id}|${carrying.join(',')}`;
  if (!uncutCache.has(k)) {
    const r = exactResults(id, { start: 0, act: 1, carrying }, true);
    uncutCache.set(k, r.monotone ? r : null);
  }
  return uncutCache.get(k)!;
}

const cache = new Map<string, ExactResults>();
/** `exactResults`, cached by puzzle, start minute, act and the items its view asks about. */
export function cachedExact(id: string, ctx: PuzzleContext): ExactResults {
  const carrying = asks(id).filter((i) => ctx.carrying.includes(i));
  const k = `${id}|${ctx.start}|${ctx.act}|${carrying.join(',')}`;
  let r = cache.get(k);
  if (!r) {
    r = exactResults(id, { ...ctx, carrying });
    cache.set(k, r);
  }
  return r;
}

/**
 * Replay a puzzle ending through the logic and the model of its view, and return the result the
 * frame would report. Throws if the moves don't end the way the ending claims.
 */
export function replayEnding(id: string, ctx: PuzzleContext, ending: PuzzleEnding): { solved: boolean; failed?: boolean; minutes: number } {
  const view = VIEW_BY_ID.get(id)!;
  const logic = PUZZLE_LOGIC[id]!;
  let s = logic.init({ minute: ctx.start, act: ctx.act });
  let spent = 0;
  let solvedNow = false;
  let closed: { kind: ResultKind; closing: Closing } | null = null;
  for (const [i, m] of ending.moves.entries()) {
    if (closed) throw new Error(`${id}: a move after the puzzle closed (move ${i + 1})`);
    s = logic.apply(s, m);
    if (view.reportsMinutes) {
      spent = Math.max(0, Math.floor(logic.minutes(s)));
      if (ctx.start < LOOP_LENGTH && ctx.start + spent >= LOOP_LENGTH) {
        closed = { kind: solvedNow ? 'solved' : 'left', closing: 'cutoff' };
        continue;
      }
    }
    if (view.finish === 'auto' && logic.isSolved(s)) closed = { kind: 'solved', closing: 'auto' };
    else if (view.finish === 'console' && s.closed) closed = { kind: logic.isSolved(s) ? 'solved' : 'left', closing: 'exit' };
    else solvedNow = solvedNow || view.marks(s, logic);
  }
  if (!closed) {
    if (ending.closing === 'leave') closed = { kind: solvedNow ? 'solved' : 'left', closing: 'leave' };
    else if (ending.closing === 'button') {
      const b = view.buttons(s, logic).find((x) => (x.solved ? 'solved' : x.failed ? 'failed' : 'left') === ending.kind);
      if (!b) throw new Error(`${id}: no last button reports ${ending.kind} here`);
      closed = { kind: ending.kind, closing: 'button' };
    } else throw new Error(`${id}: the moves never close the puzzle by ${ending.closing}`);
  }
  if (closed.kind !== ending.kind || closed.closing !== ending.closing || spent !== ending.minutes) {
    throw new Error(`${id}: replay ends ${closed.kind} by ${closed.closing} after ${spent} min, not ${ending.kind} by ${ending.closing} after ${ending.minutes}`);
  }
  if (ending.kind === 'solved' && closed.closing !== 'leave' && closed.closing !== 'cutoff' && !logic.isSolved(s)) throw new Error(`${id}: reported solved, but the logic isn't`);
  if (ending.kind === 'failed' && !logic.isFailed?.(s)) throw new Error(`${id}: reported failed, but the logic isn't`);
  return ending.kind === 'failed' ? { solved: false, failed: true, minutes: spent } : { solved: ending.kind === 'solved', minutes: spent };
}

/** The anomalies the console's hidden commands record in this act (console/view.ts:39), checked through the logic. */
export function consoleFinds(content: Content, act: Act, start: number): string[] {
  const logic = PUZZLE_LOGIC['console']!;
  const out: string[] = [];
  for (const a of content.anomalies) {
    if (a.trigger.kind !== 'command') continue;
    const s = logic.apply(logic.init({ minute: start, act }), a.trigger.command);
    const last = s.lines.at(-1);
    if (last && 'out' in last && HIDDEN[last.out.key] === a.id) out.push(a.id);
  }
  return out.sort();
}

/** The puzzles that have a model here, for the checks: every registered logic must have one. */
export const modelled = (): string[] => VIEWS.map((v) => v.id);
