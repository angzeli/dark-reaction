/**
 * The content items a playthrough can witness (docs/PLAYTEST_PLAN.md §5), listed from the content
 * itself, in the vocabulary the search records: `scene:`, `choice:`, `text:`, `event:`, `nb:`,
 * `anomaly:`, `achievement:`, `lightsout:`, `phantom:`, `puzzle:<id>:<kind>`, `ending:`, `aside:`
 * and `act:`. Anything here that the search never witnesses is either proven unreachable (G2) or
 * listed as unknown.
 *
 * Left out, and said so: anomalies found only on the title screen (no game exists there) and the
 * achievements only they earn.
 */
import type { Content, TextRef } from '../../../src/engine/types.ts';

export interface Universe {
  items: string[];
  /** Out of any game's reach by construction, with why. */
  outside: Array<{ item: string; why: string }>;
}

export function universe(content: Content): Universe {
  const items = new Set<string>();
  const outside: Universe['outside'] = [];
  const texts = (refs: readonly TextRef[] | undefined) => {
    for (const r of refs ?? []) items.add(`text:${r.key}`);
  };
  for (const scene of content.scenes) {
    items.add(`scene:${scene.id}`);
    texts(scene.text);
    for (const c of scene.choices) {
      items.add(`choice:${c.id}`);
      texts(c.text);
    }
  }
  texts(content.loopStart);
  for (const e of content.events) {
    items.add(`event:${e.id}`);
    texts(e.text);
  }
  for (const r of content.lightsOut) {
    items.add(`lightsout:${r.id}`);
    texts(r.text);
  }
  for (const p of content.phantoms) items.add(`phantom:${p.entry}`);
  for (const n of content.notebook) {
    items.add(`nb:${n.id}`);
    for (const a of n.asides ?? []) items.add(`aside:${a.key}`);
  }
  for (const p of content.puzzles) {
    texts(p.solvedText);
    texts(p.failedText);
    texts(p.leftText);
    items.add(`puzzle:${p.id}:solved`).add(`puzzle:${p.id}:left`);
    if (p.onFail) items.add(`puzzle:${p.id}:failed`);
  }
  for (const e of content.endings) {
    items.add(`ending:${e.id}`);
    texts(e.epilogue);
  }
  for (const a of content.acts) items.add(`act:${a.act}`);
  items.add('act:1');
  const titleOnly = new Set<string>();
  for (const a of content.anomalies) {
    if (['clock', 'date', 'panel'].includes(a.trigger.kind)) {
      titleOnly.add(a.id);
      outside.push({ item: `anomaly:${a.id}`, why: `found on the title screen (${a.trigger.kind}), where no game exists` });
    } else items.add(`anomaly:${a.id}`);
  }
  for (const a of content.achievements) {
    const only = content.anomalies.filter((x) => x.achievement === a.id);
    if (!a.if && !a.choice && only.length && only.every((x) => titleOnly.has(x.id))) outside.push({ item: `achievement:${a.id}`, why: 'earned only by a title-screen anomaly' });
    else items.add(`achievement:${a.id}`);
  }
  return { items: [...items].sort(), outside: outside.sort((a, b) => (a.item < b.item ? -1 : 1)) };
}
