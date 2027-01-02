import type { QuerySpec } from '@cda/shared';

export type ResultShape = 'scalar' | 'ranking' | 'grouped' | 'comparison' | 'list';

function rowsAreGrouped(rows: Array<Record<string, string | number | null>>): boolean {
  if (rows.length <= 1) return false;
  return Object.values(rows[0] ?? {}).some((value) => typeof value === 'string');
}

export function inferResultShape(question: string, spec: QuerySpec | null): ResultShape {
  const text = question.toLowerCase();
  if (spec?.intent === 'list') return 'list';
  if (spec && spec.dimensions.length > 0) {
    if (/\b(difference|compare|versus|vs|compared with|compared to)\b/.test(text)) {
      return 'comparison';
    }
    if (
      spec.orderBy ||
      spec.limit ||
      /\b(top|bottom|highest|lowest|most|fewest|rank)\b/.test(text)
    ) {
      return 'ranking';
    }
    return 'grouped';
  }
  if (/\b(difference|compare|versus|vs|compared with|compared to)\b/.test(text)) {
    return 'comparison';
  }
  if (/\b(top|bottom|highest|lowest|most|fewest|rank)\b/.test(text) || (spec?.limit ?? 0) > 0) {
    return 'ranking';
  }
  if (/\b(by|each|per|grouped)\b/.test(text)) return 'grouped';
  if (/\bhow many\b|\bcount\b|\bnumber of\b|\btotal\b/.test(text)) return 'scalar';
  return spec && spec.dimensions.length === 0 ? 'scalar' : 'grouped';
}

export function expectedResultShape(
  question: string,
  spec: QuerySpec | null,
  rows: Array<Record<string, string | number | null>>,
  declared?: ResultShape,
): ResultShape {
  if (spec?.intent === 'list' || declared === 'list') return 'list';
  if ((spec?.dimensions.length ?? 0) > 0 || rowsAreGrouped(rows)) {
    if (declared === 'comparison' || declared === 'ranking' || declared === 'grouped') {
      return declared;
    }
    return inferResultShape(question, spec) === 'scalar'
      ? 'grouped'
      : inferResultShape(question, spec);
  }
  if (declared === 'scalar' || declared === 'ranking' || declared === 'comparison') return declared;
  return inferResultShape(question, spec);
}

export function shapeMismatch(
  question: string,
  spec: QuerySpec | null,
  rows: Array<Record<string, string | number | null>>,
  declared?: ResultShape,
): string | null {
  const shape = expectedResultShape(question, spec, rows, declared);
  if (rows.length === 0) return null;
  if (shape === 'scalar' && rows.length > 1) {
    return 'The question asks for one total, but the result returned separate rows.';
  }
  if (shape === 'comparison' && rows.length === 1) {
    const numeric = Object.values(rows[0] ?? {}).filter((value) => typeof value === 'number');
    if (numeric.length < 2 && !/\bdifference\b/i.test(Object.keys(rows[0] ?? {}).join(' '))) {
      return 'The comparison did not return both sides.';
    }
  }
  if ((shape === 'grouped' || shape === 'ranking') && rows.length === 1 && !rowsAreGrouped(rows)) {
    const labels = Object.values(rows[0] ?? {}).filter((value) => typeof value === 'string');
    if (labels.length === 0 && (spec?.dimensions.length ?? 0) > 0) {
      return 'The grouped result did not include the grouping labels.';
    }
  }
  return null;
}

export function reshapeScalarCount(
  _question: string,
  _rows: Array<Record<string, string | number | null>>,
): Array<Record<string, string | number | null>> | null {
  return null;
}

export function comparisonDifference(
  question: string,
  rows: Array<Record<string, string | number | null>>,
): {
  left: number;
  right: number;
  difference: number;
  leftLabel: string;
  rightLabel: string;
} | null {
  if (!/\b(difference|compare|versus|vs|compared with|compared to)\b/i.test(question)) {
    return null;
  }
  if (rows.length < 2) {
    const row = rows[0];
    if (!row) return null;
    const numbers = Object.entries(row).filter((entry) => typeof entry[1] === 'number') as Array<
      [string, number]
    >;
    if (numbers.length < 2) return null;
    const left = numbers[0];
    const right = numbers[1];
    if (!left || !right) return null;
    return {
      left: left[1],
      right: right[1],
      difference: left[1] - right[1],
      leftLabel: left[0],
      rightLabel: right[0],
    };
  }
  const labelKey = Object.keys(rows[0] ?? {}).find((key) => typeof rows[0]?.[key] === 'string');
  const valueKey = Object.keys(rows[0] ?? {}).find((key) => typeof rows[0]?.[key] === 'number');
  if (!labelKey || !valueKey) return null;
  const first = rows[0];
  const second = rows[1];
  if (!first || !second) return null;
  const left = Number(first[valueKey] ?? 0);
  const right = Number(second[valueKey] ?? 0);
  return {
    left,
    right,
    difference: left - right,
    leftLabel: String(first[labelKey] ?? 'first'),
    rightLabel: String(second[labelKey] ?? 'second'),
  };
}
