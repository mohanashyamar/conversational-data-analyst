import type {
  AiProviderId,
  AnalystAnswer,
  ChartSpec,
  ClarificationCandidate,
  KpiItem,
  ListColumnId,
  MeasureId,
  PresentationKind,
  QuerySpec,
  TableColumn,
  TableSpec,
  ValueFormat,
} from '@cda/shared';
import { containsPlaceholder } from '../nlu/normalizeCompletion.js';
import type { CompiledQuery } from '../query/builder.js';
import type { QueryRow } from '../query/executor.js';
import {
  asNumber,
  formatCurrency,
  formatMonth,
  formatNumber,
  formatPercent,
  formatPeriod,
} from './format.js';
import { plainFilter, readableFilterValue } from '../nlu/shareIntent.js';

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
  quarter: 'Quarter',
  year: 'Year',
  segment: 'Segment',
  branch: 'Branch',
  status: 'Status',
  customer: 'Customer',
  customer_number: 'Customer number',
  channel: 'Channel',
  city: 'City',
  rejection_reason: 'Rejection reason',
  region: 'Region',
  weekday: 'Weekday',
};

const LIST_COLUMN_LABEL: Record<ListColumnId, string> = {
  customer_number: 'Customer number',
  full_name: 'Name',
  applicant_name: 'Applicant',
  application_number: 'Application number',
  transaction_ref: 'Transaction ref',
  segment: 'Segment',
  branch: 'Branch',
  city: 'City',
  region: 'Region',
  status: 'Status',
  onboarded_at: 'Onboarded',
  submitted_at: 'Submitted',
  decided_at: 'Decided',
  rejection_reason: 'Rejection reason',
  customer: 'Customer',
  amount: 'Amount',
  channel: 'Channel',
  txn_type: 'Type',
  occurred_at: 'Date',
  code: 'Code',
  name: 'Name',
};

const LIST_COLUMN_FORMAT: Record<ListColumnId, ValueFormat> = {
  customer_number: 'text',
  full_name: 'text',
  applicant_name: 'text',
  application_number: 'text',
  transaction_ref: 'text',
  segment: 'text',
  branch: 'text',
  city: 'text',
  region: 'text',
  status: 'text',
  onboarded_at: 'date',
  submitted_at: 'date',
  decided_at: 'date',
  rejection_reason: 'text',
  customer: 'text',
  amount: 'currency',
  channel: 'text',
  txn_type: 'text',
  occurred_at: 'date',
  code: 'text',
  name: 'text',
};

const DATASET_NOUN: Record<QuerySpec['dataset'], string> = {
  customers: 'customers',
  branches: 'branches',
  onboarding: 'applications',
  transactions: 'transactions',
};

function naturalMetric(measure: MeasureId, value: string | number | null): string {
  const formatted = formatValue(value, MEASURE_FORMAT[measure]);
  const count = asNumber(value);
  if (measure === 'customer_count') {
    return `There ${count === 1 ? 'is' : 'are'} ${formatted} customer${count === 1 ? '' : 's'}`;
  }
  if (measure === 'transaction_count') {
    return `There ${count === 1 ? 'is' : 'are'} ${formatted} transaction${count === 1 ? '' : 's'}`;
  }
  if (measure === 'application_count') {
    return `There ${count === 1 ? 'is' : 'are'} ${formatted} application${count === 1 ? '' : 's'}`;
  }
  if (measure === 'rejected_count') {
    return `There ${count === 1 ? 'is' : 'are'} ${formatted} rejected application${count === 1 ? '' : 's'}`;
  }
  if (measure === 'approved_count') {
    return `There ${count === 1 ? 'is' : 'are'} ${formatted} approved application${count === 1 ? '' : 's'}`;
  }
  if (measure === 'pending_count') {
    return `There ${count === 1 ? 'is' : 'are'} ${formatted} pending application${count === 1 ? '' : 's'}`;
  }
  if (measure === 'transaction_value') return `The total value is ${formatted}`;
  if (measure === 'avg_transaction_value') return `The average value is ${formatted}`;
  if (measure === 'rejection_rate') return `The rejection rate is ${formatted}`;
  if (measure === 'approval_rate') return `The approval rate is ${formatted}`;
  return `${MEASURE_LABEL[measure]} is ${formatted}`;
}

export function plainInterpretation(spec: QuerySpec): string {
  const measure = spec.measures[0] ? MEASURE_LABEL[spec.measures[0]].toLowerCase() : 'records';
  const filters = spec.filters
    .filter((filter) => filter.field !== 'date')
    .map((filter) => {
      const raw = Array.isArray(filter.value) ? filter.value : [filter.value];
      const value = raw.map((item) => readableFilterValue(filter.field, item)).join(' and ');
      if (filter.field === 'txn_type') return `${value} transactions`;
      if (filter.field === 'channel') return `${value} channel`;
      return value;
    });
  const dateFrom = spec.filters.find((filter) => filter.field === 'date' && filter.op === 'gte');
  const dateTo = spec.filters.find((filter) => filter.field === 'date' && filter.op === 'lte');
  const period =
    dateFrom || dateTo
      ? `${String(dateFrom?.value ?? 'the start')} to ${String(dateTo?.value ?? 'the end')}`
      : 'all available dates';
  const grouping =
    spec.dimensions.length > 0
      ? `, grouped by ${spec.dimensions.map((dimension) => DIMENSION_LABEL[dimension]?.toLowerCase() ?? dimension).join(' and ')}`
      : '';
  const share = spec.shareOf
    ? spec.dimensions.length > 0
      ? ', as a share within each group'
      : ', as a share of the matching total'
    : '';
  const dateBasis =
    spec.dataset === 'onboarding'
      ? spec.dateField === 'decided'
        ? ', using decision dates'
        : ', using submission dates'
      : '';
  const subject =
    filters.length > 0
      ? filters.join(', ')
      : spec.dataset === 'onboarding'
        ? 'applications'
        : spec.dataset;
  return `Interpreted as: ${measure} for ${subject}, ${period}${dateBasis}${grouping}${share}`;
}

function formatValue(value: string | number | null, format: ValueFormat): string {
  if (value === null) return '—';
  if (format === 'currency') return formatCurrency(asNumber(value));
  if (format === 'percent') return formatPercent(asNumber(value));
  if (format === 'number') return formatNumber(asNumber(value));
  if (format === 'month' && typeof value === 'string') return formatMonth(value);
  return String(value);
}

function buildTable(spec: QuerySpec, rows: QueryRow[]): TableSpec {
  if (spec.intent === 'list') {
    return {
      columns: (spec.columns ?? []).map((column) => ({
        key: column,
        label: LIST_COLUMN_LABEL[column],
        format: LIST_COLUMN_FORMAT[column],
      })),
      rows,
    };
  }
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
  if (spec.intent === 'list') return undefined;
  if (rows.length === 0 || spec.measures.length === 0) return undefined;
  const primary = spec.measures[0];
  if (!primary) return undefined;
  const valueFormat = MEASURE_FORMAT[primary];
  if (valueFormat !== 'number' && valueFormat !== 'currency' && valueFormat !== 'percent') {
    return undefined;
  }

  if (
    spec.dimensions.length > 2 &&
    (primary === 'rejection_rate' ||
      primary === 'approval_rate' ||
      primary === 'avg_transaction_value')
  ) {
    return undefined;
  }

  const timeDim = (['month', 'quarter', 'year'] as const).find((dimension) =>
    spec.dimensions.includes(dimension),
  );
  const seriesDims = spec.dimensions.filter((dimension) => dimension !== timeDim);
  const seriesKeyFor = (row: QueryRow) =>
    seriesDims.map((dimension) => String(row[dimension] ?? 'Unknown')).join(' – ') || 'Total';

  if ((timeDim && seriesDims.length > 0) || spec.dimensions.length > 2) {
    const axis = timeDim ?? spec.dimensions[0] ?? 'label';
    const periods = [...new Set(rows.map((row) => String(row[axis] ?? '')))].sort();
    const seriesKeys = [
      ...new Set(
        rows.map((row) =>
          timeDim ? seriesKeyFor(row) : String(row[spec.dimensions[1] ?? ''] ?? 'Total'),
        ),
      ),
    ];
    const data = periods.map((period) => {
      const point: Record<string, string | number> = {
        [axis]: timeDim ? formatPeriod(period) : period,
      };
      for (const key of seriesKeys) {
        const match = rows.find((row) => {
          if (String(row[axis] ?? '') !== period) return false;
          if (timeDim) return seriesKeyFor(row) === key;
          return String(row[spec.dimensions[1] ?? ''] ?? 'Total') === key;
        });
        if (match && match[primary] !== null && match[primary] !== undefined) {
          point[key] = asNumber(match[primary]);
        }
      }
      return point;
    });
    return {
      kind: 'line',
      xKey: axis,
      xLabel: DIMENSION_LABEL[axis] ?? 'Category',
      yLabel: MEASURE_LABEL[primary],
      valueFormat,
      series: seriesKeys.map((key) => ({ key, label: key })),
      data,
    };
  }

  if (timeDim) {
    return {
      kind: 'line',
      xKey: timeDim,
      xLabel: DIMENSION_LABEL[timeDim] ?? 'Period',
      yLabel: MEASURE_LABEL[primary],
      valueFormat,
      series: spec.measures
        .filter((measure) => MEASURE_FORMAT[measure] === valueFormat)
        .map((measure) => ({ key: measure, label: MEASURE_LABEL[measure] })),
      data: rows.map((row) => {
        const point: Record<string, string | number> = {
          [timeDim]: formatPeriod(String(row[timeDim] ?? '')),
        };
        for (const measure of spec.measures) {
          if (MEASURE_FORMAT[measure] === valueFormat) {
            point[measure] = asNumber(row[measure]);
          }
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
  if (spec.intent === 'list') return [];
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
  return spec.filters.map((filter) => plainFilter(filter));
}

function buildAnswerText(
  question: string,
  spec: QuerySpec,
  rows: QueryRow[],
  totalCount?: number,
): string {
  if (spec.intent === 'list') {
    const noun = DATASET_NOUN[spec.dataset];
    const total = totalCount ?? rows.length;
    if (total === 0) {
      return `No matching ${noun} were found for “${question}”. Try removing a filter.`;
    }
    const offset = spec.offset ?? 0;
    const start = total === 0 ? 0 : offset + 1;
    const end = offset + rows.length;
    if (total <= rows.length && offset === 0) {
      return `Here ${total === 1 ? 'is' : 'are'} ${formatNumber(total)} ${
        total === 1 ? noun.replace(/s$/, '') : noun
      }. The table lists the matching records.`;
    }
    return `Showing ${formatNumber(start)}–${formatNumber(end)} of ${formatNumber(total)} ${noun}. The table is limited to ${spec.limit ?? 50} rows.`;
  }

  if (rows.length === 0) {
    return `No matching records were found for “${question}”. Try widening the date range or removing a filter.`;
  }

  const measure = spec.measures[0];
  if (!measure) {
    return `Returned ${rows.length} rows.`;
  }

  if (spec.dimensions.length === 0) {
    const row = rows[0];
    const parts = spec.measures.map((item) => naturalMetric(item, row?.[item] ?? null));
    return `${parts.join('. ')}.`;
  }

  if (
    spec.dataset === 'onboarding' &&
    (spec.dimensions.includes('month') ||
      spec.dimensions.includes('quarter') ||
      spec.dimensions.includes('year')) &&
    spec.dimensions.includes('segment')
  ) {
    const grain = spec.dimensions.includes('month')
      ? 'month'
      : spec.dimensions.includes('quarter')
        ? 'quarter'
        : 'year';
    const segments = [...new Set(rows.map((row) => String(row.segment ?? 'Unknown')))];
    const segmentText =
      segments.length === 1
        ? segments[0]
        : segments.length === 2
          ? `${segments[0]} and ${segments[1]}`
          : 'Retail, SME, and Corporate';
    return `Onboarding applications are broken out by customer segment across ${
      new Set(rows.map((row) => row[grain])).size
    } ${grain}s. Use the line chart to compare ${segmentText} trends.`;
  }

  if (measure === 'rejection_rate' && spec.dimensions.includes('branch')) {
    const direction = spec.orderBy?.direction === 'asc' ? 'lowest' : 'highest';
    const top = rows[0];
    return `${String(top?.branch ?? 'The leading branch')} has the ${direction} rejection rate at ${formatPercent(
      asNumber(top?.rejection_rate),
    )}, with ${formatNumber(asNumber(top?.rejected_count))} rejected applications. Rates are calculated on decided applications (approved + rejected).`;
  }

  if (spec.dimensions.includes('year') && spec.dimensions.includes('city')) {
    const parts = rows.map((row) => {
      const label = [row.segment, row.city, row.year]
        .filter((value) => value !== undefined && value !== null && String(value) !== '')
        .map(String)
        .join(' ');
      return `${label}: ${formatValue(row[measure] ?? null, MEASURE_FORMAT[measure])}`;
    });
    return `Comparison: ${parts.join(' · ')}.`;
  }

  if (
    spec.filters.some((filter) => filter.field === 'segment') &&
    spec.dimensions.includes('segment')
  ) {
    const parts = rows.map((row) => {
      const label = spec.dimensions
        .map((dimension) => String(row[dimension] ?? ''))
        .filter(Boolean)
        .join(' · ');
      return `${label}: ${formatValue(row[measure] ?? null, MEASURE_FORMAT[measure])}`;
    });
    return `Comparison: ${parts.join(' · ')}.`;
  }

  if (spec.dimensions.includes('customer')) {
    const direction = spec.orderBy?.direction === 'asc' ? 'asc' : 'desc';
    const ranked = [...rows].sort((left, right) =>
      direction === 'asc'
        ? asNumber(left[measure]) - asNumber(right[measure])
        : asNumber(right[measure]) - asNumber(left[measure]),
    );
    const top = ranked[0];
    const count = top?.transaction_count;
    const countText =
      count === undefined || count === null
        ? ''
        : ` across ${formatNumber(asNumber(count))} transactions`;
    const rankWord = direction === 'asc' ? 'lowest' : 'highest';
    return `${String(top?.customer ?? 'The top customer')} has the ${rankWord} ${MEASURE_LABEL[measure].toLowerCase()} at ${formatValue(
      top?.[measure] ?? null,
      MEASURE_FORMAT[measure],
    )}${countText}. The table lists ${rows.length} customers.`;
  }

  if (
    spec.dimensions.includes('segment') &&
    spec.dimensions.includes('year') &&
    measure === 'customer_count'
  ) {
    const years = [...new Set(rows.map((row) => String(row.year ?? '')))].sort();
    const latest = years[years.length - 1];
    const previous = years[years.length - 2];
    if (latest && previous) {
      const growth = [...new Set(rows.map((row) => String(row.segment ?? '')))].map((segment) => {
        const before = asNumber(
          rows.find((row) => row.segment === segment && String(row.year) === previous)
            ?.customer_count,
        );
        const after = asNumber(
          rows.find((row) => row.segment === segment && String(row.year) === latest)
            ?.customer_count,
        );
        const pct = before === 0 ? 0 : ((after - before) / before) * 100;
        return { segment, before, after, pct };
      });
      const fastest = [...growth].sort((a, b) => b.pct - a.pct)[0];
      if (fastest) {
        return `${fastest.segment} grew fastest, from ${formatNumber(fastest.before)} customers in ${previous} to ${formatNumber(
          fastest.after,
        )} in ${latest} (${fastest.pct >= 0 ? '+' : ''}${fastest.pct.toFixed(2)}%).`;
      }
    }
  }

  const timeDim = (['month', 'quarter', 'year'] as const).find((dimension) =>
    spec.dimensions.includes(dimension),
  );
  if (timeDim) {
    const peak = [...rows].sort((a, b) => asNumber(b[measure]) - asNumber(a[measure]))[0];
    const raw = peak?.[timeDim];
    const peakLabel = typeof raw === 'string' ? formatPeriod(raw) : String(raw ?? 'A period');
    return `${peakLabel} is the peak period for ${MEASURE_LABEL[measure].toLowerCase()} at ${formatValue(
      peak?.[measure] ?? null,
      MEASURE_FORMAT[measure],
    )}. The chart covers ${new Set(rows.map((row) => row[timeDim])).size} ${timeDim}s.`;
  }

  const direction = spec.orderBy?.direction === 'asc' ? 'asc' : 'desc';
  const ranked = [...rows].sort((left, right) =>
    direction === 'asc'
      ? asNumber(left[measure]) - asNumber(right[measure])
      : asNumber(right[measure]) - asNumber(left[measure]),
  );
  const leader = ranked[0];
  if (leader && spec.dimensions.length > 0) {
    const label = spec.dimensions
      .map((dimension) => String(leader[dimension] ?? ''))
      .filter(Boolean)
      .join(' · ');
    const rankWord = direction === 'asc' ? 'lowest' : 'highest';
    const measureText =
      measure === 'customer_count'
        ? direction === 'asc'
          ? 'fewest customers'
          : 'most customers'
        : `${rankWord} ${MEASURE_LABEL[measure].toLowerCase()}`;
    return `${label} has the ${measureText} at ${formatValue(
      leader[measure] ?? null,
      MEASURE_FORMAT[measure],
    )}. ${rows.length} ${rows.length === 1 ? 'row is' : 'rows are'} included.`;
  }

  return `Returned ${rows.length} rows for “${question}”.`;
}

function collectResultNumbers(
  rows: QueryRow[],
  totalCount: number | undefined,
  spec: QuerySpec,
): Set<string> {
  const values = new Set<string>();
  const add = (value: string | number | null | undefined) => {
    if (value === null || value === undefined) return;
    if (typeof value === 'number' && Number.isFinite(value)) {
      values.add(String(value));
      values.add(String(Math.round(value)));
      values.add(value.toFixed(1));
      values.add(value.toFixed(2));
      values.add(formatNumber(value));
      values.add(formatNumber(Math.round(value)));
      values.add(formatPercent(value).replace('%', ''));
      values.add(formatCurrency(value).replace(/[₹,\s]/g, ''));
    } else {
      values.add(String(value));
    }
  };
  for (const row of rows) {
    for (const value of Object.values(row)) add(value);
  }
  add(rows.length);
  if (totalCount !== undefined) add(totalCount);
  if (spec.limit !== undefined) add(spec.limit);
  if (spec.dimensions.includes('segment') && spec.dimensions.includes('year')) {
    const years = [...new Set(rows.map((row) => String(row.year ?? '')))].sort();
    const latest = years[years.length - 1];
    const previous = years[years.length - 2];
    if (latest && previous) {
      for (const segment of new Set(rows.map((row) => String(row.segment ?? '')))) {
        const before = asNumber(
          rows.find((row) => row.segment === segment && String(row.year) === previous)
            ?.customer_count,
        );
        const after = asNumber(
          rows.find((row) => row.segment === segment && String(row.year) === latest)
            ?.customer_count,
        );
        if (before > 0) {
          add(Number((((after - before) / before) * 100).toFixed(1)));
          add(Number((((after - before) / before) * 100).toFixed(2)));
        }
      }
    }
  }
  return values;
}

export function numbersInText(text: string): string[] {
  return [...text.matchAll(/\d[\d,]*\.?\d*/g)].map((match) => match[0] ?? '');
}

export function answerNumbersMatchResults(
  text: string,
  rows: QueryRow[],
  spec: QuerySpec,
  totalCount?: number,
): boolean {
  const allowed = collectResultNumbers(rows, totalCount, spec);
  return numbersInText(text).every((token) => {
    const compact = token.replace(/,/g, '');
    return allowed.has(token) || allowed.has(compact) || allowed.has(formatNumber(Number(compact)));
  });
}

function templatedAnswer(spec: QuerySpec, rows: QueryRow[], totalCount?: number): string {
  if (spec.intent === 'list') {
    return `Showing ${rows.length} of ${totalCount ?? rows.length} records.`;
  }
  const measure = spec.measures[0];
  const row = rows[0];
  if (!measure || !row) return `Returned ${rows.length} rows.`;
  if (spec.dimensions.length === 0) {
    return spec.measures
      .map(
        (item) =>
          `${MEASURE_LABEL[item]} is ${formatValue(row[item] ?? null, MEASURE_FORMAT[item])}`,
      )
      .join('. ');
  }
  const dimension = spec.dimensions[0];
  return `${String(row[dimension ?? ''] ?? 'The first row')} is ${formatValue(
    row[measure] ?? null,
    MEASURE_FORMAT[measure],
  )}. ${rows.length} rows are included.`;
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
  if (
    chart?.kind === 'bar' &&
    (spec.dimensions.includes('month') ||
      spec.dimensions.includes('quarter') ||
      spec.dimensions.includes('year'))
  ) {
    presentations.push('line');
  }

  let defaultPresentation: PresentationKind = 'table';
  if (spec.intent === 'list') {
    defaultPresentation = 'table';
  } else if (kpis.length > 0 && spec.dimensions.length <= 1 && spec.dimensions[0] !== 'customer') {
    defaultPresentation = 'kpi';
  } else if (chart?.kind === 'line') {
    defaultPresentation = 'line';
  } else if (chart?.kind === 'bar') {
    defaultPresentation = spec.dimensions.includes('customer') ? 'table' : 'bar';
  }

  return { presentations: [...new Set(presentations)], defaultPresentation };
}

function bindSqlPreview(sql: string, params: unknown[]): string {
  let index = 0;
  return sql.replace(/\?/g, () => {
    const value = params[index];
    index += 1;
    if (typeof value === 'number') return String(value);
    if (value === null || value === undefined) return 'NULL';
    return `'${String(value).replace(/'/g, "''")}'`;
  });
}

export function presentAnswer(args: {
  question: string;
  spec: QuerySpec;
  compiled: CompiledQuery;
  rows: QueryRow[];
  confidence: number;
  interpretation: string;
  templateId: string;
  assumptions?: string[];
  followUps?: string[];
  totalCount?: number;
  provider?: AiProviderId;
  providerLabel?: string;
  interpretedAs?: string;
}): AnalystAnswer {
  const table = buildTable(args.spec, args.rows);
  const chart = pivotChart(args.spec, args.rows);
  const kpis = buildKpis(args.spec, args.rows);
  const { presentations, defaultPresentation } = choosePresentations(args.spec, kpis, chart);
  let answerText = buildAnswerText(args.question, args.spec, args.rows, args.totalCount);
  if (
    containsPlaceholder(answerText) ||
    containsPlaceholder(args.interpretation) ||
    !answerNumbersMatchResults(answerText, args.rows, args.spec, args.totalCount)
  ) {
    answerText = templatedAnswer(args.spec, args.rows, args.totalCount);
  }

  const answer: AnalystAnswer = {
    status: 'answered',
    question: args.question,
    answerText,
    spec: args.spec,
    presentations,
    defaultPresentation,
    explanation: {
      tables: args.compiled.tables,
      templateId: args.templateId,
      templateLabel: args.compiled.templateLabel,
      rowCount: args.rows.length,
      ...(args.totalCount !== undefined ? { totalCount: args.totalCount } : {}),
      filters: describeFilters(args.spec),
      confidence: args.confidence,
      interpretation:
        containsPlaceholder(args.interpretation) ||
        /\b(chain of thought|wait, let me|<think>)\b/i.test(args.interpretation)
          ? 'Mapped the question to an allow-listed query and answered from the executed rows.'
          : args.interpretation,
      sqlPreview: bindSqlPreview(args.compiled.sql, args.compiled.params),
    },
    suggestions: args.followUps ?? [],
  };

  if (kpis.length > 0) answer.kpis = kpis;
  answer.table = table;
  if (chart) answer.chart = chart;
  if (args.assumptions && args.assumptions.length > 0) answer.assumptions = args.assumptions;
  if (args.followUps && args.followUps.length > 0) answer.followUps = args.followUps;
  if (args.provider) answer.provider = args.provider;
  if (args.providerLabel) answer.providerLabel = args.providerLabel;
  answer.resultRows = args.rows.slice(0, 10);
  answer.interpretedAs = args.interpretedAs ?? plainInterpretation(args.spec);
  delete answer.querySummary;
  answer.evidence = args.assumptions?.some((item) => item.startsWith('Used a default'))
    ? 'assumed a default'
    : 'clear';
  answer.explanation.evidence = answer.evidence;
  answer.explanation.metricDefinition = args.spec.measures
    .map((measure) => MEASURE_LABEL[measure])
    .join(', ');
  return answer;
}

export function presentNonQuery(args: {
  question: string;
  status: 'unsupported' | 'unsafe' | 'clarify' | 'chat';
  message: string;
  suggestions: string[];
  confidence: number;
  candidates?: ClarificationCandidate[];
  provider?: AiProviderId;
  providerLabel?: string;
  interpretedAs?: string;
}): AnalystAnswer {
  const answer: AnalystAnswer = {
    status: args.status,
    question: args.question,
    answerText: args.message,
    interpretedAs: args.interpretedAs ?? `Interpreted as: ${args.status}, no query executed`,
    presentations: ['text'],
    defaultPresentation: 'text',
    explanation: {
      tables: [],
      templateId: 'none',
      templateLabel:
        args.status === 'clarify'
          ? 'Needs clarification'
          : args.status === 'chat'
            ? 'Conversation'
            : 'No query executed',
      rowCount: 0,
      filters: [],
      confidence: args.confidence,
      interpretation: args.message,
      sqlPreview: '',
    },
    suggestions: args.suggestions,
  };
  if (args.candidates && args.candidates.length > 0) answer.candidates = args.candidates;
  if (args.provider) answer.provider = args.provider;
  if (args.providerLabel) answer.providerLabel = args.providerLabel;
  return answer;
}
