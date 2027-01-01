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
    /\brate\b|\brejects most\b|\brejected most\b|\brejection rate\b|\bapproval rate\b|\bmost apps\b/.test(
      text,
    );
  if (!rateQuestion) {
    for (const status of entities.statuses) found.push({ kind: 'status', value: status });
  }
  if (/\b(north|south|east|west)\b/.test(text)) {
    const region = text.match(/\b(north|south|east|west)\b/)?.[1];
    if (region) found.push({ kind: 'region', value: region[0]!.toUpperCase() + region.slice(1) });
  }
  if (entities.dateFrom) found.push({ kind: 'dateFrom', value: entities.dateFrom });
  if (entities.dateTo) found.push({ kind: 'dateTo', value: entities.dateTo });
  for (const [pattern, reason] of REASONS) {
    if (pattern.test(text)) found.push({ kind: 'rejection_reason', value: reason });
  }
  if (/\bdebit\b/.test(text)) found.push({ kind: 'txn_type', value: 'debit' });
  if (/\bcredit\b/.test(text) && /\btransaction/.test(text)) {
    found.push({ kind: 'txn_type', value: 'credit' });
  }
  if (/\btransfer\b/.test(text)) found.push({ kind: 'txn_type', value: 'transfer' });
  const lakh = text.match(/\b(\d+(?:\.\d+)?)\s*lakh/);
  if (lakh?.[1]) found.push({ kind: 'amount', value: String(Number(lakh[1]) * 100_000) });
  if (/\bnot retail\b|\bnon[- ]retail\b/.test(text)) {
    found.push({ kind: 'exclude_segment', value: 'Retail' });
  }
  return found;
}

function filterValues(spec: QuerySpec, field: QueryFilter['field']): string[] {
  return spec.filters
    .filter((filter) => filter.field === field)
    .flatMap((filter) =>
      Array.isArray(filter.value) ? filter.value.map(String) : [String(filter.value)],
    );
}

function coversDate(spec: QuerySpec, value: string, edge: 'from' | 'to'): boolean {
  if (
    spec.dimensions.includes('year') ||
    spec.dimensions.includes('month') ||
    spec.dimensions.includes('quarter')
  ) {
    const dates = spec.filters.filter((filter) => filter.field === 'date');
    if (dates.length === 0) return true;
  }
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
      return (
        !values.includes(constraint.value.toLowerCase()) && !spec.dimensions.includes('status')
      );
    }
    if (constraint.kind === 'region')
      return !filterValues(spec, 'region').includes(constraint.value);
    if (constraint.kind === 'dateFrom') return !coversDate(spec, constraint.value, 'from');
    if (constraint.kind === 'dateTo') return !coversDate(spec, constraint.value, 'to');
    if (constraint.kind === 'rejection_reason') {
      return !filterValues(spec, 'rejection_reason').includes(constraint.value);
    }
    if (constraint.kind === 'txn_type')
      return !filterValues(spec, 'txn_type').includes(constraint.value);
    if (constraint.kind === 'amount') {
      return !spec.filters.some(
        (filter) => filter.field === 'amount' && Number(filter.value) === Number(constraint.value),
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

export function applyDetectedConstraints(question: string, spec: QuerySpec): QuerySpec {
  const next: QuerySpec = {
    ...spec,
    dimensions: [...spec.dimensions],
    measures: [...spec.measures],
    filters: [...spec.filters],
  };
  for (const constraint of missingConstraints(question, next)) {
    if (constraint.kind === 'dateFrom') {
      next.filters.push({ field: 'date', op: 'gte', value: constraint.value });
    } else if (constraint.kind === 'dateTo') {
      next.filters.push({ field: 'date', op: 'lte', value: constraint.value });
    } else if (constraint.kind === 'exclude_segment') {
      next.filters.push({ field: 'segment', op: 'nin', value: [constraint.value] });
    } else if (constraint.kind === 'amount') {
      next.filters.push({ field: 'amount', op: 'gte', value: Number(constraint.value) });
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
      next.filters.push({
        field: constraint.kind,
        op: 'eq',
        value: constraint.value,
      });
    }
  }
  return next;
}
