import type { QuerySpec } from '@cda/shared';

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
