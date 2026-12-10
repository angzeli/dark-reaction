/**
 * `spoilers/REPORT.md` (docs/PLAYTEST_PLAN.md §5): the run's findings, each with a reproducing
 * sequence of actions from a new game where it is about something reachable. A pure function of the
 * run, with no timings and nothing that depends on the machine or the thread count, so the same commit
 * and options give the same file.
 */
import type { Content, Effect } from '../../../src/engine/types.ts';
import { TABLES, t } from '../../../src/i18n/i18n.ts';
import { label, type Action, type Model } from './actions.ts';
import type { Analysis } from './analysis.ts';
import type { ChaseResult } from './chase.ts';
import type { ChoiceEffect, ConstantRead, EndingStats, FlagTable, HintRead, HintResult, SoftlockCheck } from './findings.ts';
import { clockLemmaHolds, readPlace, writePlace, type Place } from './findings.ts';
import type { IdleCycle } from './idle.ts';
import type { Universe } from './items.ts';
import type { LemmaResult } from './lemmas.ts';
import type { KeyParity } from './parity.ts';
import { family, parsePara } from './parity.ts';
import type { Relaxation } from './relax.ts';
import type { SearchResult } from './search.ts';

export interface ReportInputs {
  content: Content;
  /** The model the run played, to place the §5 reproductions (pure: it only replays). */
  model: Model;
  contentHash: string;
  analysis: Analysis;
  universe: Universe;
  search: SearchResult;
  chase: ChaseResult;
  idle: IdleCycle;
  lemmas: Record<string, LemmaResult>;
  options: Record<string, number | boolean>;
  verified: { paths: number; failures: string[] };
  relaxation: Relaxation;
  boundFailures: string[];
  endings: EndingStats;
  minutes: Map<string, number>;
  softlocks: SoftlockCheck;
  flags: FlagTable[];
  constant: { constant: ConstantRead[]; neverEvaluated: Array<{ site: string; owner: string; cond: string }>; evaluated: number; sites: number };
  choices: ChoiceEffect[];
  parity: KeyParity;
  /** Keys any distinct paragraph shown used, and the keys every choice label offered used. */
  shownKeys: Set<string>;
  /** `reads`: conditions the line reads with a value the search alone never saw (constant reads it settles). */
  hints: ReadonlyArray<{ for: readonly string[]; reads?: readonly HintRead[]; path: readonly string[]; why?: string }>;
  /** The file the hints were read from, or why there are none. */
  hintsFrom: string;
  /** Each hint's check (`findings.ts` checkHints): replays, shows its items, reads its conditions as it says. */
  hintResults: readonly HintResult[];
  /** Whether the audit saw a new game's first 02:47 (`findings.ts` auditStart). */
  startAudited: boolean;
  /** Every way the run found the tool wrong (`findings.ts` toolFailures): the exit code and §8. */
  failures: ReadonlyArray<{ what: string; path?: Action[] }>;
}

const INF = Number.POSITIVE_INFINITY;
const n = (x: number) => x.toLocaleString('en-GB');
const plural = (k: number, one: string, many = `${one}s`) => `${n(k)} ${k === 1 ? one : many}`;
const cell = (s: string) => s.replace(/\|/gu, '\\|').replace(/\n/gu, ' ');
const tick = (s: string) => `\`${s.replace(/`/gu, "'")}\``;

/** A line of actions, as a fenced block wrapped at about 100 characters. */
function actions(labels: readonly string[]): string {
  if (labels.length === 0) return '```text\n(a new game, before any action)\n```';
  const lines: string[] = [];
  let line = '';
  for (const l of labels) {
    if (line && line.length + l.length + 1 > 100) {
      lines.push(line);
      line = '';
    }
    line = line ? `${line} ${l}` : l;
  }
  lines.push(line);
  return `\`\`\`text\n${lines.join('\n')}\n\`\`\``;
}

/** A collapsed reproduction: the actions from a new game, and what happens at the end. */
function reproduce(path: readonly Action[] | readonly string[], then?: string, extra?: string): string {
  const labels = path.map((a) => (typeof a === 'string' ? a : label(a)));
  const tail = [extra ? `then, outside the engine: ${tick(extra)}` : '', then ?? ''].filter(Boolean).join('; ');
  return `<details><summary>Reproduce: ${plural(labels.length, 'action')} from a new game${tail ? `; ${tail}` : ''}</summary>\n\n${actions(labels)}\n\n</details>`;
}

/** A reproduction of a place (findings.ts readPlace and writePlace). */
const place = (p: Place): string => reproduce(p.labels, p.what, p.extra);

/** A table. Each cell is one cell: a line break becomes a space and a bare `|` is escaped (GFM reads `\|` as `|`, in code spans too). */
function table(head: readonly string[], rows: ReadonlyArray<readonly string[]>): string {
  const row = (r: readonly string[]) => `| ${r.map((c) => c.replace(/\n/gu, ' ').replace(/(?<!\\)\|/gu, '\\|')).join(' | ')} |`;
  return [row(head), `|${head.map(() => '---').join('|')}|`, ...rows.map(row)].join('\n');
}

const viaKind = (via: string | undefined, sr: SearchResult): string => {
  if (!via) return 'search';
  if (via === 'start' || via === 'goal') return via === 'goal' ? 'goal search' : 'a new game';
  if (via.startsWith('route:')) return 'scripted route';
  if (via.startsWith('hint:')) return 'hint';
  const night = sr.nodes[Number(via.slice(6))];
  const src = night?.source ?? '';
  return src.startsWith('hint:') ? 'wave, from a hint’s night' : src.startsWith('route:') ? 'wave, from a route’s night' : src.startsWith('goal:') ? 'wave, from a goal search’s night' : 'wave';
};

export function writeReport(r: ReportInputs): string {
  const { content, search: sr, universe: u } = r;
  const out: string[] = [];
  /** Blocks: each a paragraph, a table, a list item or a heading, with a blank line after it. */
  const say = (...blocks: string[]) => {
    for (const b of blocks) out.push(b, '');
  };
  const witnessed = u.items.filter((i) => sr.witnesses.has(i));
  const unknown = u.items.filter((i) => !sr.witnesses.has(i) && r.relaxation.cost(i).a < INF);
  const proven = u.items.filter((i) => !sr.witnesses.has(i) && r.relaxation.cost(i).a === INF);
  const toolWrong = sr.findings.filter((f) => ['key-self-check', 'hash-mismatch', 'engine-error'].includes(f.kind));
  const gameFindings = sr.findings.filter((f) => !toolWrong.includes(f));
  const stuck = gameFindings.filter((f) => f.kind === 'stuck-wait');
  const unbounded = gameFindings.filter((f) => f.kind === 'unbounded-counter');
  const failed = (kind: string) => sr.findings.filter((f) => f.kind === kind).length;
  const noEffect = r.choices.filter((c) => c.group === 'no later effect');
  const textOnly = r.choices.filter((c) => c.group === 'changes only later text');
  const looks = r.choices.filter((c) => c.group === 'pure look');
  const readNeverSet = r.flags.flatMap((f) => f.readNeverSet);
  const clearedNeverSet = r.flags.flatMap((f) => f.clearedNeverSet);
  const p = r.parity;
  const renderFails = [...sr.renderFails].sort((a, b) => (a[0] < b[0] ? -1 : 1));
  const hintProblems = r.hintResults.filter((h) => h.broken || h.missing.length || h.unread.length);
  /** What to say when the run read no hints: `hintsFrom` says why. */
  const noHints = r.hintsFrom.startsWith('none') ? r.hintsFrom : `none (${r.hintsFrom} lists none)`;

  say(
    '# Playtest report: Dark Reaction《暗反應》',
    '> **Spoilers.** This report names every ending, scene, passage and secret. It is written by `node scripts/playtester/run.ts` (docs/PLAYTEST_PLAN.md §5, gate G2) and is regenerated, not edited: the same commit and options give the same file, with any number of threads.',
    table(
      ['', ''],
      [
        ['Content', `${tick(r.contentHash)} (SHA-256 of the content, first 16 digits)`],
        ['Options', Object.entries(r.options).map(([k, v]) => `${k} ${v}`).join(', ')],
        ['Hints', `${r.hints.length}, from ${r.hintsFrom}`],
      ],
    ),
  );

  // ── Summary ──
  say('## Summary');
  const endingsFound = content.endings.filter((e) => sr.endings.has(e.id)).length;
  say(
    table(
      ['Question', 'Answer'],
      [
        ['Every item reachable?', `${n(witnessed.length)} of ${n(u.items.length)} items witnessed on the real engine (W); ${n(proven.length)} proven unreachable (P); ${n(unknown.length)} unknown (U). ${n(u.outside.length)} more are outside any game (the title screen).`],
        ['Endings', `${endingsFound} of ${content.endings.length} reached, each with its shortest witness found and a lower bound (§1).`],
        ['Unreachable scenes, passages, endings', proven.length ? `${n(proven.length)} proven${unknown.length ? `; ${n(unknown.length)} unknown` : ''} (§2)` : unknown.length ? `none proven; **${n(unknown.length)} unknown** (§2)` : 'none: every one is witnessed (§2)'],
        ['Dead ends', `${r.lemmas['deadEnd']?.holds ? 'none can exist (the lemma holds)' : '**the lemma fails**'}; ${n(gameFindings.filter((f) => f.kind === 'dead-end').length)} met among ${n(r.endings.graph.states)} states (§3)`],
        ['Softlocks', `${r.softlocks.unresolved.length ? `**${n(r.softlocks.unresolved.length)} of ${n(r.softlocks.checked)} 02:47 states not shown to reach an ending**` : `none among the ${n(r.softlocks.checked)} 02:47 states met: each reaches an ending`}; ${stuck.length ? `**${n(stuck.length)} stuck waits**` : 'no stuck wait'} (§4)`],
        ['Unbounded counters', `${unbounded.length ? `**${n(unbounded.length)} states past a ceiling**` : 'no state past a ceiling'} (§8)`],
        ['Flags set but never read', `${r.flags.filter((f) => ['flag', 'lflag', 'item', 'fragment'].includes(f.kind)).reduce((k, f) => k + f.setNeverRead.length, 0)} (flags, loop flags, items, fragments), and ${r.flags.reduce((k, f) => k + f.readAsCount.length, 0)} read only as part of a count (§5)`],
        ['Flags read but never set', readNeverSet.length ? `**${readNeverSet.length}** (§5)` : 'none (§5)'],
        ['Constant reads', `${n(r.constant.constant.length)} of ${n(r.constant.evaluated)} conditions evaluated (§5)`],
        ['Choices with no later effect', `${noEffect.length} of ${r.choices.length}, plus ${textOnly.length} that change only later text and ${looks.length} pure looks (§6)`],
        ['Language parity', `${p.missing.length} missing, ${p.empty.length} empty, ${p.placeholders.length} placeholder mismatches, ${p.identical.length} identical, ${p.nearIdentical.length} identical but for punctuation; ${n(sr.paragraphs.size)} paragraphs shown, ${renderFails.length} rendering wrongly (§7)`],
        ['Hints', r.hints.length === 0 ? noHints : `${hintProblems.length === 0 ? `all ${n(r.hints.length)} replay and do what they are for` : `**${hintProblems.length} broken**`} (§2)`],
        ['The tool checking itself', `${r.failures.length ? `**found itself wrong ${plural(r.failures.length, 'time')}** (§8 lists them)` : 'found itself wrong nowhere'}; ${r.verified.failures.length === 0 ? 'every one' : `**${r.verified.failures.length} failed**`} of ${n(r.verified.paths)} witnesses replayed on the plain engine; ${r.boundFailures.length === 0 ? 'no witness under its lower bound' : `**${r.boundFailures.length} under their bound**`}; ${n(sr.selfChecks)} key self-checks, ${failed('key-self-check') ? `**${failed('key-self-check')} failed**` : 'none failed'}; ${failed('hash-mismatch') ? `**${failed('hash-mismatch')} hash disagreements**` : 'no hash disagreement'}; ${failed('engine-error') ? `**${failed('engine-error')} engine errors**` : 'no engine error'} (§8)`],
      ],
    ),
  );

  // ── 1. Endings ──
  const g = r.endings.graph;
  say(
    '## 1. Endings',
    'For each ending: the shortest witness found (fewest actions, ties by fewest nights, D4), its in-game minutes from 02:47 of night 1, and lower bounds from the structural relaxation (§4.6.4): no play can reach it in fewer actions or nights. A bound equal to the witness proves the witness shortest in that measure. *Nights* counts the 03:33s a play passes (each sends it back to 02:47), so a play that ends before its first 03:33 takes 0 nights.',
    `States leading to it are counted two ways, within the explored graph (D3): **one action away** (some action from the state ends the game this way), and **can still reach** (some path in the explored graph leads there). The explored graph is the ${n(g.states)} distinct states the waves expanded in ${n(g.nightsExplored)} nights or that the endings' witnesses pass through, the waves' ${n(g.edges)} moves, and the night graph of ${n(g.nightNodes)} 02:47 states and ${n(g.nightEdges)} night edges, which also carries the nights of the routes, hints and goal searches. States are merged by key, so a state met twice counts once, and a path can go on from a state one night only met into another night that expanded it, or along a witness. The last column counts the night graph's 02:47 states the same way. The game has far more states than these; the counts say how many the run saw, not how many there are.`,
  );
  const rows: string[][] = [];
  for (const e of content.endings) {
    const w = sr.endings.get(e.id);
    const b = r.relaxation.cost(`ending:${e.id}`);
    const st = r.endings.endings.find((x) => x.ending === e.id)!;
    const proof = w ? [w.path.length === b.a ? 'actions' : '', w.nights === b.n ? 'nights' : ''].filter(Boolean).join(', ') : '';
    rows.push([
      `${tick(e.id)}: ${cell(t(e.title, undefined, 'en'))}`,
      w ? `${plural(w.path.length, 'action')}, ${plural(w.nights, 'night')}, ${plural(r.minutes.get(e.id) ?? 0, 'minute')}` : '**not reached**',
      `${plural(b.a, 'action')}, ${plural(b.n, 'night')}`,
      proof ? `shortest in ${proof}` : '',
      n(st.oneAway),
      n(st.canReach),
      n(st.nights),
    ]);
  }
  say(table(['Ending', 'Shortest witness', 'Lower bound', 'Proven', 'States one action away', 'States that can still reach it', '02:47 states that can reach it'], rows));
  for (const e of content.endings) {
    const w = sr.endings.get(e.id);
    if (w) say(`**${e.id}** (found by ${viaKind(w.via, sr)})`, reproduce(w.path, `the game ends: ${e.id}`));
  }

  // ── 2. Unreachable ──
  say(
    '## 2. Unreachable',
    `Each item is witnessed (W: a play from a new game shows it, replayed on the plain engine), proven unreachable (P), or unknown (U). The items are every scene, choice, passage (each text key content can show), event, notebook entry and aside, lights-out rule, phantom page, puzzle outcome, act, anomaly, achievement and ending: ${n(u.items.length)} in all (scripts/playtester/lib/items.ts).`,
  );
  say(
    `**Proven unreachable (P)** (the structural relaxation, ${r.relaxation.size.rules} rules over ${r.relaxation.size.facts} facts: an over-approximation of the whole game in which nothing is lost, every negation holds and time is free; anything it can't reach, no play reaches): ${proven.length ? '' : 'none.'}`,
  );
  if (proven.length) say(table(['Item', 'Why: what it needs that nothing reachable writes'], proven.map((i) => [tick(i), r.relaxation.blockers(i).map(tick).join(', ')])));
  say(`**Unknown (U)**: ${unknown.length ? 'neither witnessed nor proven unreachable, with how near the last goal search came (lower is nearer).' : 'none.'}`);
  if (unknown.length) say(table(['Item', 'Nearest', 'Lower bound'], unknown.map((i) => {
    const x = r.chase.unfound.find((y) => y.item === i);
    const b = r.relaxation.cost(i);
    return [tick(i), x && Number.isFinite(x.nearest) ? String(Math.round(x.nearest * 100) / 100) : '–', `${plural(b.a, 'action')}, ${plural(b.n, 'night')}`];
  })));
  say('**Outside any game** (no game exists on the title screen, so no play can show them; the UI tests cover them):', table(['Item', 'Why'], u.outside.map((o) => [tick(o.item), cell(o.why)])));
  const viaCount = new Map<string, number>();
  for (const i of witnessed) viaCount.set(viaKind(sr.witnesses.get(i)!.via, sr), (viaCount.get(viaKind(sr.witnesses.get(i)!.via, sr)) ?? 0) + 1);
  say(
    '**How each witness was found** (the shortest one kept):',
    table(['Found by', 'Items'], [...viaCount].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([k, v]) => [k, n(v)])),
  );
  if (r.hints.length === 0) say(`**Hints**: ${noHints}.`);
  else say(
    `**Hints** (${r.hintsFrom}): lines built by hand, for items the search alone never reached or for a value of a condition it never saw (G2), seeded like the scripted routes, played with the audit on, and checked every run. Each must still replay and do what it is for: show its items, and read each condition in its \`reads\` (a site, an owner, the condition, and a value) with that value along the line itself, which is what makes that condition read both ways in this run. A hint that breaks after a content change is reported here, never silently dropped.`,
    table(
      ['Hint', 'For', 'Replays', 'Does'],
      r.hints.map((h, i) => {
        const c = r.hintResults.find((x) => x.index === i);
        const missing = [...(c?.missing ?? []).map(tick), ...(c?.unread ?? []).map((o) => `${tick(o)} (not read with that value)`)];
        const reads = (h.reads ?? []).map((x) => `${tick(x.owner)} (${x.site}) ${tick(JSON.stringify(x.cond))} read ${x.value}`);
        return [String(i), [...h.for.map(tick), ...reads].join(', '), c?.broken ? `**no**: ${tick(c.broken.label)} not on offer at action ${c.broken.at + 1}` : 'yes', missing.length ? `**not** ${missing.join(', ')}` : 'all'];
      }),
    ),
  );
  const byKind = new Map<string, { total: number; witnessed: number }>();
  for (const i of u.items) {
    const k = i.slice(0, i.indexOf(':'));
    const x = byKind.get(k) ?? { total: 0, witnessed: 0 };
    x.total++;
    if (sr.witnesses.has(i)) x.witnessed++;
    byKind.set(k, x);
  }
  say('**By kind:**', table(['Kind', 'Items', 'Witnessed'], [...byKind].sort((a, b) => (a[0] < b[0] ? -1 : 1)).map(([k, x]) => [k, n(x.total), n(x.witnessed)])));

  // ── 3. Dead ends ──
  const dead = gameFindings.filter((f) => f.kind === 'dead-end');
  say(
    '## 3. Dead ends',
    'A dead end is a state, not ended, with nothing to do. **The dead-end lemma** (§4.6.2): `choices()` adds travel and wait at every hub, Back in every scene without `noBack`, and Back in both menus; a puzzle can always be left. So only a `noBack` scene with every choice hidden could be one, and each `noBack` scene has a choice with no condition, no once-limit and no cost that leads to its hub.',
    r.lemmas['deadEnd']?.holds
      ? `The lemma **holds** (re-proved from the content this run, over ${plural(r.lemmas['deadEnd']!.checked.length, 'scene')}), so no dead end can exist anywhere in the game. ${dead.length ? `**${dead.length} met anyway**, which would mean the lemma is wrong (§8):` : `None was met in the ${n(g.states)} distinct states in the explored graph.`}`
      : `The lemma **fails**: ${r.lemmas['deadEnd']?.failures.map(cell).join('; ')}. So dead ends are possible: ${dead.length ? `**${plural(dead.length, 'dead end')} met** in the ${n(g.states)} distinct states in the explored graph, findings about the game:` : `none was met in the ${n(g.states)} distinct states in the explored graph, which proves nothing beyond them.`}`,
  );
  for (const d of dead) say(`- ${cell(d.detail)}`, reproduce(d.path));

  // ── 4. Softlocks ──
  const sl = r.softlocks;
  const byVia = new Map<string, number>();
  for (const b of sl.byPlay) byVia.set(b.via.replace(/ from action \d+/u, ' (a tail of it)'), (byVia.get(b.via.replace(/ from action \d+/u, ' (a tail of it)')) ?? 0) + 1);
  say(
    '## 4. Softlocks',
    'A softlock is a state, not ended, from which no ending can be reached. **The 03:33 lemma** (§4.6.3) says every state reaches a next 02:47 or an ending (every scene has a zero-minute way to its hub, every hub can wait, and a wait always moves the clock), so a state within a night is a softlock only if every 02:47 it can reach is one: the 02:47 states decide.',
    `The lemma ${clockLemmaHolds(r.lemmas) ? '**holds** (re-proved from the content this run)' : `**fails**: ${[...(r.lemmas['clock']?.failures ?? []), ...(r.lemmas['hubsWait']?.failures ?? [])].map(cell).join('; ')}`}. Every 02:47 state the run met was checked for a way to an ending: in the night graph first, then by playing on from it (each ending's shortest witness, from each of its 02:47s, strictly, then skipping what isn't on offer), then by a goal search for each ending.`,
    table(
      ['02:47 states met', 'Reach an ending in the night graph', 'Shown by playing on', 'Not shown'],
      [[n(sl.checked), n(sl.byGraph), n(sl.byPlay.length), sl.unresolved.length ? `**${n(sl.unresolved.length)}**` : '0']],
    ),
  );
  if (byVia.size) say('Playing on, by what showed the way:', table(['Play', '02:47 states'], [...byVia].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([k, v]) => [cell(k), n(v)])));
  for (const x of sl.unresolved) say(`- 02:47 state #${x.node} (not shown to reach an ending within the budgets; not called a softlock, §4.6.6):`, reproduce(x.path));
  say(`**Stuck waits** (a wait that leaves the clock where it was, which the lemma says can't happen; the search reports each and goes on): ${stuck.length ? `**${n(stuck.length)}**${clockLemmaHolds(r.lemmas) ? ', so the lemma is wrong (§8)' : ', findings about the game, since the lemma fails'}:` : 'none met.'}`);
  for (const f of stuck) say(`- ${cell(f.detail)}`, reproduce(f.path));
  say(
    sl.unresolved.length
      ? 'The states above need a bigger budget or a look by hand.'
      : clockLemmaHolds(r.lemmas)
        ? `So **no softlock** among the ${n(sl.checked)} 02:47 states met, nor (by the lemma) in any state within a night whose next 02:47s are among them. The run proves no progress policy for 02:47 states it never met (§4.6.6), so the result is stated for the states checked.`
        : `So **no softlock** among the ${n(sl.checked)} 02:47 states met. With the lemma failing, that says nothing about the states within a night, which may never reach a next 02:47.`,
  );

  // ── 5. Flags ──
  say(
    '## 5. Flags',
    'From the static analysis of every condition and effect (§4.6.1). *Set but never read*: something writes it and no condition reads it. *Read but never set*: a condition reads it and nothing writes it, so it can never hold. For notebook entries, anomalies, solved puzzles and used choices, being set but never read is by design (the notebook, the gallery or the choice itself shows them), so only their counts are given.',
    table(
      ['Kind', 'Set', 'Read by name', 'Set, never read', 'Read only as a count', 'Read, never set', 'Cleared, never set'],
      r.flags.map((f) => [f.kind, n(f.set), n(f.read), n(f.setNeverRead.length), n(f.readAsCount.length), f.readNeverSet.length ? `**${f.readNeverSet.length}**` : '0', f.clearedNeverSet.length ? `**${f.clearedNeverSet.length}**` : '0']),
    ),
  );
  const places = reportPlaces(r.model, r.constant.constant, r.flags, sr.witnesses);
  const listed = r.flags.filter((f) => LISTED_KINDS.includes(f.kind)).flatMap((f) => f.setNeverRead);
  if (listed.length) {
    say('**Set but never read** (flags, loop flags, items, fragments):', table(['Atom', 'Set by'], listed.map((x) => [tick(x.atom), x.by.map(tick).join(', ')])));
    say('<details><summary>Where each is set (the first setter with a witness)</summary>');
    for (const w of places.writes) out.push(`- ${tick(w.atom)}`, '', w.place ? place(w.place) : '(no setter witnessed)', '');
    say('</details>');
  }
  const counted = r.flags.flatMap((f) => f.readAsCount);
  if (counted.length) say(`**Read only as a count** (no condition names them, but ${counted[0]!.counted.map(tick).join(', ')} counts how many are held, so each one matters):`, table(['Atom', 'Set by'], counted.map((x) => [tick(x.atom), x.by.map(tick).join(', ')])));
  if (readNeverSet.length) say('**Read but never set:**', table(['Atom', 'Read by'], readNeverSet.map((x) => [tick(x.atom), x.owners.map(tick).join(', ')])));
  if (clearedNeverSet.length) say('**Cleared but never set:**', table(['Atom', 'Cleared by'], clearedNeverSet.map((x) => [tick(x.atom), x.by.map(tick).join(', ')])));
  say(
    '### Constant reads',
    `From the search: a condition that was true, or false, every time a visited state evaluated it (the audit, scripts/playtester/lib/audit.ts, watches every condition the engine evaluates in the waves' nights, along every witness and along every hint, §2). ${n(r.constant.evaluated)} of the ${n(r.constant.sites)} conditions were evaluated; ${n(r.constant.constant.length)} were constant. A constant read is not proof of a bug: it is what the explored states showed, and the reproduction shows one place it is read.`,
  );
  if (r.constant.constant.length) {
    say(
      table(
        ['Where', 'Owner', 'Condition', 'Was', 'Evaluations'],
        r.constant.constant.map((c) => [c.site, tick(c.owner), tick(c.cond), c.value, n(c.evaluations)]),
      ),
    );
    say('<details><summary>Where each is read</summary>', '');
    r.constant.constant.forEach((c, i) => {
      const p = places.reads[i]!.place;
      out.push(`- ${tick(c.owner)} (${c.site}):`, '', p ? place(p) : '(no play reaches it in this run)', '');
    });
    say('</details>');
  }
  if (r.constant.neverEvaluated.length) say(`**Never evaluated** in a visited state (${r.constant.neverEvaluated.length}):`, table(['Where', 'Owner', 'Condition'], r.constant.neverEvaluated.map((c) => [c.site, tick(c.owner), tick(c.cond)])));

  // ── 6. Choices with no later effect ──
  const repro = (c: ChoiceEffect) => {
    const w = sr.witnesses.get(`choice:${c.choice}`);
    return w ? reproduce([...w.path.map(label), `c:${c.choice}`]) : '(not witnessed)';
  };
  say(
    '## 6. Choices with no later effect',
    'A choice changes a later outcome if something it writes is ever **decisive** afterwards: flipping that atom alone would flip a condition in a visited state where it was read (the audit counts this, leaf by leaf). A move, a puzzle, an ending and a chase or a rest (the obsession the engine reads at 02:47) change play by themselves. A choice\'s own used-mark counts only where another condition reads it (its own `if`, hiding it once taken, is the once-limit, not a later effect). A condition weighs by what its owner does: a choice\'s, a scene\'s entry or an act\'s condition changes play; a passage\'s changes only text; an achievement\'s or an aside\'s changes neither (a new achievement is announced once at the foot of the screen and kept in the gallery; an aside shows in the notebook); a phantom\'s weighs what knowing its entry weighs, and at least text if the entry is a page in your handwriting, which shows as it\'s learnt; an event\'s weighs what the event does: its own text at least, play for a move, a puzzle, an ending, a chase or a rest, and otherwise also what it writes; a lights-out rule\'s weighs the same (play for an ending or a puzzle), taking the most of it and every later rule, since the first that holds wins. **Time is put aside by definition**: a choice that only spends minutes is listed here even where those minutes matter, and its minutes are given beside it. Notebook entries and anomalies show in the notebook and the gallery; that alone is not a later effect. Each reason names the condition\'s owner that made it decisive. A write that was decisive only where that decides nothing later (an achievement, a page no condition reads) is named with where it was.',
    table(['Group', 'Choices'], [
      ['No later effect', n(noEffect.length)],
      ['Changes only later text', n(textOnly.length)],
      ['Changes play', n(r.choices.filter((c) => c.group === 'changes play').length)],
      ['Pure looks (no effects, no move, by design)', n(looks.length)],
    ]),
  );
  say('### No later effect', table(['Choice', 'Scene', 'Writes, deciding nothing later', 'Minutes'], noEffect.map((c) => [tick(c.choice), tick(c.scene), c.inert.map(cell).join('; ') || '–', String(c.minutes)])));
  say('<details><summary>Reproductions (the choice, where it is first offered)</summary>', '');
  for (const c of noEffect) out.push(`- ${tick(c.choice)}`, '', repro(c), '');
  say('</details>');
  if (textOnly.length) {
    say('### Changes only later text', table(['Choice', 'Scene', 'Decisive for'], textOnly.map((c) => [tick(c.choice), tick(c.scene), c.reasons.map(cell).join('; ')])));
    say('<details><summary>Reproductions</summary>', '');
    for (const c of textOnly) out.push(`- ${tick(c.choice)}`, '', repro(c), '');
    say('</details>');
  }
  say('### Pure looks', `${looks.length} choices with no effects and no move, whose use no condition reads: ${looks.map((c) => tick(c.choice)).join(', ')}.`);

  // ── 7. Language parity ──
  say(
    '## 7. Language parity',
    `Both tables, key by key (${n(p.keys.en)} English keys, ${n(p.keys.zh)} 繁中), and every paragraph the search put on screen, rendered through \`t()\` in both languages with the parameters it was shown with. Identical strings are reported here first (D9); the ones you approve go in an allowlist later.`,
    table(['Check', 'Keys'], [
      ['Missing in one language', String(p.missing.length)],
      ['Empty', String(p.empty.length)],
      ['Placeholders or plurals differ', String(p.placeholders.length)],
      ['Identical in both', String(p.identical.length)],
      ['Identical but for punctuation and spacing', String(p.nearIdentical.length)],
      ['繁中 with no Chinese (not identical)', String(p.zhNoHan.length)],
      ['English with Chinese', String(p.enHan.length)],
    ]),
  );
  for (const x of p.missing) say(`- ${tick(x.key)}: **missing in ${x.missingIn}**`);
  for (const x of p.empty) say(`- ${tick(x.key)}: **empty in ${x.locale}**`);
  for (const x of p.placeholders) say(`- ${tick(x.key)}: placeholders **${x.en.join(', ') || 'none'}** in English, **${x.zh.join(', ') || 'none'}** in 繁中`);
  const clip = (v: string) => tick(v.length > 80 ? `${v.slice(0, 77)}…` : v);
  const named = contentKeys(content, u.items);
  const outside = new Set(u.outside.map((o) => o.item));
  const why = (key: string) => (outside.has(named.get(key)!) ? 'outside any game' : 'not witnessed this run');
  const seenIn = (key: string) => (r.shownKeys.has(key) ? 'yes' : named.has(key) ? `no (${why(key)}, §2)` : 'no (view-only)');
  say('*Seen in play*: whether the run put the key on screen (below); a view-only key is drawn by the UI, never by content.');
  say('### Identical in both', table(['Key', 'Text', 'Seen in play'], p.identical.map((x) => [tick(x.key), clip(x.value), seenIn(x.key)])));
  say('### Identical but for punctuation and spacing', table(['Key', 'English', '繁中', 'Seen in play'], p.nearIdentical.map((x) => [tick(x.key), clip(x.en), clip(x.zh), seenIn(x.key)])));
  say('### 繁中 with no Chinese', table(['Key', '繁中', 'Seen in play'], p.zhNoHan.map((x) => [tick(x.key), clip(x.value), seenIn(x.key)])));
  say('### English with Chinese', table(['Key', 'English', 'Seen in play'], p.enHan.map((x) => [tick(x.key), clip(x.value), seenIn(x.key)])));
  say(
    '### Every paragraph shown',
    `${n(sr.paragraphs.size)} distinct paragraphs (a key with the parameters it was shown with) were put on screen in the explored nights and along the witnesses, and each was rendered in both languages: ${renderFails.length ? `**${renderFails.length} render wrongly**:` : 'none has a `[[key]]`, a placeholder left unfilled, or nothing at all.'}`,
  );
  for (const [para, f] of renderFails) say(`- ${tick(para)}: ${cell(f.problem)}`, reproduce(f.path));
  const notShown = Object.keys(TABLES.en).filter((k) => !r.shownKeys.has(k)).sort();
  const unseen = notShown.filter((k) => named.has(k));
  const viewOnly = notShown.filter((k) => !named.has(k));
  const fam = new Map<string, number>();
  for (const k of viewOnly) fam.set(family(k), (fam.get(family(k)) ?? 0) + 1);
  say(
    '### Keys the engine never put on screen',
    `${n(notShown.length)} of the ${n(p.keys.en)} keys were in no paragraph shown, no label of a choice witnessed, no room's name, no name of an item something witnessed gives, and no title or text of a notebook entry, aside, act, ending or achievement witnessed.`,
    unseen.length
      ? `**${n(unseen.length)} of them content names** (a passage, a label, a title), so they belong to items no play from a new game showed (§2):`
      : 'None of them is a key content names: every passage, label and title content has was on screen.',
    ...(unseen.length ? [table(['Key', 'Item', 'Why'], unseen.map((k) => [tick(k), tick(named.get(k)!), why(k)]))] : []),
    `The other ${n(viewOnly.length)} belong to the UI and the puzzles' views (menus, settings, the title screen, the notebook's and gallery's own words, puzzle screens, the console), which a headless engine never draws. They are **view-only**: checked for parity key by key above, and never called unreachable. By family:`,
    table(['Family', 'Keys'], [...fam].sort((a, b) => b[1] - a[1] || (a[0] < b[0] ? -1 : 1)).map(([k, v]) => [familyGlob(k, viewOnly), n(v)])),
  );

  // ── 8. The tool ──
  say(
    '## 8. How far to trust this',
    table(['Check', 'Result'], [
      ['Witnesses replayed on the plain engine (independent per-kind checks)', r.verified.failures.length ? `**${r.verified.failures.length} of ${n(r.verified.paths)} failed**` : `all ${n(r.verified.paths)} pass`],
      ['The audit saw a new game\'s first 02:47', r.startAudited ? 'yes (rebuilt and checked against `newGameState`)' : '**no**: the rebuilt start differs from `newGameState`, so the constant reads may miss loop 1\'s start'],
      ['Witnesses against the relaxation\'s lower bounds', r.boundFailures.length ? `**${r.boundFailures.length} under their bound**` : 'none under its bound'],
      ['Key self-checks (two states on one key play alike)', `${n(sr.selfChecks)}, ${sr.findings.filter((f) => f.kind === 'key-self-check').length} failed`],
      ['Hash cross-checks', `${sr.findings.filter((f) => f.kind === 'hash-mismatch').length} disagreements`],
      ['Engine errors', String(sr.findings.filter((f) => f.kind === 'engine-error').length)],
      ['Lemmas', Object.entries(r.lemmas).map(([k, l]) => `${k} ${l.holds ? 'holds' : '**fails**'}`).join(', ')],
      ['Puzzle reduction (§4.7)', r.analysis.puzzleFacts.openersOffHub.length + r.analysis.puzzleFacts.timedOutcomes.length + r.analysis.puzzleFacts.eventEffects.length === 0 ? 'holds: three results per opening cover everything a view can report' : '**off**: every result offered'],
      ['Unbounded counters', `${gameFindings.filter((f) => f.kind === 'unbounded-counter').length} states past a ceiling; waiting every night out ${r.idle.repeats ? `repeats a key (night ${r.idle.repeats.to} plays as night ${r.idle.repeats.from}), so the loop counter needs no bound` : r.idle.ending ? `ends the game (${r.idle.ending})` : 'never repeats within the limit'}`],
    ]),
  );
  // New game+ (§4.8): what the gallery can seed that a condition reads.
  const seeded = r.analysis.reads.filter((x) => x.atom.startsWith('anomaly:'));
  const seededIds = [...new Set(seeded.map((x) => x.atom))].sort();
  const allInPlay = seededIds.every((id) => sr.witnesses.has(id));
  say(
    `**New game+** (§4.8). A new game+ starts with the gallery's anomalies found. Conditions read ${seededIds.length} of them (${seededIds.map(tick).join(', ')}), in ${[...new Set(seeded.map((x) => x.owner))].sort().map(tick).join(', ')}; ${allInPlay ? 'each is also found in play from a new game' : '**not every one is found in play**'}. ${unknown.length === 0 && proven.length === 0 ? 'Every item is witnessed from a new game, so a new game+ start can show nothing a new game can\'t, and none was searched; seeding them only brings those owners sooner.' : 'Not every item is witnessed from a new game, so a new game+ start might show more; none was searched.'}`,
  );
  if (r.failures.length) say(`**The tool found itself wrong ${plural(r.failures.length, 'time')}** (the run exits 1):`);
  for (const f of r.failures) say(`- ${cell(f.what)}`, ...(f.path ? [reproduce(f.path)] : []));
  say(
    'Counters, with the ceiling past which a state is reported rather than expanded (§4.4), and the largest value met in the nights the waves explored:',
    table(['Counter', 'Ceiling', 'Largest in the waves', 'Why'], sr.counters.map((k) => [k.name, Number.isFinite(k.ceiling) ? String(k.ceiling) : '–', String(sr.counterMax[k.name] ?? '–'), cell(k.why)])),
  );
  if (unbounded.length) say(`**${plural(unbounded.length, 'state')} past a ceiling** (reported, not expanded):`);
  for (const f of unbounded) say(`- ${cell(f.detail)}`, reproduce(f.path));
  return `${out.join('\n').replace(/\n{3,}/gu, '\n\n').trim()}\n`;
}

/**
 * The keys a play puts on screen, as far as the engine says (§7): every paragraph's key and the keys
 * its parameters name (`@key`), and the words the UI takes from content for what was witnessed: each
 * choice's label, each room's name, each notebook entry's title and text and its asides, each act's
 * title, each ending's title and clue, each achievement's title and description.
 */
/** The kinds whose atoms set but never read §5 lists one by one (with where each is set). */
const LISTED_KINDS: readonly string[] = ['flag', 'lflag', 'item', 'fragment'];

/**
 * The reproductions §5 prints: where each constant read is evaluated, and where each listed atom set
 * but never read is set (its first setter with a witness). `checkPlaces` (findings.ts) checks exactly
 * these, every run.
 */
export function reportPlaces(m: Model, constant: readonly ConstantRead[], flags: readonly FlagTable[], witnesses: SearchResult['witnesses']): {
  reads: Array<{ id: number; what: string; place: Place | null }>;
  writes: Array<{ atom: string; by: string; place: Place | null }>;
} {
  return {
    reads: constant.map((c) => ({ id: c.id, what: `${c.owner} (${c.site}) ${c.cond}`, place: readPlace(m, c, witnesses) })),
    writes: flags
      .filter((f) => LISTED_KINDS.includes(f.kind))
      .flatMap((f) => f.setNeverRead)
      .map((x) => {
        const hit = x.by.map((by) => ({ by, place: writePlace(by, witnesses) })).find((y) => y.place);
        return { atom: x.atom, by: hit?.by ?? x.by.join(', '), place: hit?.place ?? null };
      }),
  };
}

export function keysOnScreen(content: Content, sr: SearchResult): Set<string> {
  const keys = new Set<string>();
  for (const id of sr.paragraphs) {
    const para = parsePara(id);
    keys.add(para.key);
    for (const v of Object.values(para.params ?? {})) if (typeof v === 'string' && v.startsWith('@')) keys.add(v.slice(1));
  }
  for (const k of contentKeys(content, [], (item) => sr.witnesses.has(item)).keys()) keys.add(k);
  return keys;
}

/**
 * A family of view-only keys, as the report prints it: the bare key when it is the family's only key,
 * `k.*` when every key is below it, and both when the bare key comes with others.
 */
export function familyGlob(fam: string, keys: readonly string[]): string {
  const of = keys.filter((k) => family(k) === fam);
  const bare = of.includes(fam);
  if (bare && of.length === 1) return tick(fam);
  return bare ? `${tick(fam)}, ${tick(`${fam}.*`)}` : tick(`${fam}.*`);
}

/**
 * The keys content names for the screen: every passage (`text:` items), and each choice's label,
 * room's name, notebook entry's title and text and asides, act's title, ending's title and clue,
 * achievement's title and description, and each item's name (the play screen lists what you carry);
 * each with the item that shows it: for a carried item, what gives it (`loopStart` for a new night's
 * gift). With `seen`, only those of items it says were witnessed (a room's name and a new night's gift
 * always: the run starts in one room, shows each it enters, and plays a new night's 02:47).
 */
export function contentKeys(content: Content, items: readonly string[], seen: (item: string) => boolean = () => true): Map<string, string> {
  const keys = new Map<string, string>();
  const add = (item: string, ...ks: string[]) => {
    if (item.startsWith('location:') || item === 'loopStart' || seen(item)) for (const k of ks) if (!keys.has(k)) keys.set(k, item);
  };
  const gives = (effects: readonly Effect[] | undefined, item: string) => {
    for (const e of effects ?? []) if ('give' in e) add(item, e.give);
  };
  for (const i of items) if (i.startsWith('text:')) add(i, i.slice(5));
  for (const sc of content.scenes) for (const c of sc.choices) add(`choice:${c.id}`, c.label);
  for (const l of content.locations) add(`location:${l.id}`, l.name);
  for (const e of content.notebook) {
    add(`nb:${e.id}`, e.title, e.body);
    for (const a of e.asides ?? []) add(`aside:${a.key}`, a.key);
  }
  // The act card shows `act.<n>.title` (src/ui/app.ts); act 1 has no ActDef, and its card opens every new game.
  for (const a of [1, ...content.acts.map((x) => x.act)]) add(`act:${a}`, content.acts.find((x) => x.act === a)?.title ?? `act.${a}.title`);
  for (const e of content.endings) add(`ending:${e.id}`, e.title, e.clue);
  for (const a of content.achievements) add(`achievement:${a.id}`, a.title, a.desc);
  gives(content.onLoopStart, 'loopStart');
  for (const sc of content.scenes) {
    gives(sc.onEnter, `scene:${sc.id}`);
    for (const c of sc.choices) gives(c.effects, `choice:${c.id}`);
  }
  for (const p of content.puzzles) {
    gives(p.onSolve, `puzzle:${p.id}:solved`);
    gives(p.onFail, `puzzle:${p.id}:failed`);
  }
  for (const e of content.events) gives(e.effects, `event:${e.id}`);
  for (const r of content.lightsOut) gives(r.effects, `lightsout:${r.id}`);
  return keys;
}
