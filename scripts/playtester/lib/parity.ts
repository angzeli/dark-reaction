/**
 * Language parity (docs/PLAYTEST_PLAN.md §5, §2.9).
 *
 * Per key, over both whole tables: missing in one language, empty, identical in both, identical but for
 * punctuation and spacing, a different set of placeholders (plural selectors count as uses of their
 * variable, as `placeholders()` has it), 繁中 with no Chinese, and English with Chinese.
 *
 * Per paragraph shown: every distinct paragraph the search put on screen, with the parameters it was
 * shown with, rendered through `t()` itself in both languages (never raw table values: `t()` fills
 * placeholders, looks up `@key` values, and fits values into their sentence), with no `[[key]]`, no
 * placeholder left unfilled and nothing empty.
 */
import { placeholders, t, TABLES, type Locale, type Params } from '../../../src/i18n/i18n.ts';

const EN: Locale = 'en';
const ZH: Locale = 'zh-Hant-TW';
const HAN = /[㐀-鿿豈-﫿]/u;
const UNFILLED = /\{\w+(?::[^{}]*)?\}/u;

/** A paragraph as the engine shows it, as one string: its key and, if any, its parameters as sorted JSON. */
export function paraId(p: { key: string; params?: Params | undefined }): string {
  if (!p.params || Object.keys(p.params).length === 0) return p.key;
  const sorted = Object.fromEntries(Object.keys(p.params).sort().map((k) => [k, p.params![k]]));
  return `${p.key} ${JSON.stringify(sorted)}`;
}

export function parsePara(id: string): { key: string; params?: Params } {
  const i = id.indexOf(' ');
  return i < 0 ? { key: id } : { key: id.slice(0, i), params: JSON.parse(id.slice(i + 1)) as Params };
}

/** What is wrong with a paragraph rendered in each language, if anything. */
export function renderProblem(id: string): string | null {
  const { key, params } = parsePara(id);
  const out: string[] = [];
  for (const loc of [EN, ZH]) {
    const s = t(key, params, loc);
    if (s.includes('[[')) out.push(`${loc}: a missing key (${s.match(/\[\[[^\]]*\]\]/u)![0]})`);
    else if (s.trim() === '') out.push(`${loc}: empty`);
    else if (UNFILLED.test(s)) out.push(`${loc}: a placeholder left unfilled (${s.match(UNFILLED)![0]})`);
  }
  return out.length ? out.join('; ') : null;
}

/** The `@key` values a paragraph's parameters look up, and whether each exists in both tables. */
export function atTargets(id: string): Array<{ target: string; missing: Locale[] }> {
  const { params } = parsePara(id);
  const out: Array<{ target: string; missing: Locale[] }> = [];
  for (const v of Object.values(params ?? {})) {
    if (typeof v !== 'string' || !v.startsWith('@')) continue;
    const target = v.slice(1);
    out.push({ target, missing: [EN, ZH].filter((l) => !(target in TABLES[l])) });
  }
  return out;
}

/** Identical but for punctuation, symbols and spacing, after folding full-width forms (NFKC). */
const fold = (s: string) => s.normalize('NFKC').replace(/[\s\p{P}\p{S}]/gu, '').toLowerCase();

export interface KeyParity {
  keys: { en: number; zh: number };
  missing: Array<{ key: string; missingIn: Locale }>;
  empty: Array<{ key: string; locale: Locale }>;
  identical: Array<{ key: string; value: string }>;
  nearIdentical: Array<{ key: string; en: string; zh: string }>;
  placeholders: Array<{ key: string; en: string[]; zh: string[] }>;
  /** 繁中 with no Chinese character, not counting strings identical to the English (listed above). */
  zhNoHan: Array<{ key: string; value: string }>;
  enHan: Array<{ key: string; value: string }>;
}

export function keyParity(tables: Readonly<Record<Locale, Readonly<Record<string, string>>>> = TABLES): KeyParity {
  const en = tables[EN];
  const zh = tables[ZH];
  const sorted = (xs: Iterable<string>) => [...xs].sort();
  const out: KeyParity = { keys: { en: Object.keys(en).length, zh: Object.keys(zh).length }, missing: [], empty: [], identical: [], nearIdentical: [], placeholders: [], zhNoHan: [], enHan: [] };
  for (const key of sorted(Object.keys(en))) if (!(key in zh)) out.missing.push({ key, missingIn: ZH });
  for (const key of sorted(Object.keys(zh))) if (!(key in en)) out.missing.push({ key, missingIn: EN });
  for (const key of sorted(new Set([...Object.keys(en), ...Object.keys(zh)]))) {
    const e = en[key];
    const z = zh[key];
    if (e !== undefined && e.trim() === '') out.empty.push({ key, locale: EN });
    if (z !== undefined && z.trim() === '') out.empty.push({ key, locale: ZH });
    if (e === undefined || z === undefined || e.trim() === '' || z.trim() === '') continue;
    if (e === z) out.identical.push({ key, value: e });
    else if (fold(e) === fold(z)) out.nearIdentical.push({ key, en: e, zh: z });
    const pe = placeholders(e);
    const pz = placeholders(z);
    if (pe.join() !== pz.join()) out.placeholders.push({ key, en: pe, zh: pz });
    if (!HAN.test(z) && e !== z) out.zhNoHan.push({ key, value: z });
    if (HAN.test(e)) out.enHan.push({ key, value: e });
  }
  return out;
}

/** A key's family, for the keys the engine never shows (built by the UI or a puzzle's view at run time): its first two dotted parts. */
export const family = (key: string): string => key.split('.').slice(0, 2).join('.');
