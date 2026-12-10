/**
 * The playtester (docs/PLAYTEST_PLAN.md, gate G1): searches the game's state graph on the real engine
 * and content, headlessly, and writes `spoilers/graph.json`. Same commit and options, same file, with
 * any number of threads.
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
 *   --full-graph      also write every edge explored to spoilers/full-graph.ndjson (large; git-ignored)
 *   --threads N       worker threads (default: up to 4); never changes the output
 *   --out DIR         where to write (default spoilers)
 *
 * Timings go to DIR/run.log (git-ignored), never into graph.json. The exit code is 1 if the tool
 * finds itself wrong (a key self-check, a hash disagreement, an engine error, a witness that doesn't
 * replay, a lemma that fails); findings about the game are reported and exit 0.
 */
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs';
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
import { buildGraph, stable } from './lib/output.ts';
import { pool } from './lib/pool.ts';
import { verifyWitnesses } from './lib/replay.ts';
import { linkPath, search } from './lib/search.ts';

const { values: v } = parseArgs({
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
    'full-graph': { type: 'boolean', default: false },
    threads: { type: 'string', default: String(Math.min(4, availableParallelism())) },
    out: { type: 'string', default: 'spoilers' },
    help: { type: 'boolean', default: false },
  },
});
if (v.help) {
  console.log('node scripts/playtester/run.ts [--budget N] [--nights N] [--per-wave N] [--goal-budget N] [--candidates N] [--rounds N] [--self-check N] [--strict-key] [--no-seeds] [--full-graph] [--threads N] [--out DIR]');
  process.exit(0);
}
const int = (name: string, x: string | undefined, min: number) => {
  // Plain digits only: Number('') is 0, and Number('1e2') is 100.
  const n = x !== undefined && /^\d+$/.test(x) ? Number(x) : NaN;
  if (!Number.isSafeInteger(n) || n < min) throw new Error(`--${name} must be an integer ≥ ${min}`);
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

log(`options ${JSON.stringify(options)}, ${threads} thread(s), node ${process.version}`);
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

  const graph = buildGraph({ model: m, analysis, universe: u, search: sr, chase: ch, idle, lemmas, options, verified });
  writeFileSync(join(out, 'graph.json'), `${stable(graph)}\n`);
  log(`wrote ${join(out, 'graph.json')}${onGraph ? ` and ${fullGraph}` : ''}`);

  const toolWrong = sr.findings.filter((f) => ['key-self-check', 'hash-mismatch', 'engine-error'].includes(f.kind)).length + verified.failures.length + Object.values(lemmas).filter((l) => !l.holds).length;
  if (toolWrong) {
    log(`the tool found itself wrong ${toolWrong} time(s): see graph.json summary`);
    process.exitCode = 1;
  }
} finally {
  await p?.close();
}
