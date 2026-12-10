/**
 * Actions and steps (docs/PLAYTEST_PLAN.md §4.2).
 *
 * One action is one player decision, menus folded in as Layer 1 does (scripts/qa/lib/play.ts):
 * `c:<choice>`, `meta:back`, `go:<room>`, `wait:<1|5|10>`, `strike:<fudge>` and `pz:<kind>:<minutes>`.
 * A step takes one action on a copy of a state through the real `Game`, drains the queued cards as
 * the UI does, and reports what the player was shown and what changed.
 *
 * What a step observes comes from the engine itself, never from a copy of its rules: the `Game`
 * instance's own `paragraphs`, `learn`, `discover` and `navigate` are wrapped to record their calls,
 * and an observing copy of the content gives each lights-out rule and phantom a read-only getter on
 * its condition, so the rule the engine picks is the one whose condition it read last before it went
 * on. Everything else in that copy is the content's own objects, so play is identical; witnesses are
 * replayed on the real content (`replay.ts`).
 */
import { holds } from '../../../src/engine/conditions.ts';
import { Game } from '../../../src/engine/engine.ts';
import type { Card, Content, EndingId, GameState, LightsOutRule, LocationId, Paragraph, PhantomDef, TextRef } from '../../../src/engine/types.ts';
import type { Analysis } from './analysis.ts';
import { AUDIT, auditContent, type AuditSite } from './audit.ts';
import { keys, slim } from './key.ts';
import { asks, consoleFinds, exactResults, reducedResults, type PuzzleContext, type PuzzleEnding } from './puzzles.ts';

export type Action =
  | { t: 'c'; id: string }
  | { t: 'back' }
  | { t: 'go'; to: LocationId }
  | { t: 'wait'; n: number }
  | { t: 'strike'; id: string }
  | { t: 'pz'; ending: PuzzleEnding };

export function label(a: Action): string {
  switch (a.t) {
    case 'c':
      return `c:${a.id}`;
    case 'back':
      return 'meta:back';
    case 'go':
      return `go:${a.to}`;
    case 'wait':
      return `wait:${a.n}`;
    case 'strike':
      return `strike:${a.id}`;
    case 'pz':
      return `pz:${a.ending.kind}:${a.ending.minutes}`;
  }
}

/** What one step showed and changed. Lists are in the order things happened. */
export interface Observed {
  /** Text keys shown (scene text, results, events, lights-out and puzzle texts, epilogues). */
  texts: string[];
  events: string[];
  /** Notebook entries written. */
  learnt: string[];
  /** Anomalies recorded. */
  found: string[];
  /** Achievements earned (the working state starts each step with none, so this is every one that applies). */
  earned: string[];
  /** Lights-out rules that fired. */
  rules: string[];
  /** Notebook entries written by phantom rules. */
  phantoms: string[];
  /** Scenes entered, in order. */
  scenes: string[];
  /** How many of `scenes` were entered before the night reset (absent: it didn't). The rest are 03:33's moves. */
  resetAt?: number;
  /** A puzzle result handed to the engine: `<id>:<kind>`. */
  puzzle?: string;
  ending?: EndingId;
  /** The night ended (03:33 came, or a puzzle in the dark closed). */
  nightEnded: boolean;
  /** A wait that didn't move the clock: a breach of the 03:33 lemma's engine half (§4.6.3). */
  stuckWait?: boolean;
  /** Every paragraph the step put before the player, with its parameters: the screen it left, what the lights went out on, and the epilogue. */
  paras?: Paragraph[];
}

/** The recorder the wrappers write to while a step runs. One step at a time per thread. */
interface Recorder extends Observed {
  pendingRule: number | null;
  pendingPhantom: number | null;
}
let current: Recorder | null = null;

/**
 * An observing copy of the content. Lights-out rules and phantoms get a getter on their condition
 * that notes which one the engine is reading; every other object is the content's own.
 */
export function observingContent(content: Content): Content {
  const lightsOut = content.lightsOut.map((rule, i): LightsOutRule => {
    const copy = { ...rule };
    Object.defineProperty(copy, 'if', {
      enumerable: true,
      get() {
        if (current) current.pendingRule = i;
        return rule.if;
      },
    });
    return copy;
  });
  const phantoms = content.phantoms.map((p, i): PhantomDef => {
    const copy = { ...p };
    Object.defineProperty(copy, 'when', {
      enumerable: true,
      get() {
        if (current) current.pendingPhantom = i;
        return p.when;
      },
    });
    return copy;
  });
  return { ...content, lightsOut, phantoms };
}

export interface Model {
  /** The real content: witnesses replay on it. */
  content: Content;
  /** The observing copy the search plays on (built on the auditing copy, `audit.ts`). */
  observing: Content;
  /** The conditions the audit watches, in a fixed order. */
  sites: AuditSite[];
  analysis: Analysis;
  /** Keep every id and the loop exactly (`--strict-key`). */
  strict: boolean;
  /** The three facts of §4.7 hold, so three results per opening suffice; otherwise every result is offered. */
  reduced: boolean;
  eventByText: Map<readonly TextRef[], string>;
  lightsOut: readonly LightsOutRule[];
  phantoms: readonly PhantomDef[];
}

export function makeModel(content: Content, analysis: Analysis, strict = false): Model {
  const f = analysis.puzzleFacts;
  const audited = auditContent(content);
  const observing = observingContent(audited.content);
  return {
    content,
    observing,
    sites: audited.sites,
    analysis,
    strict,
    reduced: f.openersOffHub.length === 0 && f.timedOutcomes.length === 0 && f.eventEffects.length === 0,
    // The copies' own objects: the recorder knows a rule's or an event's text by identity.
    eventByText: new Map(observing.events.map((e) => [e.text, e.id] as const)),
    lightsOut: observing.lightsOut,
    phantoms: observing.phantoms,
  };
}

/** The context an open puzzle was opened in. */
export function puzzleContext(s: GameState): PuzzleContext {
  return { start: s.minute, act: s.act, carrying: asks(s.puzzle!).filter((i) => s.inventory.includes(i)) };
}

/** Every action available in a state (no cards queued). */
export function actionsOf(m: Model, s: GameState): Action[] {
  if (s.ending) return [];
  if (s.puzzle) {
    const ctx = puzzleContext(s);
    const endings = m.reduced ? reducedResults(s.puzzle, ctx) : exactResults(s.puzzle, ctx).endings;
    return endings.map((ending) => ({ t: 'pz', ending }));
  }
  const g = new Game(m.observing, s);
  const out: Action[] = [];
  AUDIT.state = s;
  const offered = g.choices();
  AUDIT.state = null;
  for (const c of offered) {
    if (c.id === 'meta:travel') out.push(...m.content.locations.filter((loc) => loc.id !== s.location).map((loc): Action => ({ t: 'go', to: loc.id })));
    else if (c.id === 'meta:wait') for (const n of [1, 5, 10]) out.push({ t: 'wait', n });
    else if (c.id === 'meta:back') out.push({ t: 'back' });
    else out.push({ t: 'c', id: c.id });
  }
  for (const f of [...s.fudges].sort((a, b) => (a.id < b.id ? -1 : a.id > b.id ? 1 : 0))) if (!f.corrected) out.push({ t: 'strike', id: f.id });
  return out;
}

/** What a state itself shows: the content choices on offer, the asides beside known entries, and what the UI can find there (the console's commands, a key sequence). */
export function stateShows(m: Model, s: GameState): { offered: string[]; asides: string[]; consoleFinds: string[]; keyFinds: string[] } {
  if (s.ending) return { offered: [], asides: [], consoleFinds: [], keyFinds: [] };
  if (s.puzzle) return { offered: [], asides: [], consoleFinds: s.puzzle === 'console' ? consoleFinds(m.content, s.act, s.minute) : [], keyFinds: [] };
  const g = new Game(m.observing, s);
  AUDIT.state = s;
  try {
    const offered = g.choices().filter((c) => c.kind === 'normal').map((c) => c.id);
    // A key sequence the UI listens for in a calm scene with nothing pending (app.ts trySlide).
    const tag = g.scene.tone;
    const keyFinds = (typeof tag === 'string' ? tag : tag[s.act]) === 'calm' ? m.content.anomalies.filter((a) => a.trigger.kind === 'keys').map((a) => a.id) : [];
    const asides: string[] = [];
    const known = new Set(s.known.map((k) => k.id));
    // The observing copy's notebook, so the audit sees the asides' conditions read (the notebook shows them).
    for (const n of m.observing.notebook) {
      if (!known.has(n.id)) continue;
      for (const a of n.asides ?? []) if (holds(a.if, s)) asides.push(a.key);
    }
    return { offered, asides, consoleFinds: [], keyFinds };
  } finally {
    AUDIT.state = null;
  }
}

/**
 * What a find outside the engine records (the console's hidden commands, a key sequence in a calm
 * scene): the UI calls the engine's own `discover`, so this does too, on a copy, and reports the
 * anomaly and any achievement it earns. It changes nothing a condition that decides play reads
 * (`analysis.consoleAnomalies` and the key sequence's anomaly are read by none), so it adds no edge.
 */
export function outsideFind(m: Model, s: GameState, id: string): string[] {
  const g = new Game(m.content, cloneState(s));
  const before = new Set(g.state.achievements);
  g.discover(id);
  return [`anomaly:${id}`, ...g.state.achievements.filter((a) => !before.has(a)).map((a) => `achievement:${a}`)];
}

type Wrapped = Record<string, (...args: never[]) => unknown>;

/** Wrap a game's own methods so a step records what it does. */
function instrument(m: Model, g: Game, rec: Recorder): void {
  const own = g as unknown as Wrapped;
  const paragraphs = g.paragraphs.bind(g);
  g.paragraphs = (refs: readonly TextRef[] | undefined, style: Paragraph['style']): Paragraph[] => {
    const out = paragraphs(refs, style);
    // The engine reads a rule's text the moment the rule matches (engine.ts darkFalls): nothing comes between.
    if (rec.pendingRule !== null && refs === m.lightsOut[rec.pendingRule]!.text) rec.rules.push(m.lightsOut[rec.pendingRule]!.id);
    rec.pendingRule = null;
    rec.pendingPhantom = null;
    const ev = refs ? m.eventByText.get(refs) : undefined;
    if (ev) rec.events.push(ev);
    for (const p of out) {
      rec.texts.push(p.key);
      rec.paras?.push(p);
    }
    return out;
  };
  const learn = (own['learn'] as (id: string) => void).bind(g);
  own['learn'] = ((id: string) => {
    // A phantom's entry is written the moment its condition holds (engine.ts startLoop).
    if (rec.pendingPhantom !== null && m.phantoms[rec.pendingPhantom]!.entry === id) rec.phantoms.push(id);
    rec.pendingPhantom = null;
    const had = g.state.known.some((k) => k.id === id);
    learn(id);
    if (!had) {
      rec.learnt.push(id);
      // A page in your handwriting puts its own body on screen, as a notice (engine.ts learn), not through paragraphs().
      const def = m.content.notebook.find((n) => n.id === id);
      if (def?.kind === 'phantom') rec.texts.push(def.body);
    }
  }) as never;
  const discover = g.discover.bind(g);
  g.discover = (id: string): boolean => {
    const fresh = discover(id);
    if (fresh) rec.found.push(id);
    return fresh;
  };
  const navigate = (own['navigate'] as (id: string) => void).bind(g);
  const loop = g.state.loop;
  own['navigate'] = ((id: string) => {
    // 03:33 moves you after the loop has turned (engine.ts reset, then startLoop); a walk that runs into it arrives first.
    if (rec.resetAt === undefined && g.state.loop !== loop) rec.resetAt = rec.scenes.length;
    navigate(id);
    rec.scenes.push(id);
  }) as never;
}

export interface StepResult {
  /** The next state, slimmed (`key.ts`). */
  state: GameState;
  /** The next state before slimming, for the key's self-check. */
  full?: GameState;
  key: string;
  check: string;
  obs: Observed;
}

/**
 * Do one action on a game, through its public API only, as the UI would: open the menu and pick, or
 * strike a fudge, or hand an open puzzle its result. Then drain the queued cards, which it returns.
 */
export function perform(g: Game, action: Action): Card[] {
  const s = g.state;
  const pick = (id: string) => {
    if (!g.choices().some((c) => c.id === id)) throw new Error(`"${id}" is not on offer in ${s.scene} at minute ${s.minute} (loop ${s.loop})`);
    g.choose(id);
  };
  switch (action.t) {
    case 'c':
      pick(action.id);
      break;
    case 'back':
      pick('meta:back');
      break;
    case 'go':
      pick('meta:travel');
      pick(`go:${action.to}`);
      break;
    case 'wait':
      pick('meta:wait');
      pick(`wait:${action.n}`);
      break;
    case 'strike':
      if (!g.correctFudge(action.id)) throw new Error(`could not strike ${action.id} through`);
      break;
    case 'pz': {
      if (!s.puzzle) throw new Error('no puzzle is open');
      const e = action.ending;
      g.completePuzzle(e.kind === 'failed' ? { solved: false, failed: true, minutes: e.minutes } : { solved: e.kind === 'solved', minutes: e.minutes });
      break;
    }
  }
  const cards: Card[] = [];
  for (let c = g.takeCard(); c; c = g.takeCard()) cards.push(c);
  return cards;
}

/**
 * A deep copy of a game state, field by field (GameState is plain data). About four times quicker
 * than structuredClone, which dominated the search's profile; `tests/playtester-key.test.ts` checks
 * it against structuredClone, and that it covers every field.
 */
export function cloneState(s: GameState): GameState {
  return {
    ...s,
    inventory: [...s.inventory],
    flags: [...s.flags],
    lflags: [...s.lflags],
    known: s.known.map((k) => ({ ...k })),
    solved: [...s.solved],
    hints: { ...s.hints },
    usedLoop: [...s.usedLoop],
    usedEver: [...s.usedEver],
    firedEvents: [...s.firedEvents],
    fudges: s.fudges.map((f) => ({ ...f })),
    fragments: [...s.fragments],
    chaseUsed: [...s.chaseUsed],
    restUsed: [...s.restUsed],
    loops: s.loops.map((l) => ({ ...l })),
    display: s.display.length ? structuredClone(s.display) : [],
    cards: s.cards.length ? structuredClone(s.cards) : [],
    margins: [...s.margins],
    puzzleData: Object.keys(s.puzzleData).length ? structuredClone(s.puzzleData) : {},
    anomalies: [...s.anomalies],
    achievements: [...s.achievements],
  };
}

/** Take one action on a copy of `state`. Throws whatever the engine throws, or if the action isn't on offer. */
export function step(m: Model, state: GameState, action: Action): StepResult {
  const s = cloneState(state);
  const g = new Game(m.observing, s);
  const rec: Recorder = { texts: [], events: [], learnt: [], found: [], earned: [], rules: [], phantoms: [], scenes: [], nightEnded: false, pendingRule: null, pendingPhantom: null, paras: [] };
  instrument(m, g, rec);
  const before = { loop: s.loop, minute: s.minute };
  current = rec;
  AUDIT.state = s;
  try {
    if (action.t === 'pz') rec.puzzle = `${s.puzzle}:${action.ending.kind}`;
    // The screen the lights went out on, system notices and all, is on a card the UI shows.
    for (const c of perform(g, action)) if (c.kind === 'lightsout') rec.paras!.push(...c.before);
    if (g.state.ending) {
      rec.ending = g.state.ending;
      // The UI shows the epilogue as the game ends (app.ts), read on the state it ended in.
      const def = m.observing.endings.find((e) => e.id === g.state.ending);
      if (def) g.paragraphs(def.epilogue, 'text');
    }
  } finally {
    current = null;
    AUDIT.state = null;
  }
  const after = g.state;
  rec.paras!.push(...after.display);
  rec.nightEnded = after.loop !== before.loop || (after.ending !== null && after.minute >= 46);
  if (action.t === 'wait' && after.loop === before.loop && after.minute <= before.minute && !after.ending) rec.stuckWait = true;
  rec.earned = [...after.achievements];
  const next = slim(m.analysis, after, m.strict);
  const { key, check } = keys(m.analysis, next, m.strict);
  const { pendingRule: _r, pendingPhantom: _p, ...obs } = rec;
  return { state: next, key, check, obs, full: after };
}

/** A new game's first state (02:47 of night 1, the act card taken), slimmed, with what starting showed. */
export function start(m: Model, newGame: () => GameState): StepResult {
  const rec: Recorder = { texts: [], events: [], learnt: [], found: [], earned: [], rules: [], phantoms: [], scenes: [], nightEnded: false, pendingRule: null, pendingPhantom: null };
  current = rec;
  let s: GameState;
  try {
    s = newGame();
  } finally {
    current = null;
  }
  s.cards = [];
  const next = slim(m.analysis, s, m.strict);
  const { key, check } = keys(m.analysis, next, m.strict);
  // newGameState plays 02:47 on its own Game, so only its state is seen here: the start text is what's on screen.
  rec.texts = s.display.map((p) => p.key);
  rec.paras = [...s.display];
  rec.scenes = [s.scene];
  rec.learnt = s.known.map((k) => k.id);
  rec.earned = [...s.achievements];
  const { pendingRule: _r, pendingPhantom: _p, ...obs } = rec;
  return { state: next, key, check, obs };
}
