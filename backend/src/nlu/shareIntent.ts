import type { MeasureId, QuerySpec } from '@cda/shared';

const ADDITIVE_MEASURES = new Set<MeasureId>([
  'application_count',
  'approved_count',
  'rejected_count',
  'pending_count',
  'transaction_count',
  'transaction_value',
  'customer_count',
]);

export function userAskedForShare(question: string): boolean {
  return /\b(share|percentage|percent|fraction|proportion|portion)\b/i.test(question);
}

export function isAdditiveMeasure(measure: string): boolean {
  return ADDITIVE_MEASURES.has(measure as MeasureId);
}

export function shareMatchKeys(spec: QuerySpec): string[] {
  const keys: string[] = [...spec.dimensions];
  if (spec.dimensions.includes('customer') && !keys.includes('customer_number')) {
    keys.push('customer_number');
  }
  return keys;
}

const STATUS_MEASURE: Record<string, string> = {
  approved_count: 'approved',
  rejected_count: 'rejected',
  pending_count: 'pending',
};

export function shareDenominatorSpec(spec: QuerySpec): QuerySpec {
  const numeratorStatus =
    STATUS_MEASURE[spec.measures[0] ?? ''] ??
    spec.filters.find((filter) => filter.field === 'status' && !Array.isArray(filter.value))?.value;
  const source = spec.shareOf?.filters?.length ? spec.shareOf.filters : spec.filters;
  const numeratorHasReason = spec.filters.some((filter) => filter.field === 'rejection_reason');
  const filters = source.filter((filter) => {
    if (filter.field === 'rejection_reason') return false;
    if (filter.field !== 'status' || numeratorHasReason || numeratorStatus === undefined)
      return true;
    const values = Array.isArray(filter.value) ? filter.value.map(String) : [String(filter.value)];
    return !values.every((value) => value.toLowerCase() === String(numeratorStatus).toLowerCase());
  });
  const measures =
    spec.dataset === 'onboarding'
      ? (['application_count'] as QuerySpec['measures'])
      : spec.measures.filter((measure) => isAdditiveMeasure(measure));
  return {
    dataset: spec.dataset,
    dimensions: spec.dimensions,
    measures: measures.length > 0 ? measures : spec.measures,
    filters,
    ...(spec.dateField ? { dateField: spec.dateField } : {}),
  };
}

const FIELD_LABEL: Record<string, string> = {
  segment: 'segment',
  branch: 'branch',
  status: 'status',
  date: 'date',
  channel: 'channel',
  city: 'city',
  customer: 'customer',
  customer_number: 'customer number',
  amount: 'amount',
  txn_type: 'transaction type',
  rejection_reason: 'rejection reason',
  region: 'region',
  weekday: 'weekday',
};

const OP_LABEL: Record<string, string> = {
  eq: 'is',
  in: 'is one of',
  nin: 'is not',
  gte: 'is on or after',
  lte: 'is on or before',
  gt: 'is after',
  lt: 'is before',
};

export function plainFilter(filter: { field: string; op: string; value: unknown }): string {
  const raw = Array.isArray(filter.value) ? filter.value : [filter.value];
  const value = raw.map((item) => readableFilterValue(filter.field, item)).join(' and ');
  if (filter.field === 'amount') {
    const relation =
      filter.op === 'lt' || filter.op === 'lte'
        ? 'at most'
        : filter.op === 'gt' || filter.op === 'gte'
          ? 'at least'
          : 'of';
    return `amount ${relation} ${value}`;
  }
  return `${FIELD_LABEL[filter.field] ?? filter.field} ${OP_LABEL[filter.op] ?? filter.op} ${value}`;
}

const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];

export function readableFilterValue(field: string, value: unknown): string {
  if (field === 'weekday') {
    const index = Number(value);
    if (Number.isInteger(index) && index >= 0 && index <= 6)
      return WEEKDAYS[index] ?? String(value);
  }
  return String(value);
}

export function describeSharePopulation(spec: QuerySpec): string {
  const filters = shareDenominatorSpec(spec).filters;
  if (filters.length === 0) {
    if (spec.dataset === 'customers') return 'all customers in the dataset';
    if (spec.dataset === 'onboarding') return 'all onboarding applications in the dataset';
    if (spec.dataset === 'transactions') return 'all transactions in the dataset';
    return 'all matching records in the dataset';
  }
  const noun =
    spec.dataset === 'customers'
      ? 'customers'
      : spec.dataset === 'onboarding'
        ? 'applications'
        : spec.dataset === 'transactions'
          ? 'transactions'
          : 'records';
  const adjectives: string[] = [];
  const places: string[] = [];
  for (const filter of filters) {
    const raw = Array.isArray(filter.value) ? filter.value : [filter.value];
    const value = raw.map((item) => readableFilterValue(filter.field, item)).join(' and ');
    if (filter.field === 'segment' || filter.field === 'status') adjectives.push(value);
    else if (filter.field === 'branch') places.push(`at ${value}`);
    else if (filter.field === 'city' || filter.field === 'region') places.push(`in ${value}`);
    else if (filter.field === 'channel') places.push(`through the ${value} channel`);
    else if (filter.field === 'date' && (filter.op === 'gte' || filter.op === 'gt')) {
      places.push(`from ${value}`);
    } else if (filter.field === 'date' && (filter.op === 'lte' || filter.op === 'lt')) {
      places.push(`through ${value}`);
    } else places.push(plainFilter(filter));
  }
  return [...adjectives, noun, ...places].join(' ').replace(/\s+/g, ' ').trim();
}
