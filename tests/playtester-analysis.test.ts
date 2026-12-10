/**
 * The playtester's static side (scripts/playtester, docs/PLAYTEST_PLAN.md §4.3, §4.4, §4.6): the read
 * and write analysis, the item universe, the lemmas and the counters. Checked against the content
 * by independent means, so the tests hold as the content grows, and fail when an invariant breaks.
 */
import { describe, expect, it } from 'vitest';
import { CONTENT } from '../src/content/index.ts';
import type { Cond, Content } from '../src/engine/types.ts';
import { analyse, atomOf, bothSigns, consoleAnomalies, DISPLAY_ONLY_SITES, leaves } from '../scripts/playtester/lib/analysis.ts';
import { universe } from '../scripts/playtester/lib/items.ts';
import { counters } from '../scripts/playtester/lib/key.ts';
import { checkHubsWait, clockLemma, deadEndLemma } from '../scripts/playtester/lib/lemmas.ts';

const a = analyse(CONTENT);

/** Every condition in the content, found by walking it as plain data (independent of the analysis). */
function allConds(content: Content): Cond[] {
  const out: Cond[] = [];
  const walk = (x: unknown, key?: string) => {
    if (Array.isArray(x)) x.forEach((y) => walk(y));
    else if (x && typeof x === 'object') {
      if (key === 'if' || key === 'when') out.push(x as Cond);
      for (const [k, v] of Object.entries(x)) if (typeof v !== 'function') walk(v, k);
    }
  };
  walk(content);
  return out;
}

describe('playtester: read and write analysis', () => {
  it('lists every atom a condition in the content names', () => {
    const named = new Set(allConds(CONTENT).flatMap((c) => leaves(c).map((l) => l.atom)));
    const read = new Set(a.reads.map((r) => r.atom));
    for (const atom of named) expect(read, atom).toContain(atom);
  });

  it('gives a negative sign to every read under not', () => {
    const negated = new Set(allConds(CONTENT).flatMap((c) => leaves(c).filter((l) => l.sign === '-').map((l) => l.atom)));
    const both = bothSigns(a);
    for (const atom of negated) expect(a.reads.some((r) => r.atom === atom && r.sign === '-'), atom).toBe(true);
    expect(both.viaNot.length).toBeGreaterThan(0);
    // Counted from the content as plain data: an atom some condition reads both ways is read both ways…
    const signs = new Map<string, Set<string>>();
    for (const c of allConds(CONTENT)) for (const l of leaves(c)) signs.set(l.atom, (signs.get(l.atom) ?? new Set()).add(l.sign));
    for (const [atom, s] of signs) if (s.size === 2) expect(both.viaNot, atom).toContain(atom);
    // …and one read both ways only through a first-match list's order is read by one of those lists.
    const ordered = new Set([...CONTENT.lightsOut.map((r) => r.if), ...CONTENT.locations.flatMap((l) => (l.entry ?? []).map((e) => e.if))].flatMap((c) => leaves(c).map((l) => l.atom)));
    for (const atom of both.viaOrder) expect(ordered, atom).toContain(atom);
    expect(both.viaOrder.filter((x) => both.viaNot.includes(x))).toEqual([]);
  });

  it('derives the loop thresholds from the conditions that decide play', () => {
    const play = a.reads.filter((r) => !DISPLAY_ONLY_SITES.has(r.site));
    const nums = (kind: string) => play.filter((r) => r.atom.startsWith(`${kind}:`)).map((r) => Number(r.atom.slice(kind.length + 1)));
    expect(a.thresholds.loopCap).toBe(Math.max(...nums('loopGte'), CONTENT.obsession.infiniteFromLoop));
    expect(a.thresholds.loopsInActCap).toBe(Math.max(...nums('loopsInActGte')));
    const periods = play.filter((r) => r.atom.startsWith('loopMod:')).map((r) => Number(r.atom.slice(8).split(',')[0]));
    const gcd = (x: number, y: number): number => (y ? gcd(y, x % y) : x);
    expect(a.thresholds.loopCycle).toBe(periods.reduce((l, p) => (l * p) / gcd(l, p), 1));
  });

  it('keeps every notebook entry and anomaly that a play-deciding condition names', () => {
    for (const r of a.reads) {
      if (DISPLAY_ONLY_SITES.has(r.site)) continue;
      if (r.atom.startsWith('know:')) expect(a.keep.know, r.atom).toContain(r.atom.slice(5));
      if (r.atom.startsWith('anomaly:')) expect(a.keep.anomaly, r.atom).toContain(r.atom.slice(8));
      if (r.atom.startsWith('used:')) expect(a.keep.used, r.atom).toContain(r.atom.slice(5));
      if (r.atom.startsWith('usedEver:')) expect(a.keep.usedEver, r.atom).toContain(r.atom.slice(9));
    }
  });

  it('finds the three facts the puzzle reduction rests on (§4.7)', () => {
    const f = a.puzzleFacts;
    expect(f.openersOffHub).toEqual([]);
    expect(f.timedOutcomes).toEqual([]);
    expect(f.eventEffects).toEqual([]);
    expect(f.openers.length).toBeGreaterThan(0);
  });

  it('sees an opener moved off its hub, and a timed outcome', () => {
    const opener = a.puzzleFacts.openers[0]!;
    const moved: Content = {
      ...CONTENT,
      scenes: CONTENT.scenes.map((s) => (s.id !== opener.scene ? s : { ...s, choices: s.choices.map((c) => (c.id === opener.choice ? { ...c, effects: [...(c.effects ?? []), { go: 'roof' as const }] } : c)) })),
      puzzles: CONTENT.puzzles.map((p) => (p.id === opener.puzzle ? { ...p, onSolve: [...p.onSolve, { time: 3 }] } : p)),
    };
    const f = analyse(moved).puzzleFacts;
    expect(f.openersOffHub).toContain(opener.choice);
    expect(f.timedOutcomes.length).toBe(1);
  });

  it('lists the console anomalies and nothing that decides play reads them', () => {
    const ids = consoleAnomalies(CONTENT).map((x) => `anomaly:${x.id}`);
    expect(ids.length).toBeGreaterThan(0);
    expect(a.reads.filter((r) => ids.includes(r.atom) && !DISPLAY_ONLY_SITES.has(r.site))).toEqual([]);
  });

  it('names atoms the same way the engine checks them', () => {
    expect(atomOf({ flag: 'x' })).toBe('flag:x');
    expect(atomOf({ loopMod: [3, 1] })).toBe('loopMod:3,1');
    expect(atomOf({ fudgedEver: true })).toBe('fudgedEver');
    expect(atomOf({ all: [] })).toBeNull();
  });
});

describe('playtester: the item universe', () => {
  const u = universe(CONTENT);
  it('lists every scene, choice, event, rule, entry, puzzle result and ending', () => {
    for (const s of CONTENT.scenes) {
      expect(u.items).toContain(`scene:${s.id}`);
      for (const c of s.choices) expect(u.items).toContain(`choice:${c.id}`);
    }
    for (const e of CONTENT.events) expect(u.items).toContain(`event:${e.id}`);
    for (const r of CONTENT.lightsOut) expect(u.items).toContain(`lightsout:${r.id}`);
    for (const n of CONTENT.notebook) expect(u.items).toContain(`nb:${n.id}`);
    for (const e of CONTENT.endings) expect(u.items).toContain(`ending:${e.id}`);
    for (const p of CONTENT.puzzles) expect(u.items).toContain(`puzzle:${p.id}:left`);
  });
  it('leaves out only what the title screen finds, and says why', () => {
    // Opening the game at a time or on a day, or opening a panel (src/engine/types.ts AnomalyTrigger): no game exists then.
    const title = new Set(CONTENT.anomalies.filter((x) => ['clock', 'date', 'panel'].includes(x.trigger.kind)).map((x) => x.id));
    expect(title.size).toBeGreaterThan(0);
    for (const x of CONTENT.anomalies) expect(title.has(x.id) ? u.outside.map((o) => o.item) : u.items).toContain(`anomaly:${x.id}`);
    for (const o of u.outside) {
      expect(u.items).not.toContain(o.item);
      expect(o.why).toMatch(/title.screen/);
      if (o.item.startsWith('achievement:')) {
        const id = o.item.slice(12);
        const def = CONTENT.achievements.find((x) => x.id === id)!;
        expect(def.if ?? def.choice).toBeUndefined();
        expect(CONTENT.anomalies.filter((x) => x.achievement === id).every((x) => title.has(x.id))).toBe(true);
      }
    }
  });
});

describe('playtester: lemmas (§4.6)', () => {
  it('hold for the content', () => {
    for (const l of [deadEndLemma(CONTENT), clockLemma(CONTENT), checkHubsWait(CONTENT)]) {
      expect(l.failures).toEqual([]);
      expect(l.holds).toBe(true);
      expect(l.checked.length).toBeGreaterThan(0);
    }
  });

  it('fail when a no-Back scene loses its way out', () => {
    const trap = CONTENT.scenes.find((s) => s.noBack)!;
    const broken: Content = { ...CONTENT, scenes: CONTENT.scenes.map((s) => (s.id === trap.id ? { ...s, choices: s.choices.map((c) => ({ ...c, if: { flag: 'never' } })) } : s)) };
    expect(deadEndLemma(broken).holds).toBe(false);
    expect(clockLemma(broken).failures.join()).toContain(trap.id);
  });
});

describe('playtester: counters (§4.4)', () => {
  it('give every counter a ceiling and the loop twice its largest threshold', () => {
    const ks = counters(a, CONTENT.obsession);
    expect(ks.map((k) => k.name)).toEqual(['loop', 'minute', 'obsession', 'fragments', 'uncorrected fudges', 'fudgesEver']);
    const loopReads = a.reads.filter((r) => r.atom.startsWith('loopGte:')).map((r) => Number(r.atom.slice(8)));
    expect(ks[0]!.ceiling).toBe(2 * Math.max(a.thresholds.loopCap, ...loopReads));
    expect(ks.find((k) => k.name === 'minute')!.ceiling).toBe(46);
    for (const k of ks) expect(k.ceiling).toBeGreaterThan(0);
  });
});
