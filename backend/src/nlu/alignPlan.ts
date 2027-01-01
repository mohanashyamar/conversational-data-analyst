import type { MeasureId, QueryFilter, QuerySpec } from '@cda/shared';
import { normalizeQuestion } from './extract.js';
import { expandSynonyms } from './lexicon.js';

function textOf(question: string): string {
  return expandSynonyms(normalizeQuestion(question));
}

export function namedDateField(question: string): 'submitted' | 'decided' | null {
  const text = textOf(question);
  const decided =
    /\bdecid(?:e|ed|ing)?\b|\bdecision\b|\bapproval date\b|\bapproved date\b|\bdate of approval\b|\bdisburs/.test(
      text,
    );
  const submitted =
    /\bsubmit(?:ted|sion)?\b|\bapplication date\b|\bapplied\b|\bdate of application\b/.test(text);
  if (decided && !submitted) return 'decided';
  if (submitted && !decided) return 'submitted';
  return null;
}

export function alignDateField(question: string, spec: QuerySpec): QuerySpec {
  if (spec.dataset !== 'onboarding') return spec;
  const named = namedDateField(question);
  if (!named) return spec;
  return { ...spec, dateField: named };
}

export function dateFieldNote(question: string, spec: QuerySpec): string | null {
  if (spec.dataset !== 'onboarding') return null;
  const named = namedDateField(question);
  if (spec.dateField === 'decided' || named === 'decided') {
    return 'Dates use the decision date.';
  }
  if (
    spec.filters.some((filter) => filter.field === 'date') ||
    spec.dimensions.some(
      (dimension) => dimension === 'month' || dimension === 'quarter' || dimension === 'year',
    )
  ) {
    return 'Dates use the submission date.';
  }
  return null;
}

function isConditionalShare(question: string): boolean {
  const text = textOf(question);
  return (
    /\bpercent(?:age)?\b|\bshare\b/.test(text) &&
    (/\brejection_reason\b|\bbecause\b|\binsufficient\b|\bout of\b|\bof the\b|\bof all\b/.test(
      text,
    ) ||
      /\bjoined\b|\bbooked\b/.test(text))
  );
}

export function alignRateIntent(question: string, spec: QuerySpec): QuerySpec {
  const text = textOf(question);
  if (spec.dataset !== 'onboarding' || spec.intent === 'list') return spec;
  const wantsPercent = /\bpercent(?:age)?\b|\brate\b|\bshare\b/.test(text);
  if (!wantsPercent) return spec;
  if (isConditionalShare(question)) return spec;
  const rejected = /\breject/.test(text);
  const approved = /\bapprov/.test(text);
  if (rejected === approved) return spec;
  const measure: MeasureId = rejected ? 'rejection_rate' : 'approval_rate';
  const filters = spec.filters.filter((filter) => filter.field !== 'status');
  const measures = spec.measures.includes(measure)
    ? spec.measures
    : [measure, ...spec.measures.filter((item) => item !== 'application_count')];
  return { ...spec, measures, filters };
}

const GROUPING_FIELDS = new Set(['city', 'branch', 'region', 'segment', 'channel']);

export function shareDenominatorFilters(question: string, spec: QuerySpec): QueryFilter[] {
  const text = textOf(question);
  const measuredDate = /\bjoined\b|\bonboarded\b|\bjoin(?:ed)? during\b/.test(text);
  const measuredStatus = /\breject|\bapprov|\bactive\b|\bdormant\b|\bclosed\b|\bpending\b/.test(
    text,
  );
  const allPlaceCustomers = /\bof all\b|\bout of all\b/.test(text);
  return spec.filters.filter((filter) => {
    if (filter.field === 'status' && measuredStatus) return false;
    if (filter.field === 'rejection_reason') return false;
    if (filter.field === 'segment' && allPlaceCustomers) return false;
    if (filter.field === 'date' && measuredDate) return false;
    if (GROUPING_FIELDS.has(filter.field) || filter.field === 'date') return true;
    return false;
  });
}

export function alignShareIntent(question: string, spec: QuerySpec): QuerySpec {
  const text = textOf(question);
  if (!/\bpercent(?:age)?\b|\bshare\b/.test(text)) return spec;
  if (
    spec.dataset === 'onboarding' &&
    /\breject|\bapprov/.test(text) &&
    !isConditionalShare(question)
  ) {
    return spec;
  }
  const denominator = shareDenominatorFilters(question, spec);
  const measures =
    spec.dataset === 'customers'
      ? (['customer_count'] as QuerySpec['measures'])
      : spec.dataset === 'onboarding'
        ? (['application_count'] as QuerySpec['measures'])
        : spec.measures;
  const next = { ...spec, measures, shareOf: { filters: denominator } };
  if (next.orderBy?.measure && !next.measures.includes(next.orderBy.measure)) {
    delete next.orderBy;
  }
  return next;
}

export function repairOrderBy(spec: QuerySpec): QuerySpec {
  if (!spec.orderBy) return spec;
  if (spec.orderBy.measure && !spec.measures.includes(spec.orderBy.measure)) {
    if (spec.measures[0])
      return { ...spec, orderBy: { ...spec.orderBy, measure: spec.measures[0] } };
    const { orderBy: _orderBy, ...rest } = spec;
    return rest;
  }
  return spec;
}

export function alignChannelIntent(question: string, spec: QuerySpec): QuerySpec {
  const text = textOf(question);
  if (spec.dataset !== 'transactions' || spec.intent === 'list') return spec;
  if (/\bchannel/.test(text) && /\bwhich\b|\bhighest\b|\bby channel\b/.test(text)) {
    return {
      ...spec,
      dimensions: ['channel'],
      orderBy: { measure: spec.measures[0] ?? 'avg_transaction_value', direction: 'desc' },
    };
  }
  if (/\blargest\b|\brank the\b/.test(text) && /\btransactions?\b/.test(text)) {
    return {
      ...spec,
      intent: 'list',
      dimensions: [],
      measures: [],
      columns: ['transaction_ref', 'customer', 'amount', 'channel', 'txn_type', 'occurred_at'],
      orderBy: { column: 'amount', direction: 'desc' },
      limit: /\bthree\b|\b3\b/.test(text) ? 3 : 5,
    };
  }
  if (/\bcities\b|\bcity\b/.test(text) && /\blowest\b|\bfewest\b/.test(text)) {
    return {
      ...spec,
      dimensions: ['city'],
      measures: spec.measures.includes('transaction_count') ? spec.measures : ['transaction_count'],
      orderBy: { measure: 'transaction_count', direction: 'asc' },
      ...(/\btwo\b|\b2\b/.test(text) ? { limit: 2 } : spec.limit ? { limit: spec.limit } : {}),
    };
  }
  return spec;
}

export function alignPlan(question: string, spec: QuerySpec): QuerySpec {
  return repairOrderBy(
    alignChannelIntent(
      question,
      alignShareIntent(question, alignRateIntent(question, alignDateField(question, spec))),
    ),
  );
}
