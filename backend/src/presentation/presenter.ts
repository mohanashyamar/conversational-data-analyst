import type {
  AnalystAnswer,
  ChartSpec,
  KpiItem,
  MeasureId,
  PresentationKind,
  QuerySpec,
  TableColumn,
  TableSpec,
  ValueFormat,
} from '@cda/shared';
import type { CompiledQuery } from '../query/builder.js';
import type { QueryRow } from '../query/executor.js';
import { asNumber, formatCurrency, formatMonth, formatNumber, formatPercent } from './format.js';

const MEASURE_LABEL: Record<MeasureId, string> = {
  application_count: 'Applications',
  approved_count: 'Approved',
  rejected_count: 'Rejected',
  pending_count: 'Pending',
  rejection_rate: 'Rejection rate',
  approval_rate: 'Approval rate',
  transaction_count: 'Transactions',
  transaction_value: 'Transaction value',
  avg_transaction_value: 'Average transaction',
  customer_count: 'Customers',
};

const MEASURE_FORMAT: Record<MeasureId, ValueFormat> = {
  application_count: 'number',
  approved_count: 'number',
  rejected_count: 'number',
  pending_count: 'number',
  rejection_rate: 'percent',
  approval_rate: 'percent',
  transaction_count: 'number',
  transaction_value: 'currency',
  avg_transaction_value: 'currency',
  customer_count: 'number',
};

const DIMENSION_LABEL: Record<string, string> = {
  month: 'Month',
  segment: 'Segment',
  branch: 'Branch',
  status: 'Status',
  customer: 'Customer',
  customer_number: 'Customer number',
  channel: 'Channel',
  city: 'City',
  rejection_reason: 'Rejection reason',
};

function formatValue(value: string | number | null, format: ValueFormat): string {
  if (value === null) return '—';
  if (format === 'currency') return formatCurrency(asNumber(value));
  if (format === 'percent') return formatPercent(asNumber(value));
  if (format === 'number') return formatNumber(asNumber(value));
  if (format === 'month' && typeof value === 'string') return formatMonth(value);
  return String(value);
}

function buildTable(spec: QuerySpec, rows: QueryRow[]): TableSpec {
  const columns: TableColumn[] = [];
  for (const dimension of spec.dimensions) {
    columns.push({
      key: dimension,
      label: DIMENSION_LABEL[dimension] ?? dimension,
      format: dimension === 'month' ? 'month' : 'text',
    });
  }
  if (spec.dimensions.includes('customer')) {
    columns.push({ key: 'customer_number', label: 'Customer number', format: 'text' });
  }
  for (const measure of spec.measures) {
    columns.push({
      key: measure,
      label: MEASURE_LABEL[measure],
      format: MEASURE_FORMAT[measure],
    });
  }
  return { columns, rows };
}

function pivotChart(spec: QuerySpec, rows: QueryRow[]): ChartSpec | undefined {
  if (rows.length === 0 || spec.measures.length === 0) return undefined;
  const primary = spec.measures[0];
  if (!primary) return undefined;
  const valueFormat = MEASURE_FORMAT[primary];
  if (valueFormat !== 'number' && valueFormat !== 'currency' && valueFormat !== 'percent') {
    return undefined;
  }

  const hasMonth = spec.dimensions.includes('month');
  const seriesDim = spec.dimensions.find((dimension) => dimension !== 'month');

  if (hasMonth && seriesDim) {
    const months = [...new Set(rows.map((row) => String(row.month ?? '')))].sort();
    const seriesKeys = [...new Set(rows.map((row) => String(row[seriesDim] ?? 'Unknown')))];
    const data = months.map((month) => {
      const point: Record<string, string | number> = { month: formatMonth(month) };
      for (const key of seriesKeys) {
        const match = rows.find(
          (row) => String(row.month) === month && String(row[seriesDim] ?? 'Unknown') === key,
        );
        point[key] = asNumber(match?.[primary]);
      }
      return point;
    });
    return {
      kind: 'line',
      xKey: 'month',
      xLabel: 'Month',
      yLabel: MEASURE_LABEL[primary],
      valueFormat,
      series: seriesKeys.map((key) => ({ key, label: key })),
      data,
    };
  }

  if (hasMonth) {
    return {
      kind: 'line',
      xKey: 'month',
      xLabel: 'Month',
      yLabel: MEASURE_LABEL[primary],
      valueFormat,
      series: spec.measures.map((measure) => ({ key: measure, label: MEASURE_LABEL[measure] })),
      data: rows.map((row) => {
        const point: Record<string, string | number> = {
          month: formatMonth(String(row.month ?? '')),
        };
        for (const measure of spec.measures) {
          point[measure] = asNumber(row[measure]);
        }
        return point;
      }),
    };
  }

  const category = spec.dimensions[0] ?? 'label';
  return {
    kind: 'bar',
    xKey: category === 'customer' ? 'customer' : category,
    xLabel: DIMENSION_LABEL[category] ?? 'Category',
    yLabel: MEASURE_LABEL[primary],
    valueFormat,
    series: [{ key: primary, label: MEASURE_LABEL[primary] }],
    data: rows.map((row) => ({
      [category]: String(row[category] ?? 'Total'),
      [primary]: asNumber(row[primary]),
    })),
  };
}

function buildKpis(spec: QuerySpec, rows: QueryRow[]): KpiItem[] {
  if (rows.length === 1 && spec.dimensions.length === 0) {
    const row = rows[0];
    if (!row) return [];
    return spec.measures.map((measure) => ({
      id: measure,
      label: MEASURE_LABEL[measure],
      value: formatValue(row[measure] ?? null, MEASURE_FORMAT[measure]),
    }));
  }

  if (spec.dimensions.length === 1 && rows.length > 0 && rows.length <= 4) {
    const measure = spec.measures[0];
    const dimension = spec.dimensions[0];
    if (!measure || !dimension) return [];
    return rows.map((row, index) => ({
      id: `${dimension}-${index}`,
      label: String(row[dimension] ?? MEASURE_LABEL[measure]),
      value: formatValue(row[measure] ?? null, MEASURE_FORMAT[measure]),
      hint: MEASURE_LABEL[measure],
    }));
  }

  return [];
}

function describeFilters(spec: QuerySpec): string[] {
  return spec.filters.map((filter) => {
    const value = Array.isArray(filter.value) ? filter.value.join(', ') : String(filter.value);
    return `${filter.field} ${filter.op} ${value}`;
  });
}

function buildAnswerText(question: string, spec: QuerySpec, rows: QueryRow[]): string {
  if (rows.length === 0) {
    return `No matching records were found for “${question}”. Try widening the date range or removing a filter.`;
  }

  const measure = spec.measures[0];
  if (!measure) {
    return `Returned ${rows.length} rows.`;
  }

  if (spec.dimensions.length === 0) {
    const row = rows[0];
    const parts = spec.measures.map(
      (item) =>
        `${MEASURE_LABEL[item]} is ${formatValue(row?.[item] ?? null, MEASURE_FORMAT[item])}`,
    );
    return `${parts.join('. ')}.`;
  }

  if (spec.dimensions.includes('month') && spec.dimensions.includes('segment')) {
    return `Monthly onboarding applications are broken out by customer segment across ${
      new Set(rows.map((row) => row.month)).size
    } months. Use the line chart to compare Retail, SME, and Corporate trends.`;
  }

  if (measure === 'rejection_rate' && spec.dimensions.includes('branch')) {
    const top = rows[0];
    return `${String(top?.branch ?? 'The leading branch')} has the highest rejection rate at ${formatPercent(
      asNumber(top?.rejection_rate),
    )}. Rates are calculated on decided applications (approved + rejected).`;
  }

  if (
    spec.filters.some((filter) => filter.field === 'segment') &&
    spec.dimensions.includes('segment')
  ) {
    const parts = rows.map(
      (row) =>
        `${String(row.segment)}: ${formatValue(row[measure] ?? null, MEASURE_FORMAT[measure])}`,
    );
    return `Comparison: ${parts.join(' · ')}.`;
  }

  if (spec.dimensions.includes('customer')) {
    const top = rows[0];
    return `${String(top?.customer ?? 'The top customer')} leads with ${formatCurrency(
      asNumber(top?.transaction_value),
    )} across ${formatNumber(asNumber(top?.transaction_count))} transactions. The table lists the top ${rows.length} customers.`;
  }

  if (spec.dimensions.includes('month')) {
    const peak = [...rows].sort((a, b) => asNumber(b[measure]) - asNumber(a[measure]))[0];
    const peakLabel =
      typeof peak?.month === 'string' ? formatMonth(peak.month) : String(peak?.month ?? 'A month');
    return `${peakLabel} is the peak period for ${MEASURE_LABEL[measure].toLowerCase()} at ${formatValue(
      peak?.[measure] ?? null,
      MEASURE_FORMAT[measure],
    )}. The chart covers ${new Set(rows.map((row) => row.month)).size} months.`;
  }

  const leader = rows[0];
  const dimension = spec.dimensions[0];
  if (leader && dimension) {
    return `${String(leader[dimension])} ranks first for ${MEASURE_LABEL[measure].toLowerCase()} at ${formatValue(
      leader[measure] ?? null,
      MEASURE_FORMAT[measure],
    )}. ${rows.length} rows are included.`;
  }

  return `Returned ${rows.length} rows for “${question}”.`;
}

function choosePresentations(
  spec: QuerySpec,
  kpis: KpiItem[],
  chart: ChartSpec | undefined,
): {
  presentations: PresentationKind[];
  defaultPresentation: PresentationKind;
} {
  const presentations: PresentationKind[] = ['text', 'table'];
  if (kpis.length > 0) presentations.push('kpi');
  if (chart?.kind === 'bar') presentations.push('bar');
  if (chart?.kind === 'line') presentations.push('line');
  if (chart?.kind === 'line') presentations.push('bar');
  if (chart?.kind === 'bar' && spec.dimensions.includes('month')) presentations.push('line');

  let defaultPresentation: PresentationKind = 'table';
  if (kpis.length > 0 && spec.dimensions.length <= 1 && spec.dimensions[0] !== 'customer') {
    defaultPresentation = spec.dimensions.length === 0 ? 'kpi' : 'bar';
  } else if (chart?.kind === 'line') {
    defaultPresentation = 'line';
  } else if (chart?.kind === 'bar') {
    defaultPresentation = spec.dimensions.includes('customer') ? 'table' : 'bar';
  }

  return { presentations: [...new Set(presentations)], defaultPresentation };
}

export function presentAnswer(args: {
  question: string;
  spec: QuerySpec;
  compiled: CompiledQuery;
  rows: QueryRow[];
  confidence: number;
  interpretation: string;
  templateId: string;
}): AnalystAnswer {
  const table = buildTable(args.spec, args.rows);
  const chart = pivotChart(args.spec, args.rows);
  const kpis = buildKpis(args.spec, args.rows);
  const { presentations, defaultPresentation } = choosePresentations(args.spec, kpis, chart);

  const answer: AnalystAnswer = {
    status: 'answered',
    question: args.question,
    answerText: buildAnswerText(args.question, args.spec, args.rows),
    presentations,
    defaultPresentation,
    explanation: {
      tables: args.compiled.tables,
      templateId: args.templateId,
      templateLabel: args.compiled.templateLabel,
      rowCount: args.rows.length,
      filters: describeFilters(args.spec),
      confidence: args.confidence,
      interpretation: args.interpretation,
      sqlPreview: args.compiled.sql,
    },
    suggestions: [],
  };

  if (kpis.length > 0) answer.kpis = kpis;
  answer.table = table;
  if (chart) answer.chart = chart;
  return answer;
}

export function presentNonQuery(args: {
  question: string;
  status: 'unsupported' | 'unsafe';
  message: string;
  suggestions: string[];
  confidence: number;
}): AnalystAnswer {
  return {
    status: args.status,
    question: args.question,
    answerText: args.message,
    presentations: ['text'],
    defaultPresentation: 'text',
    explanation: {
      tables: [],
      templateId: 'none',
      templateLabel: 'No query executed',
      rowCount: 0,
      filters: [],
      confidence: args.confidence,
      interpretation: args.message,
      sqlPreview: '',
    },
    suggestions: args.suggestions,
  };
}
