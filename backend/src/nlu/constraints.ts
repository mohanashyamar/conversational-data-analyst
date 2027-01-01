import type { QueryFilter, QuerySpec } from '@cda/shared';
import { extractEntities, normalizeQuestion } from './extract.js';
import { expandSynonyms } from './lexicon.js';

export interface DetectedConstraint {
  kind: string;
  value: string;
}

const REASONS: Array<[RegExp, string]> = [
  [/\bincomplete kyc\b/, 'Incomplete KYC'],
  [/\baddress mismatch\b/, 'Address mismatch'],
  [/\binsufficient documents\b/, 'Insufficient documents'],
  [/\bfailed identity\b/, 'Failed identity verification'],
  [/\bcredit policy\b/, 'Credit policy decline'],
  [/\bduplicate application\b/, 'Duplicate application'],
];

export function detectConstraints(question: string): DetectedConstraint[] {
  const text = expandSynonyms(normalizeQuestion(question));
  const entities = extractEntities(question);
  const found: DetectedConstraint[] = [];

  for (const channel of entities.channels) found.push({ kind: 'channel', value: channel });
  if (/\bbranch channel\b/.test(text)) found.push({ kind: 'channel', value: 'branch' });
  for (const city of entities.cities) found.push({ kind: 'city', value: city });
  for (const branch of entities.branches) found.push({ kind: 'branch', value: branch });
  for (const segment of entities.segments) found.push({ kind: 'segment', value: segment });
  const rateQuestion =
    /\brate\b|\bpercent(?:age)?\b|\brejects most\b|\brejected most\b|\brejection rate\b|\bapproval rate\b|\bmost apps\b/.test(
      text,
    );
  if (!rateQuestion) {
    for (const status of entities.statuses) found.push({ kind: 'status', value: status });
  }
  const regions = [
    ...new Set(
      [...text.matchAll(/\b(north|south|east|west)\b/g)].map(
        (match) => match[1]![0]!.toUpperCase() + match[1]!.slice(1),
      ),
    ),
  ];
  for (const region of regions) found.push({ kind: 'region', value: region });
  if (entities.dateFrom) found.push({ kind: 'dateFrom', value: entities.dateFrom });
  if (entities.dateTo) found.push({ kind: 'dateTo', value: entities.dateTo });
  for (const [pattern, reason] of REASONS) {
    if (pattern.test(text)) found.push({ kind: 'rejection_reason', value: reason });
  }
  if (/\bdebits?\b/.test(text)) found.push({ kind: 'txn_type', value: 'debit' });
  if (/\bcredits?\b/.test(text) && /\btransactions?\b/.test(text)) {
    found.push({ kind: 'txn_type', value: 'credit' });
  }
  if (/\btransfers?\b/.test(text)) found.push({ kind: 'txn_type', value: 'transfer' });
  if (/\bsaturday|\bsunday|\bweekend/.test(text)) {
    found.push({ kind: 'weekday', value: '0,6' });
  }
  const amountMatch = text.match(
    /\b(under|below|less than|over|above|more than|at least|at most)\s+(\d+(?:\.\d+)?)\s*(lakh|lakhs|crore|crores)?/,
  );
  if (amountMatch?.[1] && amountMatch[2]) {
    const unit = amountMatch[3] ?? '';
    const multiplier = unit.startsWith('crore')
      ? 10_000_000
      : unit.startsWith('lakh')
        ? 100_000
        : 1;
    const op = /under|below|less than/.test(amountMatch[1])
      ? 'lt'
      : /at most/.test(amountMatch[1])
        ? 'lte'
        : /at least/.test(amountMatch[1])
          ? 'gte'
          : 'gt';
    found.push({ kind: 'amount', value: `${op}:${Number(amountMatch[2]) * multiplier}` });
  } else {
    const lakh = text.match(/\b(\d+(?:\.\d+)?)\s*lakh/);
    if (lakh?.[1]) found.push({ kind: 'amount', value: `gte:${Number(lakh[1]) * 100_000}` });
  }
  for (const segment of ['Retail', 'SME', 'Corporate'] as const) {
    const token = segment.toLowerCase();
    if (new RegExp(`\\bnot ${token}\\b|\\bnon[- ]${token}\\b`).test(text)) {
      found.push({ kind: 'exclude_segment', value: segment });
    }
  }
  return found;
}

export function alignMeasureIntent(question: string, spec: QuerySpec): QuerySpec {
  const text = expandSynonyms(normalizeQuestion(question));
  if (spec.dataset !== 'transactions' || spec.intent === 'list') return spec;
  const countIntent = /\bhow many\b|\bcount\b|\bnumber of\b|\bkitne\b|\bevvalavu\b/.test(text);
  const valueIntent = /\bvalue\b|\bamount\b|\btotal\b|\bvolume\b|\bsum\b|\bmoney\b/.test(text);
  const asksTransactionCount = /\bhow many\b(?:\s+\w+){0,3}\s+transactions?\b/.test(text);
  const distinctCustomers =
    !asksTransactionCount &&
    (/\b(different|distinct|unique)\b.*\bcustomers?\b/.test(text) ||
      /\bhow many\b(?:\s+\w+){0,6}\s+customers?\b/.test(text));
  if (distinctCustomers) {
    return { ...spec, measures: ['customer_count'] };
  }
  if (
    /\baverage\b|\bavg\b|\bsize\b/.test(text) &&
    !countIntent &&
    !spec.dimensions.includes('customer')
  ) {
    return { ...spec, measures: ['avg_transaction_value'] };
  }
  if (
    (countIntent || (!valueIntent && !/\baverage\b|\bavg\b|\bsize\b/.test(text))) &&
    !valueIntent
  ) {
    return { ...spec, measures: ['transaction_count'] };
  }
  if (
    valueIntent &&
    !countIntent &&
    !/\baverage\b|\bavg\b/.test(text) &&
    spec.measures.includes('transaction_value') === false
  ) {
    return { ...spec, measures: ['transaction_value', ...spec.measures] };
  }
  return spec;
}

function filterValues(spec: QuerySpec, field: QueryFilter['field']): string[] {
  return spec.filters
    .filter((filter) => filter.field === field)
    .flatMap((filter) =>
      Array.isArray(filter.value) ? filter.value.map(String) : [String(filter.value)],
    );
}

function coversDate(spec: QuerySpec, value: string, edge: 'from' | 'to'): boolean {
  return spec.filters.some((filter) => {
    if (filter.field !== 'date' || typeof filter.value !== 'string') return false;
    if (edge === 'from') return filter.op === 'gte' && filter.value <= value;
    return filter.op === 'lte' && filter.value >= value;
  });
}

export function missingConstraints(question: string, spec: QuerySpec): DetectedConstraint[] {
  return detectConstraints(question).filter((constraint) => {
    if (constraint.kind === 'channel')
      return !filterValues(spec, 'channel').includes(constraint.value);
    if (constraint.kind === 'city') {
      return (
        !filterValues(spec, 'city').includes(constraint.value) && !spec.dimensions.includes('city')
      );
    }
    if (constraint.kind === 'branch') {
      return (
        !filterValues(spec, 'branch').includes(constraint.value) &&
        !spec.dimensions.includes('branch')
      );
    }
    if (constraint.kind === 'segment') {
      return (
        !filterValues(spec, 'segment').includes(constraint.value) &&
        !spec.dimensions.includes('segment')
      );
    }
    if (constraint.kind === 'status') {
      const values = filterValues(spec, 'status').map((value) => value.toLowerCase());
      const implied =
        (constraint.value.toLowerCase() === 'rejected' &&
          (spec.measures.includes('rejected_count') || spec.measures.includes('rejection_rate'))) ||
        (constraint.value.toLowerCase() === 'approved' &&
          (spec.measures.includes('approved_count') || spec.measures.includes('approval_rate'))) ||
        (constraint.value.toLowerCase() === 'pending' && spec.measures.includes('pending_count'));
      return (
        !implied &&
        !values.includes(constraint.value.toLowerCase()) &&
        !spec.dimensions.includes('status')
      );
    }
    if (constraint.kind === 'region')
      return (
        !filterValues(spec, 'region').includes(constraint.value) &&
        !spec.dimensions.includes('region')
      );
    if (constraint.kind === 'dateFrom') return !coversDate(spec, constraint.value, 'from');
    if (constraint.kind === 'dateTo') return !coversDate(spec, constraint.value, 'to');
    if (constraint.kind === 'rejection_reason') {
      return !filterValues(spec, 'rejection_reason').includes(constraint.value);
    }
    if (constraint.kind === 'txn_type')
      return !filterValues(spec, 'txn_type').includes(constraint.value);
    if (constraint.kind === 'weekday') {
      return !spec.filters.some((filter) => filter.field === 'weekday');
    }
    if (constraint.kind === 'amount') {
      const [op, raw] = constraint.value.split(':');
      return !spec.filters.some(
        (filter) =>
          filter.field === 'amount' && filter.op === op && Number(filter.value) === Number(raw),
      );
    }
    if (constraint.kind === 'exclude_segment') {
      return !spec.filters.some(
        (filter) =>
          filter.field === 'segment' &&
          filter.op === 'nin' &&
          Array.isArray(filter.value) &&
          filter.value.map(String).includes(constraint.value),
      );
    }
    return false;
  });
}

export function remapDataset(question: string, spec: QuerySpec): QuerySpec {
  const text = expandSynonyms(normalizeQuestion(question));
  const constraints = detectConstraints(question);
  const needsTransactions =
    constraints.some((item) => ['channel', 'txn_type', 'amount', 'weekday'].includes(item.kind)) ||
    /\btransaction|\bdebit|\bcredit|\btransfer|\bweekend|\bsaturday|\bsunday/.test(text);
  if (!needsTransactions || spec.dataset === 'transactions' || spec.dataset === 'onboarding') {
    return spec;
  }
  const wantsCustomers =
    /\bhow many\b|\bcustomers?\b|\bdifferent\b/.test(text) && !/\btransaction/.test(text);
  return {
    ...spec,
    dataset: 'transactions',
    measures: wantsCustomers
      ? ['customer_count']
      : spec.measures.filter((measure) =>
            [
              'transaction_count',
              'transaction_value',
              'avg_transaction_value',
              'customer_count',
            ].includes(measure),
          ).length > 0
        ? spec.measures.filter((measure) =>
            [
              'transaction_count',
              'transaction_value',
              'avg_transaction_value',
              'customer_count',
            ].includes(measure),
          )
        : ['transaction_count'],
    dimensions: spec.dimensions.filter((dimension) => dimension !== 'status'),
  };
}

export function applyDetectedConstraints(question: string, spec: QuerySpec): QuerySpec {
  const remapped = remapDataset(question, spec);
  const next: QuerySpec = {
    ...remapped,
    dimensions: [...remapped.dimensions],
    measures: [...remapped.measures],
    filters: [...remapped.filters],
  };
  for (const constraint of missingConstraints(question, next)) {
    if (constraint.kind === 'dateFrom') {
      next.filters.push({ field: 'date', op: 'gte', value: constraint.value });
    } else if (constraint.kind === 'dateTo') {
      next.filters.push({ field: 'date', op: 'lte', value: constraint.value });
    } else if (constraint.kind === 'exclude_segment') {
      next.filters.push({ field: 'segment', op: 'nin', value: [constraint.value] });
    } else if (constraint.kind === 'weekday') {
      next.filters.push({ field: 'weekday', op: 'in', value: [0, 6] });
    } else if (constraint.kind === 'amount') {
      const [op, raw] = constraint.value.split(':');
      next.filters.push({
        field: 'amount',
        op: (op as QueryFilter['op']) ?? 'gte',
        value: Number(raw),
      });
    } else if (
      constraint.kind === 'channel' ||
      constraint.kind === 'city' ||
      constraint.kind === 'branch' ||
      constraint.kind === 'segment' ||
      constraint.kind === 'status' ||
      constraint.kind === 'region' ||
      constraint.kind === 'rejection_reason' ||
      constraint.kind === 'txn_type'
    ) {
      const existing = next.filters.find(
        (filter) => filter.field === constraint.kind && (filter.op === 'eq' || filter.op === 'in'),
      );
      if (existing) {
        const values = Array.isArray(existing.value)
          ? existing.value.map(String)
          : [String(existing.value)];
        if (!values.includes(constraint.value)) {
          existing.op = 'in';
          existing.value = [...values, constraint.value];
        }
      } else {
        next.filters.push({
          field: constraint.kind,
          op: 'eq',
          value: constraint.value,
        });
      }
    }
  }
  return next;
}
