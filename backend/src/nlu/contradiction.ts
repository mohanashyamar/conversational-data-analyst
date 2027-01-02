import type { QueryFilter, QuerySpec } from '@cda/shared';

function valuesOf(filter: QueryFilter): string[] {
  const raw = Array.isArray(filter.value) ? filter.value : [filter.value];
  return raw.map((value) => String(value).toLowerCase());
}

export function contradictoryFilters(spec: QuerySpec): string | null {
  const byField = new Map<string, QueryFilter[]>();
  for (const filter of spec.filters) {
    const list = byField.get(filter.field) ?? [];
    list.push(filter);
    byField.set(filter.field, list);
  }
  const statusValues = (byField.get('status') ?? [])
    .filter((filter) => filter.op === 'eq' || filter.op === 'in')
    .flatMap(valuesOf);
  const implied = spec.measures.includes('approved_count')
    ? 'approved'
    : spec.measures.includes('rejected_count')
      ? 'rejected'
      : spec.measures.includes('pending_count')
        ? 'pending'
        : null;
  if (implied && statusValues.some((value) => value !== implied)) {
    return 'The status filter and the requested count contradict each other.';
  }
  for (const [field, filters] of byField) {
    const required = filters
      .filter((filter) => filter.op === 'eq' || filter.op === 'in')
      .flatMap(valuesOf);
    const excluded = filters.filter((filter) => filter.op === 'nin').flatMap(valuesOf);
    if (required.some((value) => excluded.includes(value))) {
      return `The ${field.replaceAll('_', ' ')} filters contradict each other.`;
    }
    const equals = filters.filter((filter) => filter.op === 'eq').flatMap(valuesOf);
    if (new Set(equals).size > 1) {
      return `The ${field.replaceAll('_', ' ')} filters ask for two values at once.`;
    }
    const lower = filters.find((filter) => filter.op === 'gte' || filter.op === 'gt');
    const upper = filters.find((filter) => filter.op === 'lte' || filter.op === 'lt');
    if (lower && upper && Number(lower.value) > Number(upper.value)) {
      return `The ${field.replaceAll('_', ' ')} range cannot be satisfied.`;
    }
    if (
      lower &&
      upper &&
      Number(lower.value) === Number(upper.value) &&
      (lower.op === 'gt' || upper.op === 'lt')
    ) {
      return `The ${field.replaceAll('_', ' ')} range cannot be satisfied.`;
    }
  }
  return null;
}
