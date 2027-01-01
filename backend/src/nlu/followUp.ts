import type { ConversationContext, ConversationTurn, QuerySpec } from '@cda/shared';
import { extractEntities, normalizeQuestion } from './extract.js';

export function contextFromSpec(spec: QuerySpec): ConversationContext {
  const from = spec.filters.find((filter) => filter.field === 'date' && filter.op === 'gte');
  const to = spec.filters.find((filter) => filter.field === 'date' && filter.op === 'lte');
  return {
    dataset: spec.dataset,
    filters: spec.filters,
    measures: spec.measures,
    dimensions: spec.dimensions,
    ...(spec.dateField ? { dateField: spec.dateField } : {}),
    period: {
      ...(typeof from?.value === 'string' ? { from: from.value } : {}),
      ...(typeof to?.value === 'string' ? { to: to.value } : {}),
    },
  };
}

export function previousContext(history: ConversationTurn[]): ConversationContext | null {
  for (let index = history.length - 1; index >= 0; index -= 1) {
    const turn = history[index];
    if (turn?.spec) return contextFromSpec(turn.spec);
    if (turn?.context) return turn.context;
  }
  return null;
}

function tokensOf(question: string): string[] {
  return normalizeQuestion(question)
    .split(/[^\p{L}\p{M}\p{N}]+/u)
    .filter(Boolean);
}

function removedSpan(question: string): string {
  const text = normalizeQuestion(question);
  const match = text.match(
    /\b(?:remove|drop|ignore|without|across all)\b[\s\S]{0,40}|\b(?:நீக்கு|அகற்று|हटा|सभी)\b[\s\S]{0,40}/,
  );
  return match?.[0] ?? '';
}

export function namedEntitiesMissing(
  question: string,
  spec: QuerySpec | null,
  sql?: string | null,
): string[] {
  const entities = extractEntities(question);
  const removed = removedSpan(question);
  const haystack = `${JSON.stringify(spec ?? {})} ${sql ?? ''}`.toLowerCase();
  const named = [
    ...entities.cities,
    ...entities.branches,
    ...entities.segments,
    ...entities.statuses,
    ...entities.channels,
  ];
  const missing: string[] = [];
  for (const entity of named) {
    const token = entity.toLowerCase();
    if (removed.includes(token)) continue;
    if (!haystack.includes(token) && !tokensOf(haystack).includes(token)) missing.push(entity);
  }
  return missing;
}
