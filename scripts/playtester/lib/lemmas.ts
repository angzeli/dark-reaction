/**
 * The two lemmas of docs/PLAYTEST_PLAN.md §4.6, re-proved from the content on every run.
 *
 * - Dead ends: `choices()` offers travel and wait at every hub, Back in every other scene unless it
 *   is `noBack`, and Back in both menus; an open puzzle can always be left. So a state with nothing
 *   to do needs a `noBack` scene whose every choice is hidden. If each `noBack` scene has a choice
 *   with no condition, no once and no cost that leads to its hub, no dead end can exist.
 * - 03:33: from any state the clock can be run on to 03:33, because every scene has a zero-minute way
 *   to a hub (whatever the time and the flags) and every hub can wait. So softlocks are decided at
 *   02:47 states (§4.6.3).
 *
 * The structural half is checked here; the engine half (every hub offers Wait, a wait always moves
 * the clock) is checked on the real engine by `checkHubsWait` and, during the search, on every wait.
 */
import { Game, newGameState } from '../../../src/engine/engine.ts';
import type { ChoiceDef, Content, SceneDef } from '../../../src/engine/types.ts';

export interface LemmaResult {
  holds: boolean;
  /** What was checked, one line each, in content order. */
  checked: string[];
  /** Why it fails, if it does. */
  failures: string[];
}

/** The destinations a choice can send you to without spending minutes, or null if it costs time or moves you by walking. */
function zeroMinuteTargets(content: Content, scene: SceneDef, c: ChoiceDef): string[] | null {
  if ((c.cost ?? 0) !== 0) return null;
  const effects = c.effects ?? [];
  if (effects.some((e) => 'time' in e || 'timeTo' in e || 'go' in e || 'puzzle' in e || 'ending' in e)) return null;
  const loc = content.locations.find((l) => l.id === scene.location)!;
  let to: string[] = c.to ? [c.to] : [];
  for (const e of effects) {
    if ('scene' in e) to = [e.scene];
    if ('hub' in e) to = entryScenes(content, loc.id);
  }
  return to.length ? to : null;
}

/** Every scene a room can show on arrival: each entry rule's scene and the hub (any rule may or may not hold). */
export function entryScenes(content: Content, location: string): string[] {
  const loc = content.locations.find((l) => l.id === location)!;
  return [...new Set([...(loc.entry ?? []).map((e) => e.scene), loc.hub])];
}

/** §4.6.2: no state, not ended, is left with nothing to do. */
export function deadEndLemma(content: Content): LemmaResult {
  const checked: string[] = [];
  const failures: string[] = [];
  const hubs = new Set(content.scenes.filter((s) => s.hub).map((s) => s.id));
  for (const scene of content.scenes) {
    if (!scene.noBack) continue;
    // Every scene it can lead to must be a hub, which always offers travel and wait.
    const exit = scene.choices.find((c) => !c.if && !c.once && (zeroMinuteTargets(content, scene, c) ?? []).length > 0 && zeroMinuteTargets(content, scene, c)!.every((t) => hubs.has(t)));
    if (exit) checked.push(`${scene.id}: always offers ${exit.id}, free, to ${zeroMinuteTargets(content, scene, exit)!.join(' / ')}`);
    else failures.push(`${scene.id} is noBack and has no unconditional, repeatable, free choice back to its hub`);
  }
  return { holds: failures.length === 0, checked, failures };
}

/**
 * §4.6.3, structural half: every scene reaches a hub by moves that take no minutes and need no
 * condition, whatever the time and the flags. A fixpoint over "safe" scenes: a hub is safe; a scene
 * is safe if Back (where offered) or one unconditional free choice leads only to safe scenes.
 */
export function clockLemma(content: Content): LemmaResult {
  const safe = new Set(content.scenes.filter((s) => s.hub).map((s) => s.id));
  const how = new Map<string, string>([...safe].map((id) => [id, 'a hub'] as const));
  for (let changed = true; changed; ) {
    changed = false;
    for (const scene of content.scenes) {
      if (safe.has(scene.id)) continue;
      const routes: Array<{ via: string; to: string[] }> = [];
      if (!scene.noBack) routes.push({ via: 'Back', to: entryScenes(content, scene.location) });
      for (const c of scene.choices) {
        if (c.if || c.once) continue;
        const to = zeroMinuteTargets(content, scene, c);
        if (to) routes.push({ via: c.id, to });
      }
      const ok = routes.find((r) => r.to.every((t) => safe.has(t)));
      if (ok) {
        safe.add(scene.id);
        how.set(scene.id, `${ok.via} → ${ok.to.join(' / ')}`);
        changed = true;
      }
    }
  }
  const checked = content.scenes.filter((s) => safe.has(s.id)).map((s) => `${s.id}: ${how.get(s.id)}`);
  const failures = content.scenes.filter((s) => !safe.has(s.id)).map((s) => `${s.id} has no free, unconditional way to a hub`);
  return { holds: failures.length === 0, checked, failures };
}

/** §4.6.3, engine half: the real engine offers Wait in every hub, at the first and last minute of a night. */
export function checkHubsWait(content: Content): LemmaResult {
  const checked: string[] = [];
  const failures: string[] = [];
  for (const scene of content.scenes.filter((s) => s.hub)) {
    for (const minute of [0, 45]) {
      const state = newGameState(content);
      state.cards = [];
      state.scene = scene.id;
      state.location = scene.location;
      state.minute = minute;
      const ids = new Game(content, state).choices().map((c) => c.id);
      if (ids.includes('meta:wait')) checked.push(`${scene.id} at minute ${minute}: Wait offered`);
      else failures.push(`${scene.id} at minute ${minute}: no Wait`);
    }
  }
  return { holds: failures.length === 0, checked, failures };
}
