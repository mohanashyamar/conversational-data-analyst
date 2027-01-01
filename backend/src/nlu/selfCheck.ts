import type { QuerySpec } from '@cda/shared';
import { normalizeQuestion } from './extract.js';
import { expandSynonyms } from './lexicon.js';

function textOf(question: string): string {
  return expandSynonyms(normalizeQuestion(question));
}

export function intentMismatch(
  question: string,
  spec: QuerySpec | null,
  rows: Array<Record<string, string | number | null>>,
): string | null {
  const text = textOf(question);
  if (!spec) return null;
  if (
    /\bwithin each\b|\bin each\b|\bper region\b/.test(text) &&
    /\bregion/.test(text) &&
    /\bpercent|\bshare\b/.test(text) &&
    !spec.dimensions.includes('region')
  ) {
    return 'A share within each region needs one ratio per region.';
  }
  if (/\bshare\b|\bpercent|\bfraction\b/.test(text) && /\bvalue\b|\bamount\b/.test(text)) {
    if (!spec.measures.includes('transaction_value')) {
      return 'A share of value needs the transaction value, not a count.';
    }
  }
  if (
    /\bacross all\b|\btotal\b/.test(text) &&
    /\bchannel/.test(text) &&
    spec.dimensions.includes('channel')
  ) {
    if (!/\bby channel\b|\beach channel\b|\bper channel\b/.test(text)) {
      return 'The question asked for one total across channels.';
    }
  }
  if (/\bdifference\b|\bmore\b.*\bthan\b|\bthan\b.*\bmore\b|அதிகம்|zyada|jyada/.test(text)) {
    if (rows.length <= 1 && spec.dimensions.length === 0 && spec.measures.length === 1) {
      return 'The question asked for a difference between two counts.';
    }
  }
  if (
    (/\bthis quarter\b/.test(text) && /\b(same quarter last year|last year)\b/.test(text)) ||
    (/\bvs\b|\bversus\b|\bcompare\b/.test(text) && /\bquarter\b/.test(text))
  ) {
    const periods = new Set(rows.map((row) => String(row.quarter ?? row.year ?? '')));
    if (rows.length === 0 || periods.size < 2) {
      return 'The comparison needs both quarters, not one combined date range.';
    }
  }
  return structuralMismatch(spec, rows);
}

export function structuralMismatch(
  spec: QuerySpec | null,
  rows: Array<Record<string, string | number | null>>,
): string | null {
  if (!spec) return null;
  if (spec.intent === 'list') return null;
  if (rows.length === 0) return null;
  const row = rows[0] ?? {};
  for (const measure of spec.measures) {
    if (!(measure in row)) return `Result is missing measure ${measure}.`;
  }
  for (const dimension of spec.dimensions) {
    if (!(dimension in row)) return `Result is missing grouping ${dimension}.`;
  }
  return null;
}
