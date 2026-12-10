/**
 * The playtester (docs/PLAYTEST_PLAN.md, gates G1 and G2): searches the game's state graph on the
 * real engine and content, headlessly, and writes `spoilers/graph.json` and `spoilers/REPORT.md`. Same
 * commit and options, same files, with any number of threads.
 *
 *   node scripts/playtester/run.ts [options]
 *
 *   --budget N        states expanded per minute of each night (default 200)
 *   --nights N        nights explored in all (default 96)
 *   --per-wave N      nights per wave (default 8)
 *   --goal-budget N   best-first expansions per item in each goal round (default 20000)
 *   --candidates N    near-miss paths edited per item (default 4)
 *   --rounds N        goal rounds at most (default 4)
 *   --self-check N    key self-checks per scene per night, 0 for none (default 2)
 *   --strict-key      key on every id, not only those conditions read (slower; §4.3)
 *   --no-seeds        start from a new game only, not also from the scripted routes' nights
 *   --hints FILE      hand-built lines to seed from, checked every run (default spoilers/hints.json, none if
 *                     that is absent; a FILE named here must exist)
 *   --no-hints        don't seed from hints
 *   --full-graph      also write every edge explored to spoilers/full-graph.ndjson (large; git-ignored)
 *   --threads N       worker threads (default: up to 4); never changes the output
 *   --out DIR         where to write (default spoilers)
 *
 * Timings go to DIR/run.log (git-ignored), never into graph.json or REPORT.md. Exit codes:
 *   0  the run finished; findings about the game (a hint that no longer does its job among them) are
 *      in the report
 *   1  the tool found itself wrong (REPORT.md §8: a key self-check, a hash disagreement, an engine
 *      error, a witness that doesn't replay, a witness under its lower bound, a lemma that fails, a
 *      dead end or a stuck wait met while the lemma that rules it out holds, an audit that couldn't
 *      rebuild a new game's start, a reproduction in §5 that doesn't show what it reproduces), or it
 *      crashed
 *   2  bad options, or a hints file that is missing (when named) or not valid
 */
import { createHash } from 'node:crypto';
import { appendFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join } from 'node:path';
import { parseArgs } from 'node:util';
import { CONTENT } from '../../src/content/index.ts';
import { newGameState } from '../../src/engine/engine.ts';
import { makeModel, start } from './lib/actions.ts';
import { analyse } from './lib/analysis.ts';
import { chase } from './lib/chase.ts';
import { idleCycle } from './lib/idle.ts';
import { universe } from './lib/items.ts';
import { checkHubsWait, clockLemma, deadEndLemma } from './lib/lemmas.ts';
import { alongWitnesses, checkHints, checkPlaces, choiceEffects, constantReads, endingStats, flagTables, minutesOf, softlocks, toolFailures, type HintRead } from './lib/findings.ts';
import { buildGraph, contentHash, stable } from './lib/output.ts';
import { keyParity } from './lib/parity.ts';
import { checkBounds, relax } from './lib/relax.ts';
import { keysOnScreen, reportPlaces, writeReport } from './lib/report.ts';
import { pool } from './lib/pool.ts';
import { verifyWitnesses } from './lib/replay.ts';
import { linkPath, search } from './lib/search.ts';

/** A usage or input error: say why and exit 2, before anything is written. */
const usage = (why: string): never => {
  console.error(why);
  process.exit(2);
};
const args = (() => {
  try {
    return parseArgs({
      options: {
        budget: { type: 'string', default: '200' },
        nights: { type: 'string', default: '96' },
        'per-wave': { type: 'string', default: '8' },
        'goal-budget': { type: 'string', default: '20000' },
        candidates: { type: 'string', default: '4' },
        rounds: { type: 'string', default: '4' },
        'self-check': { type: 'string', default: '2' },
        'strict-key': { type: 'boolean', default: false },
        'no-seeds': { type: 'boolean', default: false },
        hints: { type: 'string' },
        'no-hints': { type: 'boolean', default: false },
        'full-graph': { type: 'boolean', default: false },
        threads: { type: 'string', default: String(Math.min(4, availableParallelism())) },
        out: { type: 'string', default: 'spoilers' },
        help: { type: 'boolean', default: false },
      },
    });
  } catch (e) {
    return usage((e as Error).message);
  }
})();
const v = args.values;
if (v.help) {
  console.log('node scripts/playtester/run.ts [--budget N] [--nights N] [--per-wave N] [--goal-budget N] [--candidates N] [--rounds N] [--self-check N] [--strict-key] [--no-seeds] [--hints FILE] [--no-hints] [--full-graph] [--threads N] [--out DIR]');
  process.exit(0);
}
const int = (name: string, x: string | undefined, min: number) => {
  // Plain digits only: Number('') is 0, and Number('1e2') is 100.
  const n = x !== undefined && /^\d+$/.test(x) ? Number(x) : NaN;
  if (!Number.isSafeInteger(n) || n < min) usage(`--${name} must be an integer ≥ ${min}`);
  return n;
};
const options = {
  budget: int('budget', v.budget, 1),
  nights: int('nights', v.nights, 1),
  perWave: int('per-wave', v['per-wave'], 1),
  goalBudget: int('goal-budget', v['goal-budget'], 0),
  candidates: int('candidates', v.candidates, 0),
  rounds: int('rounds', v.rounds, 0),
  selfCheck: int('self-check', v['self-check'], 0),
  strictKey: v['strict-key']!,
  seeds: !v['no-seeds'],
};
const threads = int('threads', v.threads, 0);
const hintsFile = v['no-hints'] ? null : (v.hints ?? 'spoilers/hints.json');
if (hintsFile !== null && v.hints !== undefined && !existsSync(hintsFile)) usage(`--hints: no such file: ${JSON.stringify(hintsFile)}`);
const hintsRead = !!hintsFile && existsSync(hintsFile);
type Hint = { for: string[]; reads?: HintRead[]; path: string[]; why?: string };
/** The hints file, checked for shape: a bad one is an input error, not a finding. */
const readHints = (file: string): Hint[] => {
  let doc: unknown;
  try {
    doc = JSON.parse(readFileSync(file, 'utf8'));
  } catch (e) {
    return usage(`${file}: ${(e as Error).message}`);
  }
  const list = (doc as { hints?: unknown })?.hints;
  if (!Array.isArray(list)) return usage(`${file}: no "hints" list`);
  const strings = (x: unknown) => Array.isArray(x) && x.every((y) => typeof y === 'string');
  list.forEach((h: Partial<Hint>, i) => {
    const bad = !h || !strings(h.for) || !strings(h.path) || (h.why !== undefined && typeof h.why !== 'string') ||
      (h.reads !== undefined && !(Array.isArray(h.reads) && h.reads.every((r) => r && typeof r.site === 'string' && typeof r.owner === 'string' && 'cond' in r && typeof r.value === 'boolean')));
    if (bad) usage(`${file}: hint ${i} must have for and path (lists of strings), and may have why (a string) and reads (each {site, owner, cond, value})`);
  });
  return list as Hint[];
};
const hints: Hint[] = hintsRead ? readHints(hintsFile) : [];
/** Where the hints came from, for the report's header. */
const hintsFrom = hintsRead ? hintsFile : hintsFile ? `none (${hintsFile} is absent)` : 'none (--no-hints)';
/** Recorded in graph.json, which they change: the file (or why none), how many, and the file's SHA-256 (first 16 digits). */
const hintsRecord = { from: hintsFrom, count: hints.length, sha256: hintsRead ? createHash('sha256').update(readFileSync(hintsFile)).digest('hex').slice(0, 16) : null };
const out = v.out!;
mkdirSync(out, { recursive: true });
const logFile = join(out, 'run.log');
writeFileSync(logFile, '');
const t0 = performance.now();
const log = (line: string) => {
  const s = `${((performance.now() - t0) / 1000).toFixed(1).padStart(7)} s  ${line}`;
  appendFileSync(logFile, `${s}\n`);
  console.log(s);
};

log(`options ${JSON.stringify(options)}, ${threads} thread(s), node ${process.version}, ${hints.length} hint(s)${hintsFile ? ` from ${hintsFile}` : ''}`);
const analysis = analyse(CONTENT);
const m = makeModel(CONTENT, analysis, options.strictKey);
const ms = options.strictKey ? m : makeModel(CONTENT, analysis, true);
const u = universe(CONTENT);
const lemmas = { deadEnd: deadEndLemma(CONTENT), clock: clockLemma(CONTENT), hubsWait: checkHubsWait(CONTENT) };
log(`analysis: ${analysis.reads.length} reads, ${analysis.writes.length} writes, ${u.items.length} items; lemmas ${Object.entries(lemmas).map(([k, l]) => `${k} ${l.holds ? 'hold' : 'FAIL'}`).join(', ')}; puzzle reduction ${m.reduced ? 'holds' : 'off'}`);

const fullGraph = join(out, 'full-graph.ndjson');
if (v['full-graph']) writeFileSync(fullGraph, '');
const onGraph = v['full-graph'] ? (night: number, lines: readonly string[]) => appendFileSync(fullGraph, lines.map((l) => {
  const [from, action, to] = l.split(' ');
  return `${JSON.stringify({ night, from, action, to })}\n`;
}).join('')) : undefined;

const p = threads > 0 ? pool(threads, { budget: options.budget, selfCheck: options.selfCheck, strict: options.strictKey, graph: !!onGraph }) : null;
try {
  const sr = await search(m, {
    budget: options.budget,
    nights: options.nights,
    perWave: options.perWave,
    selfCheck: options.selfCheck,
    seeds: options.seeds,
    hints,
    ...(p ? { explore: p.explore } : {}),
    ...(onGraph ? { onGraph } : {}),
  });
  const waved = u.items.filter((i) => sr.witnesses.has(i)).length;
  log(`waves: ${sr.waves}, nights ${sr.nodes.filter((n) => n.explored).length} explored of ${sr.nodes.length} met (${sr.stopped}), ${waved}/${u.items.length} items witnessed, ${sr.endings.size}/${CONTENT.endings.length} endings, ${sr.findings.length} findings`);

  const ch = await chase(ms, sr, u.items, { budget: options.goalBudget, candidates: options.candidates, rounds: options.rounds, link: (path, source) => linkPath(m, sr, path, source), ...(p ? { pursue: p.pursue } : {}) });
  log(`goals: ${ch.rounds.map((r, i) => `round ${i + 1} ${r.found.length}/${r.tried}`).join(', ') || 'none'}; ${u.items.filter((i) => sr.witnesses.has(i)).length}/${u.items.length} witnessed, ${ch.unfound.length} not`);

  const first = start(m, () => newGameState(m.observing, [], {}));
  const idle = idleCycle(m, first.state);
  log(`idle: ${idle.repeats ? `key repeats, night ${idle.repeats.to} = night ${idle.repeats.from}` : idle.ending ? `ends (${idle.ending})` : `no repeat in ${idle.nights} nights`}`);

  const verified = verifyWitnesses(m, sr.witnesses);
  log(`verified: ${verified.paths} paths replayed on the plain engine, ${verified.failures.length} failures`);

  const graph = buildGraph({ model: m, analysis, universe: u, search: sr, chase: ch, idle, lemmas, options, verified, hints: hintsRecord });
  writeFileSync(join(out, 'graph.json'), `${stable(graph)}\n`);
  log(`wrote ${join(out, 'graph.json')}${onGraph ? ` and ${fullGraph}` : ''}`);

  // G2: the report (docs/PLAYTEST_PLAN.md §5).
  const rx = relax(CONTENT);
  const boundFailures = checkBounds(rx, sr.witnesses, new Set(u.items));
  log(`relaxation: ${rx.size.facts} facts, ${rx.size.rules} rules, ${rx.size.rounds} rounds; ${boundFailures.length} witnesses under their lower bound`);
  const { startAudited, lineCounts } = alongWitnesses(m, sr, hints.map((h) => h.path));
  const hintResults = checkHints(m.sites, hints, sr.hints, lineCounts);
  const endings = endingStats(m, sr);
  const minutes = new Map([...sr.endings].map(([id, w]) => [id, minutesOf(m, first.state, w.path)]));
  const sl = softlocks(m, sr, endings.nightReach, { model: ms, budget: options.goalBudget });
  log(`softlocks: ${sl.checked} 02:47 states, ${sl.byGraph} by the night graph, ${sl.byPlay.length} by playing on, ${sl.unresolved.length} not shown; ${endings.graph.states} states in the explored graph`);
  const constant = { ...constantReads(m.sites, sr.audit), sites: m.sites.length };
  const choices = choiceEffects(CONTENT, m.sites, sr.audit);
  const flags = flagTables(analysis);
  const places = reportPlaces(m, constant.constant, flags, sr.witnesses);
  const placeFailures = checkPlaces(m, places.reads, places.writes);
  log(`reproductions: ${places.reads.length} reads and ${places.writes.length} writes replayed with the audit on, ${placeFailures.length} wrong`);
  const failures = toolFailures({ findings: sr.findings, lemmas, verified, boundFailures, startAudited, places: placeFailures });
  const report = writeReport({
    content: CONTENT,
    model: m,
    contentHash: contentHash(CONTENT),
    analysis,
    universe: u,
    search: sr,
    chase: ch,
    idle,
    lemmas,
    options,
    verified,
    relaxation: rx,
    boundFailures,
    endings,
    minutes,
    softlocks: sl,
    flags,
    constant,
    choices,
    parity: keyParity(),
    shownKeys: keysOnScreen(CONTENT, sr),
    hints,
    hintsFrom,
    hintResults,
    startAudited,
    failures,
  });
  writeFileSync(join(out, 'REPORT.md'), report);
  log(`wrote ${join(out, 'REPORT.md')}: ${constant.constant.length} constant reads, ${choices.filter((c) => c.group === 'no later effect').length} choices with no later effect, ${sr.paragraphs.size} paragraphs, ${sr.renderFails.size} rendering wrongly; hints ${hintResults.filter((h) => h.broken || h.missing.length || h.unread.length).length} broken`);

  if (failures.length) {
    log(`the tool found itself wrong ${failures.length} time(s): see REPORT.md §8`);
    process.exitCode = 1;
  }
} finally {
  await p?.close();
}
