/**
 * Witness replay (docs/PLAYTEST_PLAN.md §4.1). A witness is a sequence of actions from a new game,
 * sometimes followed by something the UI does there (`extra`: a console command or a key sequence).
 * The replay builds a fresh game on the real content (not the search's observing copy), takes every
 * action through the public API (`perform`), does the `extra` with the engine's own `discover`, and
 * then checks the claimed item against that game alone, without the search's instruments: the state
 * it ends in, the cards and screen the last action left, and a record of the scenes it entered, the
 * events it fired, the state the dark fell on and the entries 02:47 wrote. A witness that doesn't
 * replay, or doesn't show its item, means the search's model and the game disagree.
 */
import { holds } from '../../../src/engine/conditions.ts';
import { Game, newGameState, type Found } from '../../../src/engine/engine.ts';
import type { GameState } from '../../../src/engine/types.ts';
import { cloneState, label, perform, puzzleContext, type Action, type Model } from './actions.ts';
import { consoleFinds, replayEnding } from './puzzles.ts';

/** What the last action of a replay did, recorded on the plain game. */
export interface LastStep {
  /** Text keys on screen afterwards, those the lights-out cards it played had on screen, and an ending's epilogue. */
  texts: Set<string>;
  /** Scenes entered. */
  scenes: string[];
  /** Events fired. */
  events: string[];
  /** The first lights-out rule that held when the dark fell, if it fell. */
  rule?: string;
  /** Notebook entries a 02:47 wrote. */
  atLoopStart: string[];
  /** The puzzle open before it. */
  puzzle: string | null;
}

type Own = Record<string, (...args: never[]) => unknown>;

/** Record, on a plain game, what the checks of `verifyWitnesses` need. */
function record(m: Model, g: Game, last: () => LastStep): void {
  const own = g as unknown as Own;
  const navigate = (own['navigate'] as (id: string) => void).bind(g);
  own['navigate'] = ((id: string) => {
    navigate(id);
    last().scenes.push(id);
  }) as never;
  const fireEvents = (own['fireEvents'] as () => boolean).bind(g);
  own['fireEvents'] = (() => {
    const before = new Set(g.state.firedEvents);
    const out = fireEvents();
    last().events.push(...g.state.firedEvents.filter((e) => !before.has(e)));
    return out;
  }) as never;
  const darkFalls = (own['darkFalls'] as (before: unknown) => void).bind(g);
  own['darkFalls'] = ((before: unknown) => {
    // The engine's rule (engine.ts darkFalls): at 03:33, the first rule that holds decides.
    const s = { ...cloneState(g.state), minute: 46, puzzle: null };
    last().rule = m.content.lightsOut.find((r) => holds(r.if, s))?.id;
    darkFalls(before);
  }) as never;
  const startLoop = g.startLoop.bind(g);
  g.startLoop = (carried, pages) => {
    const before = new Set(g.state.known.map((k) => k.id));
    startLoop(carried, pages);
    last().atLoopStart.push(...g.state.known.map((k) => k.id).filter((id) => !before.has(id)));
  };
}

/** Replay `path` from a new game (seeded with `found` for new game+). Throws on the first action that can't be taken. */
export function replay(m: Model, path: readonly Action[], found: Found = {}): { state: GameState; game: Game; last: LastStep } {
  const g = new Game(m.content, newGameState(m.content, [], found));
  // A new game is its own last step: what 02:47 showed, and wrote.
  let last: LastStep = {
    texts: new Set(g.state.display.map((p) => p.key)),
    scenes: [g.state.scene],
    events: [...g.state.firedEvents],
    atLoopStart: g.state.known.map((k) => k.id),
    puzzle: null,
  };
  while (g.takeCard());
  record(m, g, () => last);
  path.forEach((a, i) => {
    last = { texts: new Set(), scenes: [], events: [], atLoopStart: [], puzzle: g.state.puzzle };
    // A puzzle result is replayed through the puzzle's logic first: its moves must end the way it claims.
    if (a.t === 'pz') replayEnding(g.state.puzzle!, puzzleContext(g.state), a.ending);
    let cards;
    try {
      cards = perform(g, a);
    } catch (e) {
      throw new Error(`replay: action ${i + 1} (${label(a)}) failed: ${(e as Error).message}`, { cause: e });
    }
    for (const c of cards) if (c.kind === 'lightsout') for (const p of c.before) last.texts.add(p.key);
    for (const p of g.state.display) last.texts.add(p.key);
    const ending = g.state.ending ? m.content.endings.find((e) => e.id === g.state.ending) : undefined;
    if (ending) for (const p of g.paragraphs(ending.epilogue, 'text')) last.texts.add(p.key);
  });
  return { state: g.state, game: g, last };
}

/** Does the replayed game show `item`? Returns why not, or null. */
function shows(m: Model, item: string, path: readonly Action[], r: ReturnType<typeof replay>): string | null {
  const kind = item.slice(0, item.indexOf(':'));
  const id = item.slice(item.indexOf(':') + 1);
  const { state: s, last } = r;
  const known = new Set(s.known.map((k) => k.id));
  const ok = (yes: boolean, why: string) => (yes ? null : why);
  switch (kind) {
    case 'ending':
      return ok(s.ending === id, `the replay ends with ${s.ending ?? 'no ending'}`);
    case 'act':
      return ok(`${s.act}` === id, `the replay is in act ${s.act}`);
    case 'scene':
      return ok(last.scenes.includes(id), `the last action entered ${last.scenes.join(', ') || 'no scene'}`);
    case 'text':
      return ok(last.texts.has(id), 'the text is not on screen after the last action');
    case 'event':
      return ok(last.events.includes(id), `the last action fired ${last.events.join(', ') || 'no event'}`);
    case 'lightsout':
      return ok(last.rule === id, `the dark fell on ${last.rule ?? 'no rule'}`);
    case 'phantom':
      return ok(last.atLoopStart.includes(id) && m.content.phantoms.some((p) => p.entry === id), `02:47 wrote ${last.atLoopStart.join(', ') || 'nothing'}`);
    case 'nb':
      return ok(known.has(id), 'the entry is not in the notebook');
    case 'anomaly':
      return ok(s.anomalies.includes(id), 'the anomaly is not recorded');
    case 'achievement':
      return ok(s.achievements.includes(id), 'the achievement is not earned');
    case 'choice':
      return ok(
        r.game.choices().some((c) => c.kind === 'normal' && c.id === id),
        'the choice is not on offer',
      );
    case 'aside':
      return ok(
        m.content.notebook.some((n) => known.has(n.id) && (n.asides ?? []).some((a) => a.key === id && holds(a.if, s))),
        'the aside is not beside a known entry',
      );
    case 'puzzle': {
      const a = path.at(-1);
      const want = id.slice(id.lastIndexOf(':') + 1);
      return ok(a?.t === 'pz' && a.ending.kind === want && last.puzzle === id.slice(0, id.lastIndexOf(':')), 'the last action is not that result');
    }
  }
  return `unknown item kind ${kind}`;
}

/** Can the UI do `extra` here? The console offers the command now; a key sequence needs a calm scene with nothing open (app.ts). */
function outside(m: Model, s: GameState, extra: string): string | null {
  const how = extra.slice(0, extra.indexOf(':'));
  const id = extra.slice(extra.indexOf(':') + 1);
  if (how === 'console') return s.puzzle === 'console' && consoleFinds(m.content, s.act, s.minute).includes(id) ? null : `the console doesn't offer ${id} here`;
  if (how === 'keys') {
    const scene = m.content.scenes.find((x) => x.id === s.scene)!;
    const tone = typeof scene.tone === 'string' ? scene.tone : scene.tone[s.act];
    const keys = m.content.anomalies.some((a) => a.id === id && a.trigger.kind === 'keys');
    return keys && !s.puzzle && !s.ending && tone === 'calm' ? null : `${id} can't be keyed in here`;
  }
  return `unknown extra ${extra}`;
}

/**
 * Replay a run's witnesses on the plain engine, each one on its own, and check that each shows its
 * item. Returns the number replayed and what failed.
 */
export function verifyWitnesses(m: Model, witnesses: ReadonlyMap<string, { path: readonly Action[]; extra?: string }>, found: Found = {}): { paths: number; failures: string[] } {
  const failures: string[] = [];
  let paths = 0;
  for (const item of [...witnesses.keys()].sort()) {
    const w = witnesses.get(item)!;
    paths++;
    try {
      const r = replay(m, w.path, found);
      let why: string | null = null;
      if (w.extra) {
        why = outside(m, r.state, w.extra);
        if (!why) r.game.discover(w.extra.slice(w.extra.indexOf(':') + 1));
      }
      why ??= shows(m, item, w.path, r);
      if (why) failures.push(`${item}: ${why}`);
    } catch (e) {
      failures.push(`${item}: ${(e as Error).message}`);
    }
  }
  return { paths, failures };
}
