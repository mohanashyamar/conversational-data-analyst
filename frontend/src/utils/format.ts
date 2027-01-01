import type { ValueFormat } from '@cda/shared';

export function formatCell(value: string | number | null, format: ValueFormat): string {
  if (value === null) return '—';
  if (format === 'currency' && typeof value === 'number') {
    return new Intl.NumberFormat('en-IN', {
      style: 'currency',
      currency: 'INR',
      maximumFractionDigits: 0,
    }).format(value);
  }
  if (format === 'percent' && typeof value === 'number') {
    return `${value.toFixed(1)}%`;
  }
  if (format === 'number' && typeof value === 'number') {
    return new Intl.NumberFormat('en-IN').format(value);
  }
  if (format === 'date' && typeof value === 'string') {
    return value;
  }
  if (format === 'month' && typeof value === 'string') {
    const match = /^(\d{4})-(\d{2})$/.exec(value);
    if (!match?.[1] || !match[2]) return value;
    const date = new Date(Date.UTC(Number(match[1]), Number(match[2]) - 1, 1));
    return date.toLocaleString('en-IN', { month: 'short', year: 'numeric', timeZone: 'UTC' });
  }
  return String(value);
}

export function formatChartValue(value: number, format: 'number' | 'currency' | 'percent'): string {
  return formatCell(value, format);
}
