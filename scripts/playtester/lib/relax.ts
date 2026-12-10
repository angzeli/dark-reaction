/**
 * The structural relaxation (docs/PLAYTEST_PLAN.md §4.6.4) and the lower bounds it gives (§5, D4).
 *
 * An over-approximation of the whole game, as rules over facts: facts are only ever gained (nothing is
 * taken, unflagged or struck), a negative read always holds, a scene once reached is kept, the
 * once-limits are ignored, every puzzle can be solved, failed or left wherever it opens, and the clock
 * is reduced to two facts: a minute past 0 needs an action, and 03:33 needs an action a night.
 *
 * Each fact gets two costs, computed as separate least fixpoints (h_max, the planning heuristic):
 * `a`, the fewest actions any real play needs to reach it, and `n`, the fewest 03:33s. A conjunction
 * costs the most of its parts, an alternative the least, a negation nothing. Both are admissible: a
 * real play of k actions over m nights that reaches a fact proves a ≤ k and n ≤ m, because each rule
 * below charges no more than the engine does (an action for each choice, walk, Back, wait or puzzle
 * result; at least one action and one 03:33 per night; an act or a phantom only at a 02:47). A fact
 * whose cost is infinite is **structurally unreachable**: no play of the real game reaches it.
 *
 * Every witness is checked against both bounds (`checkBounds`): a witness shorter than its bound would
 * mean this file models the engine wrongly, and is reported as the tool being wrong.
 */
import type { Cond, Content, Effect, LocationId, TextRef } from '../../../src/engine/types.ts';

export interface Cost {
  /** Fewest actions. */
  a: number;
  /** Fewest 03:33s passed. */
  n: number;
}

type Dim = 'a' | 'n';

interface Rule {
  head: string;
  /** Facts needed, each with what getting from it to here costs at least. */
  pre: Array<{ fact: string; a: number; n: number }>;
  cond?: Cond | undefined;
  /** Added after the maximum: the rule's own action, say. */
  step: Cost;
  /** A floor on the result, per dimension (an event at minute 38 needs an action, whatever it reads). */
  floor?: Partial<Cost>;
  /** A last adjustment, per dimension, given the value so far (a phantom waits for a 02:47). */
  post?: (d: Dim, v: number) => number;
  /** Read at 03:33, after that night's rise in obsession (engine.ts darkFalls) and before the loop changes. */
  at0333?: boolean;
  /** Where the rule comes from, for the proof of a fact's unreachability. */
  why: string;
}

export interface Relaxation {
  /** The cost of a fact, or of an item in the search's vocabulary (`items.ts`); infinite if unreachable. */
  cost(itemOrFact: string): Cost;
  /** For a fact the relaxation can't reach: the leaf facts its rules need that are themselves unreachable. */
  blockers(itemOrFact: string): string[];
  /** Facts and rules, for the report. */
  size: { facts: number; rules: number; rounds: number };
}

const INF = Number.POSITIVE_INFINITY;

/** The search's item names that the relaxation names differently. */
function factOf(item: string): string {
  if (item.startsWith('choice:')) return `offered:${item.slice(7)}`;
  if (item.startsWith('nb:')) return `know:${item.slice(3)}`;
  return item;
}

export function relax(content: Content): Relaxation {
  const rules: Rule[] = [];
  const base = new Set<string>(['act:1']);
  const add = (head: string, pre: Array<string | { fact: string; a: number; n: number }>, cond: Cond | undefined, why: string, step: Partial<Cost> = {}, extra: Pick<Rule, 'floor' | 'post' | 'at0333'> = {}) =>
    rules.push({ head, pre: pre.map((p) => (typeof p === 'string' ? { fact: p, a: 0, n: 0 } : p)), cond, step: { a: step.a ?? 0, n: step.n ?? 0 }, why, ...extra });

  const locations = new Map(content.locations.map((l) => [l.id, l] as const));
  /** The scenes a room can show on arrival, each with what it needs (the hub as the fallback needs nothing). */
  const entry = (loc: LocationId): Array<{ scene: string; cond?: Cond }> => {
    const l = locations.get(loc)!;
    return [...(l.entry ?? []).map((e) => ({ scene: e.scene, cond: e.if })), { scene: l.hub }];
  };
  const texts = (refs: readonly TextRef[] | undefined, pre: string[], why: string, step: Partial<Cost> = {}, extra: Pick<Rule, 'at0333'> = {}) => {
    for (const r of refs ?? []) add(`text:${r.key}`, pre, r.if, why, step, extra);
  };
  /** Every chase id any effect writes (each raises obsession once a night). */
  const chaseIds = new Set<string>();
  const anomalyAchievement = new Map(content.anomalies.filter((a) => a.achievement).map((a) => [a.id, a.achievement!] as const));

  const effects = (list: readonly Effect[] | undefined, pre: string[], why: string, here?: LocationId) => {
    for (const e of list ?? []) {
      if ('learn' in e) add(`know:${e.learn}`, pre, undefined, why);
      else if ('flag' in e) add(`flag:${e.flag}`, pre, undefined, why);
      else if ('lflag' in e) add(`lflag:${e.lflag}`, pre, undefined, why);
      else if ('give' in e) add(`item:${e.give}`, pre, undefined, why);
      else if ('fragment' in e) add(`fragment:${e.fragment}`, pre, undefined, why);
      else if ('fudge' in e) {
        add(`know:${e.fudge}`, pre, undefined, why);
        add(`fudge:${e.fudge}`, pre, undefined, why);
      } else if ('chase' in e) {
        chaseIds.add(e.chase);
        add('chase', pre, undefined, why);
      }
      else if ('anomaly' in e) add(`anomaly:${e.anomaly}`, pre, undefined, why);
      else if ('solve' in e) add(`solved:${e.solve}`, pre, undefined, why);
      else if ('puzzle' in e) add(`pzopen:${e.puzzle}`, pre, undefined, why);
      else if ('ending' in e) add(`ending:${e.ending}`, pre, undefined, why);
      else if ('scene' in e) add(`scene:${e.scene}`, pre, undefined, why);
      else if ('go' in e) for (const x of entry(e.go)) add(`scene:${x.scene}`, pre, x.cond, `${why} (walk)`);
      else if ('hub' in e && here) for (const x of entry(here)) add(`scene:${x.scene}`, pre, x.cond, `${why} (hub)`);
      // time, timeTo, rest, unflag, unlflag, take: nothing is gained.
    }
  };

  // 02:47: the start room, the loop's own effects and text. Every night, from the first.
  for (const x of entry(content.start.location)) add(`scene:${x.scene}`, [], x.cond, '02:47');
  effects(content.onLoopStart, [], 'loopStart');
  texts(content.loopStart, [], 'loopStart');

  for (const s of content.scenes) {
    const here = [`scene:${s.id}`];
    texts(s.text, here, `scene:${s.id}`);
    effects(s.onEnter, here, `scene.enter:${s.id}`, s.location);
    add(`at:${s.location}`, here, undefined, `scene:${s.id}`);
    // Walking from a hub to any other room, and Back to the room's hub, are actions.
    // A walk spends its minutes before the room picks its entry scene (engine.ts walk), so the walk can meet the entry's condition: it's charged on the premise. Back spends none.
    if (s.hub) for (const l of content.locations) if (l.id !== s.location) for (const x of entry(l.id)) add(`scene:${x.scene}`, [{ fact: `scene:${s.id}`, a: 1, n: 0 }], x.cond, `walk from ${s.id}`);
    if (!s.hub && !s.noBack) for (const x of entry(s.location)) add(`scene:${x.scene}`, here, x.cond, `back from ${s.id}`, { a: 1 });
    for (const c of s.choices) {
      add(`offered:${c.id}`, here, c.if, `scene:${s.id}`);
      add(`take:${c.id}`, [`offered:${c.id}`], undefined, `choice:${c.id}`, { a: 1 });
      // A choice's result text is read at the moment of choosing (engine.ts act), and shown after it.
      texts(c.text, [`offered:${c.id}`], `choice:${c.id}`, { a: 1 });
      if (c.to) add(`scene:${c.to}`, [`take:${c.id}`], undefined, `choice:${c.id}`);
      effects(c.effects, [`take:${c.id}`], `choice:${c.id}`, s.location);
    }
  }
  for (const s of content.scenes) for (const c of s.choices) for (const a of content.achievements) if (a.choice === c.id) add(`achievement:${a.id}`, [`offered:${c.id}`], a.if, `achievement:${a.id}`, { a: 1 });

  // A minute past 0 needs an action: an event at minute m > 0 can't fire before one.
  for (const ev of content.events) {
    add(`event:${ev.id}`, [], ev.if, `event:${ev.id}`, {}, { floor: { a: ev.minute > 0 ? 1 : 0 } });
    texts(ev.text, [`event:${ev.id}`], `event:${ev.id}`);
    effects(ev.effects, [`event:${ev.id}`], `event:${ev.id}`);
  }
  // 03:33 needs an action that night.
  for (const r of content.lightsOut) {
    add(`lightsout:${r.id}`, [], r.if, `lightsout:${r.id}`, {}, { floor: { a: 1 }, at0333: true });
    texts(r.text, [`lightsout:${r.id}`], `lightsout:${r.id}`, {}, { at0333: true });
    effects(r.effects, [`lightsout:${r.id}`], `lightsout:${r.id}`);
    if (r.puzzle) add(`pzopen:${r.puzzle}`, [`lightsout:${r.id}`], undefined, `lightsout:${r.id}`);
    if (r.ending) add(`ending:${r.ending}`, [`lightsout:${r.id}`], undefined, `lightsout:${r.id}`);
  }
  // An act opens at a 02:47, a night after the last one at the earliest.
  for (const a of [...content.acts].sort((x, y) => x.act - y.act)) add(`act:${a.act}`, [{ fact: `act:${a.act - 1}`, a: 1, n: 1 }], a.when, `act:${a.act}`);

  // A phantom is checked at a 02:47: at the first only if its condition holds before any action, otherwise at a later one.
  let aFinal: Map<string, number> | null = null;
  for (const p of content.phantoms) {
    add(`phantom:${p.entry}`, [], p.when, `phantom:${p.entry}`, {}, {
      post: (d, v) => (d === 'a' ? (v > 0 ? Math.max(v, 1) : 0) : Math.max(v, aFinal && condCost(p.when, 'a', aFinal) > 0 ? 1 : 0)),
    });
    add(`know:${p.entry}`, [`phantom:${p.entry}`], undefined, `phantom:${p.entry}`);
  }
  // A page in your handwriting shows its body when it's written, whatever writes it (engine.ts learn).
  for (const n of content.notebook) if (n.kind === 'phantom') add(`text:${n.body}`, [`know:${n.id}`], undefined, `learn:${n.id}`);

  for (const p of content.puzzles) {
    const open = [`pzopen:${p.id}`];
    for (const kind of ['solved', 'left', 'failed'] as const) add(`puzzle:${p.id}:${kind}`, open, undefined, `puzzle:${p.id}`, { a: 1 });
    add(`solved:${p.id}`, [`puzzle:${p.id}:solved`], undefined, `puzzle:${p.id}`);
    effects(p.onSolve, [`puzzle:${p.id}:solved`], `puzzle.solve:${p.id}`);
    effects(p.onFail, [`puzzle:${p.id}:failed`], `puzzle.fail:${p.id}`);
    texts(p.solvedText, [`puzzle:${p.id}:solved`], `puzzle:${p.id}`);
    texts(p.failedText, [`puzzle:${p.id}:failed`], `puzzle:${p.id}`);
    texts(p.leftText, [`puzzle:${p.id}:left`], `puzzle:${p.id}`);
  }
  // The obsession ending, at a 02:47 (engine.ts reset): its threshold, from its night on.
  const ob = content.obsession;
  add('ending:infinite', [], { obsessionGte: ob.infinite }, 'reset (obsession)', {}, { floor: { a: ob.infiniteFromLoop, n: ob.infiniteFromLoop }, at0333: true });
  for (const e of content.endings) texts(e.epilogue, [`ending:${e.id}`], `ending:${e.id}`);
  for (const a of content.achievements) if (a.if && !a.choice) add(`achievement:${a.id}`, [], a.if, `achievement:${a.id}`);
  for (const [anomaly, achievement] of anomalyAchievement) add(`achievement:${achievement}`, [`anomaly:${anomaly}`], undefined, `anomaly:${anomaly}`);
  // Found outside the engine (items.ts leaves the title screen's out): a console command, or keys in a calm scene.
  for (const a of content.anomalies) {
    if (a.trigger.kind === 'command') add(`anomaly:${a.id}`, ['pzopen:console'], undefined, `console:${a.trigger.command}`);
    else if (a.trigger.kind === 'keys') add(`anomaly:${a.id}`, [], undefined, 'keys');
  }
  for (const n of content.notebook) for (const a of n.asides ?? []) add(`aside:${a.key}`, [`know:${n.id}`], a.if, `aside:${n.id}`);

  // Fudge and fragment ids, for the counting conditions.
  const fudges = [...new Set(rules.filter((r) => r.head.startsWith('fudge:')).map((r) => r.head))];
  const fragments = [...new Set(rules.filter((r) => r.head.startsWith('fragment:')).map((r) => r.head))];
  const perNight = chaseIds.size + 1;

  const kth = (facts: readonly string[], k: number, cost: Map<string, number>): number => {
    if (k <= 0) return 0;
    const xs = facts.map((f) => cost.get(f) ?? INF).sort((x, y) => x - y);
    return xs[k - 1] ?? INF;
  };
  const loops = (k: number) => Math.max(0, k - 1); // loop k: k − 1 nights passed, an action each.

  /** `late`: read at 03:33, after that night's rise in obsession. */
  function condCost(c: Cond | undefined, d: Dim, cost: Map<string, number>, late = false): number {
    if (!c) return 0;
    const f = (fact: string) => (base.has(fact) ? 0 : (cost.get(fact) ?? INF));
    if ('all' in c) return c.all.reduce((m, x) => Math.max(m, condCost(x, d, cost, late)), 0);
    if ('any' in c) return c.any.reduce((m, x) => Math.min(m, condCost(x, d, cost, late)), INF);
    if ('not' in c) return 0;
    if ('flag' in c) return f(`flag:${c.flag}`);
    if ('lflag' in c) return f(`lflag:${c.lflag}`);
    if ('know' in c) return f(`know:${c.know}`);
    if ('item' in c) return f(`item:${c.item}`);
    if ('solved' in c) return f(`solved:${c.solved}`);
    if ('act' in c) return c.act <= 1 ? 0 : f(`act:${c.act}`);
    if ('actGte' in c) return c.actGte <= 1 ? 0 : f(`act:${c.actGte}`);
    if ('loopGte' in c) return loops(c.loopGte);
    if ('minuteGte' in c) return d === 'a' && c.minuteGte > 0 ? 1 : 0;
    if ('minuteLt' in c) return c.minuteLt > 0 ? 0 : INF;
    if ('at' in c) return f(`at:${c.at}`);
    if ('scene' in c) return f(`scene:${c.scene}`);
    if ('obsessionGte' in c) {
      if (c.obsessionGte <= 0) return 0;
      const chase = f('chase');
      // Obsession rises by at most a chase id each and one at 03:33, a night; read at 03:33, that night's rise has come too.
      return d === 'a' ? chase : Math.max(chase, Math.ceil((c.obsessionGte - chaseIds.size - (late ? 1 : 0)) / perNight));
    }
    if ('obsessionLt' in c) return c.obsessionLt > 0 ? 0 : INF;
    if ('uncorrectedGte' in c) return kth(fudges, c.uncorrectedGte, cost);
    if ('fudgedEver' in c) return kth(fudges, 1, cost);
    if ('fragment' in c) return f(`fragment:${c.fragment}`);
    if ('fragmentsGte' in c) return kth(fragments, c.fragmentsGte, cost);
    if ('loopsInActGte' in c) return Math.max(0, c.loopsInActGte);
    if ('used' in c) return f(`take:${c.used}`);
    if ('usedEver' in c) return f(`take:${c.usedEver}`);
    if ('loopMod' in c) return c.loopMod[1];
    if ('anomaly' in c) return f(`anomaly:${c.anomaly}`);
    if ('ended' in c) return content.endings.reduce((m, e) => Math.min(m, f(`ending:${e.id}`)), INF);
    if ('always' in c) return 0;
    const unknown: never = c;
    throw new Error(`relax: unknown condition ${JSON.stringify(unknown)}`);
  }

  let rounds = 0;
  const solve = (d: Dim): Map<string, number> => {
    const cost = new Map<string, number>();
    for (const b of base) cost.set(b, 0);
    for (let changed = true; changed; ) {
      changed = false;
      rounds++;
      for (const r of rules) {
        let v = condCost(r.cond, d, cost, r.at0333);
        for (const p of r.pre) v = Math.max(v, (base.has(p.fact) ? 0 : (cost.get(p.fact) ?? INF)) + p[d]);
        if (v === INF) continue;
        v = Math.max(v + r.step[d], r.floor?.[d] ?? 0);
        if (r.post) v = r.post(d, v);
        if (v < (cost.get(r.head) ?? INF)) {
          cost.set(r.head, v);
          changed = true;
        }
      }
    }
    return cost;
  };
  const a = solve('a');
  aFinal = a;
  const n = solve('n');

  const cost = (x: string): Cost => {
    const fact = factOf(x);
    return { a: a.get(fact) ?? (base.has(fact) ? 0 : INF), n: n.get(fact) ?? (base.has(fact) ? 0 : INF) };
  };
  /** The leaf facts a fact's rules read that are themselves unreachable: why it can't be reached. */
  const blockers = (x: string): string[] => {
    const fact = factOf(x);
    if ((a.get(fact) ?? INF) < INF) return [];
    const out = new Set<string>();
    const leaves = (c: Cond | undefined, acc: Set<string>) => {
      if (!c || 'not' in c) return;
      if ('all' in c) return c.all.forEach((y) => leaves(y, acc));
      if ('any' in c) return c.any.forEach((y) => leaves(y, acc));
      if (condCost(c, 'a', a) === INF) acc.add(JSON.stringify(c));
    };
    const ruled = rules.filter((r) => r.head === fact);
    if (ruled.length === 0) return ['(nothing writes it)'];
    for (const r of ruled) {
      for (const p of r.pre) if ((a.get(p.fact) ?? (base.has(p.fact) ? 0 : INF)) === INF) out.add(p.fact);
      leaves(r.cond, out);
    }
    return [...out].sort();
  };
  const facts = new Set(rules.map((r) => r.head));
  return { cost, blockers, size: { facts: facts.size, rules: rules.length, rounds } };
}

/**
 * Each witness of an item in the report's universe (`items.ts`) must be at least as long as its bound,
 * in actions and in nights: otherwise the relaxation is wrong. Other witnesses (a system notice's key
 * on the first screen, say) name nothing the relaxation models.
 */
export function checkBounds(rx: Relaxation, witnesses: ReadonlyMap<string, { path: readonly unknown[]; nights: number }>, items: ReadonlySet<string>): string[] {
  const out: string[] = [];
  for (const [item, w] of [...witnesses].sort((x, y) => (x[0] < y[0] ? -1 : 1))) {
    if (!items.has(item)) continue;
    const c = rx.cost(item);
    if (c.a === INF) out.push(`${item}: witnessed, but the relaxation can't reach it`);
    else if (c.a > w.path.length) out.push(`${item}: witnessed in ${w.path.length} actions, under its bound of ${c.a}`);
    else if (c.n > w.nights) out.push(`${item}: witnessed in ${w.nights} nights, under its bound of ${c.n}`);
  }
  return out;
}
