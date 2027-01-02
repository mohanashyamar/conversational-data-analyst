export type ValueUnit = 'count' | 'currency' | 'percent' | 'ratio' | 'days' | 'text';

export interface DeclaredOutput {
  name: string;
  unit: ValueUnit;
}

const UNITS = new Set<ValueUnit>(['count', 'currency', 'percent', 'ratio', 'days', 'text']);

export function isValueUnit(value: unknown): value is ValueUnit {
  return typeof value === 'string' && UNITS.has(value as ValueUnit);
}

export function parseDeclaredOutputs(value: unknown): DeclaredOutput[] {
  if (!Array.isArray(value)) return [];
  const outputs: DeclaredOutput[] = [];
  for (const item of value) {
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    if (typeof record.name !== 'string' || !isValueUnit(record.unit)) continue;
    outputs.push({ name: record.name, unit: record.unit });
  }
  return outputs;
}

function tokens(name: string): string[] {
  return name
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function unitFromMeasure(measure: string): ValueUnit {
  if (measure === 'rejection_rate' || measure === 'approval_rate') return 'percent';
  if (measure.includes('value') || measure.includes('amount') || measure.startsWith('avg_')) {
    return 'currency';
  }
  if (measure.includes('count')) return 'count';
  return 'text';
}

export function inferUnitFromName(name: string): ValueUnit | null {
  const parts = tokens(name);
  if (parts.some((part) => ['day', 'days', 'duration'].includes(part))) return 'days';
  if (parts.some((part) => ['percent', 'percentage', 'pct'].includes(part))) return 'percent';
  if (parts.includes('ratio')) return 'ratio';
  if (parts.some((part) => ['rate', 'share'].includes(part))) return 'percent';
  if (
    parts.some((part) => ['value', 'amount', 'avg', 'average'].includes(part)) &&
    !parts.includes('count')
  ) {
    return 'currency';
  }
  if (
    parts.some((part) =>
      ['count', 'customers', 'transactions', 'applications', 'total'].includes(part),
    )
  ) {
    return 'count';
  }
  return null;
}

export function resolveColumnUnit(name: string, declared: DeclaredOutput[]): ValueUnit | null {
  const match = declared.find((item) => item.name === name);
  if (match) return match.unit;
  return inferUnitFromName(name);
}

export function toPercentPoints(value: number, unit: ValueUnit): number | null {
  if (unit === 'percent') return value;
  if (unit === 'ratio') return value * 100;
  return null;
}

export function numericColumnsNeedUnits(
  rows: Array<Record<string, string | number | null>>,
  declared: DeclaredOutput[],
): string[] {
  const first = rows[0];
  if (!first) return [];
  return Object.entries(first)
    .filter(([, value]) => typeof value === 'number')
    .map(([name]) => name)
    .filter((name) => resolveColumnUnit(name, declared) === null);
}
