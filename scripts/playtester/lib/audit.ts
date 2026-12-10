/**
 * The condition audit (docs/PLAYTEST_PLAN.md §5: constant reads, choices with no later effect).
 *
 * An auditing copy of the content puts a proxy on every condition the engine evaluates at the top: a
 * choice's `if`, a paragraph's `if`, an entry rule, an event, a lights-out rule, an act, a phantom, an
 * achievement, an aside. `holds()` (src/engine/conditions.ts) always asks first whether a condition is
 * an `all`; the proxy notes that question and, while the audit is on, evaluates the condition itself
 * against the state the engine is reading, leaf by leaf: each leaf's value, and whether flipping that
 * leaf alone would flip the whole (the leaf is **decisive** there). Everything else passes through to
 * the content's own objects, so play is unchanged: the proxy only answers `in` as the object would.
 *
 * Every condition the engine reads is a root of one of these sites, or nested inside one (`analysis.ts`
 * lists the same thirteen places), so the audit sees every evaluation the search makes while it is on.
 * The counts are sums, so merging nights in any order gives the same totals.
 */
import { holds } from '../../../src/engine/conditions.ts';
import type { Cond, Content, GameState, TextRef } from '../../../src/engine/types.ts';
import { atomOf, type Site } from './analysis.ts';

export interface AuditLeaf {
  atom: string;
  sign: '+' | '-';
  cond: Cond;
}

export interface AuditSite {
  id: number;
  site: Site;
  /** What reads it: `choice:<id>`, `scene:<id>`, `event:<id>`, `lightsout:<id>`… */
  owner: string;
  cond: Cond;
  /** Its leaves, in the order `holds` meets them. */
  leaves: AuditLeaf[];
  /** Where its leaves start in the flat leaf arrays. */
  at: number;
  /** The condition as a flat tree (root first), for `note`; with scratch space for one evaluation. */
  tree: TreeNode[];
  scratch: { node: Uint8Array; leaf: Uint8Array; decisive: Uint8Array };
  /** For a puzzle's text: the outcome whose list holds it (all three share the owner). */
  part?: 'solved' | 'failed' | 'left';
}

/** A node of a condition: a leaf (`holds` decides it), `all`, `any` or `not`. */
interface TreeNode {
  op: 'leaf' | 'all' | 'any' | 'not';
  kids: number[];
  /** For a leaf: its index among the site's leaves, and its condition. */
  leaf: number;
  cond: Cond;
}

function compile(c: Cond, nodes: TreeNode[] = [], next = { leaf: 0 }): TreeNode[] {
  const node: TreeNode = { op: 'all' in c ? 'all' : 'any' in c ? 'any' : 'not' in c ? 'not' : 'leaf', kids: [], leaf: -1, cond: c };
  nodes.push(node);
  const kids = 'all' in c ? c.all : 'any' in c ? c.any : 'not' in c ? [c.not] : [];
  for (const k of kids) {
    node.kids.push(nodes.length);
    compile(k, nodes, next);
  }
  if (node.op === 'leaf') node.leaf = next.leaf++;
  return nodes;
}

/** Counts for one night (or the run): per site, evaluations true and false; per leaf, true, false, and decisive when true or false. */
export interface AuditCounts {
  t: number[];
  f: number[];
  lt: number[];
  lf: number[];
  ldt: number[];
  ldf: number[];
}

/** Where the audit writes while it is on, and the state it reads. One evaluation at a time per thread. */
export const AUDIT: { counts: AuditCounts | null; state: GameState | null } = { counts: null, state: null };

function leavesOf(c: Cond, neg = false, out: AuditLeaf[] = []): AuditLeaf[] {
  if ('all' in c) for (const x of c.all) leavesOf(x, neg, out);
  else if ('any' in c) for (const x of c.any) leavesOf(x, neg, out);
  else if ('not' in c) leavesOf(c.not, !neg, out);
  else out.push({ atom: atomOf(c)!, sign: neg ? '-' : '+', cond: c });
  return out;
}

/** Evaluate a tree from its leaf values, with leaf `flip` flipped (−1: none). Every leaf is visited, so indices stay in step. The slow way, kept to check `note` against. */
export function evalTree(c: Cond, vals: readonly boolean[], flip: number, idx: { i: number }): boolean {
  if ('all' in c) return c.all.map((x) => evalTree(x, vals, flip, idx)).every(Boolean);
  if ('any' in c) return c.any.map((x) => evalTree(x, vals, flip, idx)).some(Boolean);
  if ('not' in c) return !evalTree(c.not, vals, flip, idx);
  const i = idx.i++;
  return i === flip ? !vals[i] : vals[i]!;
}

export function emptyCounts(sites: readonly AuditSite[]): AuditCounts {
  const n = sites.length;
  const l = sites.reduce((m, s) => m + s.leaves.length, 0);
  const z = (k: number) => new Array<number>(k).fill(0);
  return { t: z(n), f: z(n), lt: z(l), lf: z(l), ldt: z(l), ldf: z(l) };
}

export function addCounts(into: AuditCounts, from: AuditCounts): void {
  for (const k of ['t', 'f', 'lt', 'lf', 'ldt', 'ldf'] as const) for (let i = 0; i < into[k].length; i++) into[k][i]! += from[k][i]!;
}

/** The auditing copy of the content, and its sites in a fixed order. */
export function auditContent(content: Content): { content: Content; sites: AuditSite[] } {
  const sites: AuditSite[] = [];
  let at = 0;
  const wrap = <C extends Cond | undefined>(c: C, site: Site, owner: string, part?: AuditSite['part']): C => {
    if (!c) return c;
    const leaves = leavesOf(c);
    const tree = compile(c);
    const s: AuditSite = { id: sites.length, site, owner, cond: c, leaves, at, tree, scratch: { node: new Uint8Array(tree.length), leaf: new Uint8Array(leaves.length), decisive: new Uint8Array(leaves.length) }, ...(part ? { part } : {}) };
    at += s.leaves.length;
    sites.push(s);
    return new Proxy(c, {
      has(target, key) {
        if (key === 'all' && AUDIT.counts && AUDIT.state) note(s, AUDIT.counts, AUDIT.state);
        return Reflect.has(target, key);
      },
    }) as C;
  };
  const refs = (rs: readonly TextRef[] | undefined, site: Site, owner: string, part?: AuditSite['part']): TextRef[] | undefined => rs?.map((r) => (r.if ? { ...r, if: wrap(r.if, site, owner, part) } : r));

  const scenes = content.scenes.map((s) => ({
    ...s,
    text: refs(s.text, 'scene.text', `scene:${s.id}`)!,
    choices: s.choices.map((c) => {
      const copy = { ...c };
      if (c.if) copy.if = wrap(c.if, 'choice.if', `choice:${c.id}`);
      if (c.text) copy.text = refs(c.text, 'choice.text', `choice:${c.id}`)!;
      return copy;
    }),
  }));
  const locations = content.locations.map((l) => (l.entry ? { ...l, entry: l.entry.map((e) => ({ ...e, if: wrap(e.if, 'entry', `entry:${l.id}->${e.scene}`) })) } : l));
  const loopStart = refs(content.loopStart, 'loopStart', 'loopStart')!;
  const events = content.events.map((e) => {
    const copy = { ...e, text: refs(e.text, 'event.text', `event:${e.id}`)! };
    if (e.if) copy.if = wrap(e.if, 'event.if', `event:${e.id}`);
    return copy;
  });
  const lightsOut = content.lightsOut.map((r) => {
    const copy = { ...r, if: wrap(r.if, 'lightsout.if', `lightsout:${r.id}`) };
    if (r.text) copy.text = refs(r.text, 'lightsout.text', `lightsout:${r.id}`)!;
    return copy;
  });
  const acts = content.acts.map((a) => ({ ...a, when: wrap(a.when, 'act.when', `act:${a.act}`) }));
  const phantoms = content.phantoms.map((p) => ({ ...p, when: wrap(p.when, 'phantom.when', `phantom:${p.entry}`) }));
  const puzzles = content.puzzles.map((p) => {
    const copy = { ...p };
    if (p.solvedText) copy.solvedText = refs(p.solvedText, 'puzzle.text', `puzzle:${p.id}`, 'solved')!;
    if (p.failedText) copy.failedText = refs(p.failedText, 'puzzle.text', `puzzle:${p.id}`, 'failed')!;
    if (p.leftText) copy.leftText = refs(p.leftText, 'puzzle.text', `puzzle:${p.id}`, 'left')!;
    return copy;
  });
  const endings = content.endings.map((e) => ({ ...e, epilogue: refs(e.epilogue, 'epilogue', `ending:${e.id}`)! }));
  const achievements = content.achievements.map((a) => (a.if ? { ...a, if: wrap(a.if, 'achievement.if', `achievement:${a.id}`) } : a));
  const notebook = content.notebook.map((n) => (n.asides ? { ...n, asides: n.asides.map((x) => (x.if ? { ...x, if: wrap(x.if, 'aside.if', `aside:${n.id}#${x.key}`) } : x)) } : n));
  return { content: { ...content, scenes, locations, loopStart, events, lightsOut, acts, phantoms, puzzles, endings, achievements, notebook }, sites };
}

/**
 * One evaluation of a site: its value, each leaf's value, and which leaves are decisive (flipping that
 * leaf alone flips the whole). Every leaf is evaluated, without short cuts. Decisiveness in one pass
 * down the tree: the root is sensitive; a child of a sensitive `all` is sensitive when every other
 * child holds, of a sensitive `any` when no other child does, of a `not` when the `not` is.
 */
export function evaluate(s: AuditSite, state: GameState): { value: boolean; leaves: Uint8Array; decisive: Uint8Array } {
  const { tree } = s;
  const { node: nv, leaf: lv, decisive } = s.scratch;
  // Children follow their parent in the flat tree, so going backwards evaluates every child first.
  for (let i = tree.length - 1; i >= 0; i--) {
    const n = tree[i]!;
    let v: boolean;
    if (n.op === 'leaf') {
      v = holds(n.cond, state);
      lv[n.leaf] = v ? 1 : 0;
    }
    else if (n.op === 'not') v = !nv[n.kids[0]!];
    else if (n.op === 'all') v = n.kids.every((k) => nv[k]);
    else v = n.kids.some((k) => nv[k]);
    nv[i] = v ? 1 : 0;
  }
  decisive.fill(0);
  const down = (i: number, sensitive: boolean): void => {
    const n = tree[i]!;
    if (n.op === 'leaf') {
      decisive[n.leaf] = sensitive ? 1 : 0;
      return;
    }
    if (n.op === 'not') return down(n.kids[0]!, sensitive);
    // How many children go against what would let one child decide: false ones under `all`, true ones under `any`.
    const against = n.kids.filter((k) => (n.op === 'all' ? !nv[k] : !!nv[k])).length;
    for (const k of n.kids) down(k, sensitive && against - (n.op === 'all' ? (nv[k] ? 0 : 1) : nv[k] ? 1 : 0) === 0);
  };
  down(0, true);
  return { value: !!nv[0], leaves: lv, decisive };
}

function note(s: AuditSite, counts: AuditCounts, state: GameState): void {
  const { value, leaves, decisive } = evaluate(s, state);
  counts[value ? 't' : 'f'][s.id]!++;
  for (let i = 0; i < leaves.length; i++) {
    const j = s.at + i;
    counts[leaves[i] ? 'lt' : 'lf'][j]!++;
    if (decisive[i]) counts[leaves[i] ? 'ldt' : 'ldf'][j]!++;
  }
}
