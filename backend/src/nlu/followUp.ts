import type { ConversationContext, ConversationTurn, QueryFilter, QuerySpec } from '@cda/shared';
import { normalizeQuestion } from './extract.js';
import { expandSynonyms } from './lexicon.js';

function textOf(question: string): string {
  return expandSynonyms(normalizeQuestion(question));
}

export function contextFromSpec(spec: QuerySpec): ConversationContext {
  const from = spec.filters.find((filter) => filter.field === 'date' && filter.op === 'gte');
  const to = spec.filters.find((filter) => filter.field === 'date' && filter.op === 'lte');
  return {
    dataset: spec.dataset,
    filters: spec.filters,
    measures: spec.measures,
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
    if (turn?.context) return turn.context;
    if (turn?.spec) return contextFromSpec(turn.spec);
  }
  return null;
}

export function looksLikeFollowUp(question: string, history: ConversationTurn[]): boolean {
  if (history.length === 0) return false;
  const text = textOf(question);
  return (
    /\b(those|that|them|same|only|remove|change|keep|keeping|instead|what about|go back|also)\b/.test(
      text,
    ) || text.split(/\s+/).length <= 12
  );
}

function mentionsField(text: string, field: QueryFilter['field']): boolean {
  if (field === 'branch') return /\bbranch\b|\bonly those at\b/.test(text);
  if (field === 'channel')
    return /\bchannel\b|\batm\b|\bmobile\b|\bonline\b|\bbranch channel\b/.test(text);
  if (field === 'status')
    return /\bstatus\b|\bdormant\b|\bactive\b|\bclosed\b|\bpending\b|\brejected\b|\bapproved\b/.test(
      text,
    );
  if (field === 'segment') return /\bsegment\b|\bretail\b|\bsme\b|\bcorporate\b/.test(text);
  if (field === 'city')
    return /\bcity\b|\bmumbai\b|\bdelhi\b|\bpune\b|\bchennai\b|\bhyderabad\b|\bbengaluru\b|\bkolkata\b|\bahmedabad\b|\bjaipur\b/.test(
      text,
    );
  if (field === 'date')
    return /\b20\d{2}\b|\bmonth\b|\bquarter\b|\byear\b|\bfrom\b|\buntil\b|\bbetween\b/.test(text);
  if (field === 'txn_type') return /\bdebit\b|\bcredit\b|\btransfer\b/.test(text);
  if (field === 'region') return /\bregion\b|\bnorth\b|\bsouth\b|\beast\b|\bwest\b/.test(text);
  return text.includes(field.replaceAll('_', ' '));
}

function removesField(text: string, field: QueryFilter['field']): boolean {
  if (field === 'branch') {
    return /\bremove the branch\b|\bwithout the branch\b|\ball branches\b|\bdrop the branch\b/.test(
      text,
    );
  }
  if (field === 'channel') {
    return /\ball channels\b|\bremove the channel\b|\bgo back to all\b/.test(text);
  }
  return new RegExp(`\\b(remove|drop|without) the ${field.replaceAll('_', ' ')}\\b`).test(text);
}

export function inheritConversationState(
  question: string,
  spec: QuerySpec,
  history: ConversationTurn[],
): QuerySpec {
  const previous = previousContext(history);
  if (!previous || !looksLikeFollowUp(question, history)) return spec;
  const text = textOf(question);
  const filters = [...spec.filters];
  for (const filter of previous.filters) {
    if (removesField(text, filter.field)) continue;
    const already = filters.some((item) => item.field === filter.field);
    if (already) continue;
    if (mentionsField(text, filter.field) && filter.field !== 'status' && filter.field !== 'date') {
      continue;
    }
    filters.push(filter);
  }
  const next: QuerySpec = {
    ...spec,
    dataset: spec.dataset || previous.dataset || spec.dataset,
    filters,
  };
  if (!next.dateField && previous.dateField) next.dateField = previous.dateField;
  if (
    next.measures.length === 0 &&
    previous.measures.length > 0 &&
    !/\bvalue\b|\bamount\b|\bcount\b|\bhow many\b|\baverage\b/.test(text)
  ) {
    next.measures = previous.measures;
  }
  return next;
}

export function repairKeepsContext(
  question: string,
  repaired: QuerySpec,
  history: ConversationTurn[],
  executed: QuerySpec,
): boolean {
  const text = textOf(question);
  const required = [...executed.filters, ...(previousContext(history)?.filters ?? [])];
  for (const filter of required) {
    if (removesField(text, filter.field)) continue;
    if (
      mentionsField(text, filter.field) &&
      repaired.filters.some((item) => item.field === filter.field)
    ) {
      continue;
    }
    const kept = repaired.filters.some(
      (item) =>
        item.field === filter.field &&
        item.op === filter.op &&
        JSON.stringify(item.value) === JSON.stringify(filter.value),
    );
    if (!kept && !mentionsField(text, filter.field)) return false;
  }
  return true;
}
