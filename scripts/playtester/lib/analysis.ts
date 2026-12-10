/**
 * Static analysis of the content's closed languages (docs/PLAYTEST_PLAN.md §4.6.1).
 *
 * Conditions (`Cond`) and effects (`Effect`) are closed, serialisable unions, so every read of every
 * atom and every write can be listed exactly. This module lists them, with the sign of each read,
 * and derives what the state key needs (§4.3), the counter thresholds (§4.4) and the three facts the
 * puzzle reduction rests on (§4.7). Pure: content in, tables out.
 */
import type { Act, Cond, Content, Effect, TextRef } from '../../../src/engine/types.ts';

/** Where a condition is read. Thirteen places (§2.3). */
export type Site =
  | 'choice.if'
  | 'choice.text'
  | 'scene.text'
  | 'loopStart'
  | 'entry'
  | 'event.if'
  | 'event.text'
  | 'lightsout.if'
  | 'lightsout.text'
  | 'act.when'
  | 'phantom.when'
  | 'puzzle.text'
  | 'epilogue'
  | 'achievement.if'
  | 'aside.if';

/** Sites whose reads decide nothing in play: an achievement or a pencilled aside changes no later choice. */
export const DISPLAY_ONLY_SITES: ReadonlySet<Site> = new Set<Site>(['achievement.if', 'aside.if']);

export type Sign = '+' | '-';

/** One atom as conditions name it: `flag:x`, `loopGte:3`, `loopMod:3,1`, `fudgedEver`… */
export type Atom = string;

export interface Read {
  atom: Atom;
  sign: Sign;
  site: Site;
  /** The thing that reads it: a choice, scene, event, rule… id. */
  owner: string;
  /** True when the sign comes from a first-match list (an earlier rule read against a later one). */
  byOrder?: boolean;
}

export type WriteKind = 'set' | 'clear';

export interface Write {
  atom: Atom;
  kind: WriteKind;
  /** Where the effect sits: `choice:<id>`, `event:<id>`, `lightsout:<id>`, `puzzle.solve:<id>`, `puzzle.fail:<id>`, `loopStart`, `scene.enter:<id>`; or `engine:<what>` for what the engine writes by itself. */
  by: string;
}

const ID_KINDS = ['flag', 'lflag', 'know', 'item', 'solved', 'fragment', 'used', 'usedEver', 'anomaly', 'scene', 'at'] as const;
const NUM_KINDS = ['act', 'actGte', 'loopGte', 'minuteGte', 'minuteLt', 'obsessionGte', 'obsessionLt', 'uncorrectedGte', 'fragmentsGte', 'loopsInActGte'] as const;

/** The atom a leaf condition names, or null for `all`/`any`/`not`. */
export function atomOf(c: Cond): Atom | null {
  if ('all' in c || 'any' in c || 'not' in c) return null;
  for (const k of ID_KINDS) if (k in c) return `${k}:${(c as Record<string, string>)[k]}`;
  for (const k of NUM_KINDS) if (k in c) return `${k}:${(c as Record<string, number>)[k]}`;
  if ('loopMod' in c) return `loopMod:${c.loopMod[0]},${c.loopMod[1]}`;
  if ('fudgedEver' in c) return 'fudgedEver';
  if ('ended' in c) return 'ended';
  if ('always' in c) return 'always';
  throw new Error(`Unknown condition: ${JSON.stringify(c)}`);
}

/** The kind of an atom (`flag`, `loopGte`…). */
export const kindOf = (atom: Atom): string => atom.split(':')[0]!;
/** The id or number an atom names. */
export const valueOf = (atom: Atom): string => atom.slice(atom.indexOf(':') + 1);

/** Every leaf of a condition with its sign (`not` flips it). */
export function leaves(c: Cond | undefined, sign: Sign = '+', out: Array<{ atom: Atom; sign: Sign }> = []): Array<{ atom: Atom; sign: Sign }> {
  if (!c) return out;
  if ('all' in c) for (const x of c.all) leaves(x, sign, out);
  else if ('any' in c) for (const x of c.any) leaves(x, sign, out);
  else if ('not' in c) leaves(c.not, sign === '+' ? '-' : '+', out);
  else out.push({ atom: atomOf(c)!, sign });
  return out;
}

const flip = (s: Sign): Sign => (s === '+' ? '-' : '+');

/** The atom an effect writes, if any. */
export function writeOf(e: Effect): { atom: Atom; kind: WriteKind } | null {
  if ('learn' in e) return { atom: `know:${e.learn}`, kind: 'set' };
  if ('flag' in e) return { atom: `flag:${e.flag}`, kind: 'set' };
  if ('unflag' in e) return { atom: `flag:${e.unflag}`, kind: 'clear' };
  if ('lflag' in e) return { atom: `lflag:${e.lflag}`, kind: 'set' };
  if ('unlflag' in e) return { atom: `lflag:${e.unlflag}`, kind: 'clear' };
  if ('give' in e) return { atom: `item:${e.give}`, kind: 'set' };
  if ('take' in e) return { atom: `item:${e.take}`, kind: 'clear' };
  if ('fragment' in e) return { atom: `fragment:${e.fragment}`, kind: 'set' };
  if ('fudge' in e) return { atom: `know:${e.fudge}`, kind: 'set' };
  if ('anomaly' in e) return { atom: `anomaly:${e.anomaly}`, kind: 'set' };
  if ('solve' in e) return { atom: `solved:${e.solve}`, kind: 'set' };
  return null;
}

/** The effect kinds by name, for the three facts and the reports. */
export const effectKind = (e: Effect): string => Object.keys(e).find((k) => k !== 'amount')!;

export interface Analysis {
  reads: Read[];
  writes: Write[];
  /**
   * Ids the key must keep, by kind: an id no condition names is left out of the key (§4.3). Notebook
   * entries that carry asides are kept too: the notebook shows an aside only while its entry is known.
   */
  keep: {
    know: ReadonlySet<string>;
    anomaly: ReadonlySet<string>;
    used: ReadonlySet<string>;
    usedEver: ReadonlySet<string>;
  };
  /** How many distinct ids content can write, for the counter bounds. */
  ids: { fragments: number; fudges: number; chases: number };
  /** Choices hidden for the rest of the night, or for good, once used. */
  onceLoop: ReadonlySet<string>;
  onceGame: ReadonlySet<string>;
  /** Counter thresholds that decide play (achievement and aside reads apart). */
  thresholds: {
    /** The loop counter is kept as min(loop, loopCap). */
    loopCap: number;
    /** …and (loop − 1) mod loopCycle (the least common multiple of the loopMod periods). */
    loopCycle: number;
    /** …and min(loop − actLoop, loopsInActCap). */
    loopsInActCap: number;
    /** Largest of each numeric kind, play-deciding sites only. */
    max: Record<string, number>;
    /** Thresholds read only where nothing is decided (achievements, asides), by kind. */
    displayOnly: Record<string, number[]>;
  };
  /** The three facts behind the three-result puzzle reduction (§4.7). Empty arrays mean each holds. */
  puzzleFacts: {
    /** Openers that are not in a hub, or move you on as well. */
    openersOffHub: string[];
    /** onSolve / onFail effects that touch the clock or move you. */
    timedOutcomes: string[];
    /** Event effects other than flags, loop flags and anomalies. */
    eventEffects: string[];
    /** Every puzzle a choice opens, with the opener. */
    openers: Array<{ puzzle: string; choice: string; scene: string }>;
    /** Puzzles opened by a lights-out rule. */
    darkPuzzles: Array<{ puzzle: string; rule: string }>;
  };
}

/** List every read, every write and what follows from them. */
export function analyse(content: Content): Analysis {
  const reads: Read[] = [];
  const writes: Write[] = [];
  const read = (c: Cond | undefined, site: Site, owner: string) => {
    for (const l of leaves(c)) reads.push({ atom: l.atom, sign: l.sign, site, owner });
  };
  const readText = (refs: readonly TextRef[] | undefined, site: Site, owner: string) => {
    for (const r of refs ?? []) read(r.if, site, `${owner}#${r.key}`);
  };
  /** A first-match list: each rule's condition also counts, with the opposite sign, against every later rule and the fallback. */
  const readOrdered = (conds: Array<{ cond: Cond; owner: string }>, site: Site) => {
    conds.forEach(({ cond, owner }, i) => {
      read(cond, site, owner);
      for (const later of conds.slice(i + 1).map((x) => x.owner).concat(['(fallback)'])) {
        for (const l of leaves(cond)) reads.push({ atom: l.atom, sign: flip(l.sign), site, owner: later, byOrder: true });
      }
    });
  };
  const write = (effects: readonly Effect[] | undefined, by: string) => {
    for (const e of effects ?? []) {
      const w = writeOf(e);
      if (w) writes.push({ ...w, by });
    }
  };

  for (const scene of content.scenes) {
    readText(scene.text, 'scene.text', `scene:${scene.id}`);
    write(scene.onEnter, `scene.enter:${scene.id}`);
    writes.push({ atom: `scene:${scene.id}`, kind: 'set', by: 'engine:navigate' });
    for (const ch of scene.choices) {
      read(ch.if, 'choice.if', `choice:${ch.id}`);
      readText(ch.text, 'choice.text', `choice:${ch.id}`);
      write(ch.effects, `choice:${ch.id}`);
      writes.push({ atom: `used:${ch.id}`, kind: 'set', by: `choice:${ch.id}` }, { atom: `usedEver:${ch.id}`, kind: 'set', by: `choice:${ch.id}` });
    }
  }
  for (const loc of content.locations) {
    readOrdered((loc.entry ?? []).map((e) => ({ cond: e.if, owner: `entry:${loc.id}->${e.scene}` })), 'entry');
    writes.push({ atom: `at:${loc.id}`, kind: 'set', by: 'engine:navigate' });
  }
  readText(content.loopStart, 'loopStart', 'loopStart');
  write(content.onLoopStart, 'loopStart');
  for (const ev of content.events) {
    read(ev.if, 'event.if', `event:${ev.id}`);
    readText(ev.text, 'event.text', `event:${ev.id}`);
    write(ev.effects, `event:${ev.id}`);
  }
  readOrdered(content.lightsOut.map((r) => ({ cond: r.if, owner: `lightsout:${r.id}` })), 'lightsout.if');
  for (const r of content.lightsOut) {
    readText(r.text, 'lightsout.text', `lightsout:${r.id}`);
    write(r.effects, `lightsout:${r.id}`);
  }
  for (const a of content.acts) read(a.when, 'act.when', `act:${a.act}`);
  for (const p of content.phantoms) {
    read(p.when, 'phantom.when', `phantom:${p.entry}`);
    writes.push({ atom: `know:${p.entry}`, kind: 'set', by: `phantom:${p.entry}` });
  }
  for (const p of content.puzzles) {
    readText(p.solvedText, 'puzzle.text', `puzzle:${p.id}`);
    readText(p.failedText, 'puzzle.text', `puzzle:${p.id}`);
    readText(p.leftText, 'puzzle.text', `puzzle:${p.id}`);
    write(p.onSolve, `puzzle.solve:${p.id}`);
    write(p.onFail, `puzzle.fail:${p.id}`);
    writes.push({ atom: `solved:${p.id}`, kind: 'set', by: `puzzle.solve:${p.id}` });
  }
  for (const e of content.endings) readText(e.epilogue, 'epilogue', `ending:${e.id}`);
  for (const a of content.achievements) read(a.if, 'achievement.if', `achievement:${a.id}`);
  for (const n of content.notebook) for (const a of n.asides ?? []) read(a.if, 'aside.if', `aside:${n.id}#${a.key}`);
  // What the UI writes by itself: anomalies found outside the engine (console commands, keys, the title screen).
  for (const a of content.anomalies) {
    if (!['choice', 'event', 'lightsout'].includes(a.trigger.kind)) writes.push({ atom: `anomaly:${a.id}`, kind: 'set', by: `ui:${a.trigger.kind}` });
  }

  const named = (kind: string) => new Set(reads.filter((r) => kindOf(r.atom) === kind).map((r) => valueOf(r.atom)));
  const onceLoop = new Set<string>();
  const onceGame = new Set<string>();
  for (const s of content.scenes) for (const c of s.choices) (c.once === 'loop' ? onceLoop : c.once === 'game' ? onceGame : null)?.add(c.id);

  // Thresholds: play-deciding sites only; achievement and aside reads are listed apart.
  const max: Record<string, number> = {};
  const displayOnly: Record<string, number[]> = {};
  const periods: number[] = [];
  for (const r of reads) {
    const k = kindOf(r.atom);
    if (k === 'loopMod') {
      if (!DISPLAY_ONLY_SITES.has(r.site)) periods.push(Number(valueOf(r.atom).split(',')[0]));
      continue;
    }
    if (!(NUM_KINDS as readonly string[]).includes(k)) continue;
    const n = Number(valueOf(r.atom));
    if (DISPLAY_ONLY_SITES.has(r.site)) (displayOnly[k] ??= []).push(n);
    else max[k] = Math.max(max[k] ?? -Infinity, n);
  }
  for (const k of Object.keys(displayOnly)) displayOnly[k] = [...new Set(displayOnly[k])].filter((n) => n > (max[k] ?? -Infinity)).sort((a, b) => a - b);
  for (const k of Object.keys(displayOnly)) if (displayOnly[k]!.length === 0) delete displayOnly[k];
  const gcd = (a: number, b: number): number => (b === 0 ? a : gcd(b, a % b));
  const loopCycle = periods.reduce((a, b) => (a * b) / gcd(a, b), 1);
  // The obsession check at reset reads the loop just ended: `loop − 1 >= infiniteFromLoop` after the increment.
  const loopCap = Math.max(max['loopGte'] ?? 1, content.obsession.infiniteFromLoop);
  const loopsInActCap = max['loopsInActGte'] ?? 0;

  // The three facts (§4.7).
  const hubs = new Set(content.scenes.filter((s) => s.hub).map((s) => s.id));
  const openers: Analysis['puzzleFacts']['openers'] = [];
  const openersOffHub: string[] = [];
  for (const s of content.scenes) {
    for (const c of s.choices) {
      const p = (c.effects ?? []).find((e): e is { puzzle: string } => 'puzzle' in e);
      if (!p) continue;
      openers.push({ puzzle: p.puzzle, choice: c.id, scene: s.id });
      const moves = (c.effects ?? []).some((e) => 'go' in e || 'scene' in e || 'hub' in e) || c.to !== undefined;
      if (!hubs.has(s.id) || moves) openersOffHub.push(c.id);
    }
  }
  const timedOutcomes: string[] = [];
  const MOVING = ['time', 'timeTo', 'go', 'scene', 'hub', 'puzzle'];
  for (const p of content.puzzles) {
    for (const [which, effects] of [['onSolve', p.onSolve], ['onFail', p.onFail ?? []]] as const) {
      for (const e of effects) if (MOVING.includes(effectKind(e))) timedOutcomes.push(`${p.id}.${which}: ${effectKind(e)}`);
    }
  }
  const eventEffects: string[] = [];
  for (const ev of content.events) for (const e of ev.effects ?? []) if (!['flag', 'lflag', 'anomaly'].includes(effectKind(e))) eventEffects.push(`${ev.id}: ${effectKind(e)}`);
  const darkPuzzles = content.lightsOut.filter((r) => r.puzzle).map((r) => ({ puzzle: r.puzzle!, rule: r.id }));

  return {
    reads,
    writes,
    keep: {
      know: new Set([...named('know'), ...content.notebook.filter((n) => n.asides?.length).map((n) => n.id)]),
      anomaly: named('anomaly'),
      used: named('used'),
      usedEver: named('usedEver'),
    },
    ids: {
      fragments: new Set(writes.filter((w) => kindOf(w.atom) === 'fragment').map((w) => valueOf(w.atom))).size,
      fudges: new Set(content.scenes.flatMap((sc) => sc.choices.flatMap((c) => (c.effects ?? []).flatMap((e) => ('fudge' in e ? [e.fudge] : []))))).size,
      chases: new Set(content.scenes.flatMap((sc) => sc.choices.flatMap((c) => (c.effects ?? []).flatMap((e) => ('chase' in e ? [e.chase] : []))))).size,
    },
    onceLoop,
    onceGame,
    thresholds: { loopCap, loopCycle, loopsInActCap, max, displayOnly },
    puzzleFacts: { openersOffHub, timedOutcomes, eventEffects, openers, darkPuzzles },
  };
}

/** Atoms read with both signs, and why (§4.6.1). */
export function bothSigns(a: Analysis): { atoms: string[]; viaNot: string[]; viaOrder: string[] } {
  const signs = new Map<string, { plain: Set<Sign>; withOrder: Set<Sign> }>();
  for (const r of a.reads) {
    const s = signs.get(r.atom) ?? { plain: new Set<Sign>(), withOrder: new Set<Sign>() };
    if (!r.byOrder) s.plain.add(r.sign);
    s.withOrder.add(r.sign);
    signs.set(r.atom, s);
  }
  const atoms = [...signs].filter(([, s]) => s.withOrder.size === 2).map(([k]) => k).sort();
  const viaNot = [...signs].filter(([, s]) => s.plain.size === 2).map(([k]) => k).sort();
  const viaOrder = atoms.filter((k) => !viaNot.includes(k));
  return { atoms, viaNot, viaOrder };
}

/** Every distinct atom read anywhere, sorted. */
export const atomsRead = (a: Analysis): string[] => [...new Set(a.reads.map((r) => r.atom))].sort();

/** Acts a content item can be found in, for anomalies the console view records (src/content/anomalies.ts). */
export function consoleAnomalies(content: Content): Array<{ id: string; acts: readonly Act[] }> {
  return content.anomalies.filter((a) => a.trigger.kind === 'command').map((a) => ({ id: a.id, acts: a.acts ?? [1, 2, 3] }));
}
