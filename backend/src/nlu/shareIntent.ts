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

export function describeSharePopulation(spec: QuerySpec): string {
  const filters = spec.shareOf?.filters ?? [];
  if (filters.length === 0) {
    if (spec.dataset === 'customers') return 'all customers in the dataset';
    if (spec.dataset === 'onboarding') return 'all onboarding applications in the dataset';
    if (spec.dataset === 'transactions') return 'all transactions in the dataset';
    return 'all matching records in the dataset';
  }
  const parts = filters.map((filter) => {
    const value = Array.isArray(filter.value) ? filter.value.join(' and ') : String(filter.value);
    return `${filter.field} ${filter.op} ${value}`;
  });
  return parts.join(', ');
}
