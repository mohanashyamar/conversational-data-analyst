import type { ConversationContext, ConversationTurn, QueryFilter, QuerySpec } from '@cda/shared';
import { BRANCH_CATALOG } from './lexicon.js';
import { normalizeQuestion } from './extract.js';
import { expandSynonyms } from './lexicon.js';

function textOf(question: string): string {
  return `${expandSynonyms(normalizeQuestion(question))} ${question}`.toLowerCase();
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
    /\b(those|that|them|same|only|remove|drop|change|keep|keeping|instead|what about|go back|also|break|why|now)\b/.test(
      text,
    ) ||
    /அத|இவற்ற|நீக்கு|என்ன|क्या|हटा|उन/.test(question) ||
    text.split(/\s+/).length <= 12
  );
}

function mentionsField(text: string, field: QueryFilter['field']): boolean {
  if (field === 'branch') return /\bbranch\b|கிளை|शाखा/.test(text);
  if (field === 'channel') return /\bchannel\b|\batm\b|\bmobile\b|\bonline\b|சேனல்|चैनल/.test(text);
  if (field === 'status') {
    return /\bstatus\b|\bdormant\b|\bactive\b|\bclosed\b|\bpending\b|\brejected\b|\bapproved\b|நிலை|स्थिति/.test(
      text,
    );
  }
  if (field === 'segment')
    return /\bsegment\b|\bretail\b|\bsme\b|\bcorporate\b|பிரிவு|खंड/.test(text);
  if (field === 'city') {
    return /\bcit(y|ies)\b|\bmumbai\b|\bdelhi\b|\bpune\b|\bchennai\b|\bhyderabad\b|\bbengaluru\b|\bkolkata\b|\bahmedabad\b|\bjaipur\b|நகர|शहर/.test(
      text,
    );
  }
  if (field === 'date') {
    return /\b20\d{2}\b|\bmonth\b|\bquarter\b|\byear\b|\bfrom\b|\buntil\b|\bbetween\b|ஆண்டு|साल|वर्ष/.test(
      text,
    );
  }
  if (field === 'txn_type') return /\bdebit\b|\bcredit\b|\btransfer\b/.test(text);
  if (field === 'region')
    return /\bregion\b|\bnorth\b|\bsouth\b|\beast\b|\bwest\b|பகுதி|क्षेत्र/.test(text);
  return text.includes(field.replaceAll('_', ' '));
}

const REMOVE_WORD =
  /\b(remove|drop|without|ignore|instead of|across all|overall)\b|நீக்கு|அகற்று|அனைத்து|सभी|हटा|समग्र|overall/;

export function removedFields(question: string, modelRemoved: string[] = []): Set<string> {
  const text = textOf(question);
  const removed = new Set(modelRemoved.map((item) => item.toLowerCase()));
  const removal = REMOVE_WORD.test(text) || /\bwhat about overall\b/.test(text);
  if (!removal) return removed;
  if (mentionsField(text, 'branch') || /\ball branches\b|அனைத்து கிளை|सभी शाखा/.test(text)) {
    removed.add('branch');
  }
  if (mentionsField(text, 'city') || /\ball cities\b|அனைத்து நகர|सभी शहर/.test(text)) {
    removed.add('city');
  }
  if (mentionsField(text, 'status')) removed.add('status');
  if (
    mentionsField(text, 'segment') ||
    /\bignore the segment\b|பிரிவை புறக்கணி|खंड को नज़र/.test(text)
  ) {
    removed.add('segment');
  }
  if (mentionsField(text, 'channel') || /\ball channels\b/.test(text)) removed.add('channel');
  if (mentionsField(text, 'region') || /\ball regions\b/.test(text)) removed.add('region');
  if (/\bwhat about overall\b|\boverall\b|समग्र/.test(text)) {
    removed.add('branch');
    removed.add('city');
    removed.add('region');
  }
  return removed;
}

function cityOfBranch(branch: string): string | null {
  const match = BRANCH_CATALOG.find((item) => item.name.toLowerCase() === branch.toLowerCase());
  return match ? (match.name.split(' ')[0] ?? null) : null;
}

export function dropRemovedFilters(
  question: string,
  spec: QuerySpec,
  history: ConversationTurn[],
  modelRemoved: string[] = [],
): QuerySpec {
  const removed = removedFields(question, modelRemoved);
  if (removed.size === 0) return spec;
  const previous = previousContext(history);
  const removedBranches = (previous?.filters ?? spec.filters)
    .filter((filter) => filter.field === 'branch')
    .flatMap((filter) => (Array.isArray(filter.value) ? filter.value : [filter.value]))
    .map(String);
  const derivedCities = new Set(
    removedBranches.map((branch) => cityOfBranch(branch)?.toLowerCase()).filter(Boolean),
  );
  const text = textOf(question);
  return {
    ...spec,
    filters: spec.filters.filter((filter) => {
      if (removed.has(filter.field)) return false;
      if (
        removed.has('branch') &&
        filter.field === 'city' &&
        derivedCities.has(String(filter.value).toLowerCase()) &&
        !/\bcity\b|நகர|शहर/.test(text)
      ) {
        return false;
      }
      return true;
    }),
  };
}

function scopeWording(text: string): boolean {
  return /\b(overall|ignore|across all|all cities|all branches|all segments|all channels|all regions)\b|அனைத்து|सभी|समग्र/.test(
    text,
  );
}

export function inheritConversationState(
  question: string,
  spec: QuerySpec,
  history: ConversationTurn[],
  modelRemoved: string[] = [],
): QuerySpec {
  const previous = previousContext(history);
  if (!previous || !looksLikeFollowUp(question, history)) {
    return dropRemovedFilters(question, spec, history, modelRemoved);
  }
  const text = textOf(question);
  const removed = removedFields(question, modelRemoved);
  const filters = [...spec.filters];
  for (const filter of previous.filters) {
    if (removed.has(filter.field)) continue;
    if (filters.some((item) => item.field === filter.field)) continue;
    if (mentionsField(text, filter.field)) continue;
    if (scopeWording(text)) continue;
    filters.push(filter);
  }
  const next: QuerySpec = {
    ...spec,
    dataset: spec.dataset || previous.dataset || spec.dataset,
    filters,
  };
  if (!next.dateField && previous.dateField && !mentionsField(text, 'date')) {
    next.dateField = previous.dateField;
  }
  if (
    next.measures.length === 0 &&
    previous.measures.length > 0 &&
    !/\bvalue\b|\bamount\b|\bcount\b|\bhow many\b|\baverage\b/.test(text)
  ) {
    next.measures = previous.measures;
  }
  return dropRemovedFilters(question, next, history, modelRemoved);
}

export function repairKeepsContext(
  question: string,
  repaired: QuerySpec,
  history: ConversationTurn[],
  executed: QuerySpec,
): boolean {
  const text = textOf(question);
  const removed = removedFields(question);
  const required = [...executed.filters, ...(previousContext(history)?.filters ?? [])];
  for (const filter of required) {
    if (removed.has(filter.field) || mentionsField(text, filter.field) || scopeWording(text)) {
      continue;
    }
    const kept = repaired.filters.some(
      (item) =>
        item.field === filter.field &&
        item.op === filter.op &&
        JSON.stringify(item.value) === JSON.stringify(filter.value),
    );
    if (!kept) return false;
  }
  return true;
}
