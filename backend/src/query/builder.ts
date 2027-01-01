import type {
  DatasetId,
  DimensionId,
  ListColumnId,
  MeasureId,
  QueryFilter,
  QuerySpec,
} from '@cda/shared';
import {
  DATASET_TABLE,
  DEFAULT_LIST_LIMIT,
  QuerySecurityError,
  assertSelectOnly,
  isAllowedTable,
} from '../security/allowlist.js';
import { validateQuerySpec } from './validateSpec.js';

export interface CompiledQuery {
  sql: string;
  params: Array<string | number>;
  tables: string[];
  templateId: string;
  templateLabel: string;
  countSql?: string;
  countParams?: Array<string | number>;
}

interface DatasetPlan {
  fromSql: string;
  alias: string;
  dateColumn: string | null;
  tables: string[];
}

const MEASURE_SQL: Record<MeasureId, string> = {
  application_count: 'COUNT(*)',
  approved_count: `COALESCE(SUM(CASE WHEN a.status = 'approved' THEN 1 ELSE 0 END), 0)`,
  rejected_count: `COALESCE(SUM(CASE WHEN a.status = 'rejected' THEN 1 ELSE 0 END), 0)`,
  pending_count: `COALESCE(SUM(CASE WHEN a.status = 'pending' THEN 1 ELSE 0 END), 0)`,
  rejection_rate: `ROUND(100.0 * SUM(CASE WHEN a.status = 'rejected' THEN 1 ELSE 0 END) / NULLIF(SUM(CASE WHEN a.status IN ('approved', 'rejected') THEN 1 ELSE 0 END), 0), 2)`,
  approval_rate: `ROUND(100.0 * SUM(CASE WHEN a.status = 'approved' THEN 1 ELSE 0 END) / NULLIF(SUM(CASE WHEN a.status IN ('approved', 'rejected') THEN 1 ELSE 0 END), 0), 2)`,
  transaction_count: 'COUNT(*)',
  transaction_value: 'ROUND(SUM(t.amount), 2)',
  avg_transaction_value: 'ROUND(AVG(t.amount), 2)',
  customer_count: 'COUNT(*)',
};

function measureSql(dataset: DatasetId, measure: MeasureId): string {
  if (dataset === 'transactions' && measure === 'customer_count') {
    return 'COUNT(DISTINCT c.id)';
  }
  return MEASURE_SQL[measure];
}

function dateColumnFor(
  dataset: DatasetId,
  spec: QuerySpec,
  fallback: string | null,
): string | null {
  if (dataset === 'onboarding' && spec.dateField === 'decided') return 'a.decided_at';
  if (dataset === 'onboarding') return 'a.submitted_at';
  return fallback;
}

function datasetPlan(dataset: DatasetId, spec: QuerySpec): DatasetPlan {
  const needsBranch =
    spec.dimensions.includes('branch') ||
    spec.dimensions.includes('city') ||
    spec.dimensions.includes('region') ||
    spec.filters.some(
      (filter) => filter.field === 'branch' || filter.field === 'city' || filter.field === 'region',
    ) ||
    (spec.shareOf?.filters.some(
      (filter) => filter.field === 'branch' || filter.field === 'city' || filter.field === 'region',
    ) ??
      false);
  const needsCustomer =
    dataset === 'transactions' &&
    (spec.dimensions.includes('segment') ||
      spec.dimensions.includes('customer') ||
      spec.filters.some(
        (filter) =>
          filter.field === 'segment' ||
          filter.field === 'customer' ||
          filter.field === 'customer_number' ||
          filter.field === 'status',
      ) ||
      spec.measures.includes('customer_count'));

  if (dataset === 'onboarding') {
    return {
      fromSql: needsBranch
        ? 'onboarding_applications a JOIN branches b ON b.id = a.branch_id'
        : 'onboarding_applications a',
      alias: 'a',
      dateColumn: dateColumnFor('onboarding', spec, 'a.submitted_at'),
      tables: needsBranch ? ['onboarding_applications', 'branches'] : ['onboarding_applications'],
    };
  }

  if (dataset === 'transactions') {
    const joins: string[] = ['transactions t'];
    const tables = ['transactions'];
    if (needsCustomer) {
      joins.push('JOIN customers c ON c.id = t.customer_id');
      tables.push('customers');
    }
    if (needsBranch) {
      joins.push('JOIN branches b ON b.id = t.branch_id');
      tables.push('branches');
    }
    return {
      fromSql: joins.join(' '),
      alias: 't',
      dateColumn: 't.occurred_at',
      tables,
    };
  }

  if (dataset === 'customers') {
    return {
      fromSql: needsBranch ? 'customers c JOIN branches b ON b.id = c.branch_id' : 'customers c',
      alias: 'c',
      dateColumn: 'c.onboarded_at',
      tables: needsBranch ? ['customers', 'branches'] : ['customers'],
    };
  }

  return {
    fromSql: 'branches b',
    alias: 'b',
    dateColumn: null,
    tables: ['branches'],
  };
}

function dimensionSql(
  dataset: DatasetId,
  dimension: DimensionId,
  dateColumn: string | null,
): string {
  switch (dimension) {
    case 'month':
      if (!dateColumn) {
        throw new QuerySecurityError('Month bucketing is not available for this dataset.');
      }
      return `strftime('%Y-%m', ${dateColumn})`;
    case 'quarter':
      if (!dateColumn) {
        throw new QuerySecurityError('Quarter bucketing is not available for this dataset.');
      }
      return `(strftime('%Y', ${dateColumn}) || '-Q' || ((CAST(strftime('%m', ${dateColumn}) AS INTEGER) + 2) / 3))`;
    case 'year':
      if (!dateColumn) {
        throw new QuerySecurityError('Year bucketing is not available for this dataset.');
      }
      return `strftime('%Y', ${dateColumn})`;
    case 'segment':
      return dataset === 'transactions'
        ? 'c.segment'
        : dataset === 'customers'
          ? 'c.segment'
          : 'a.segment';
    case 'branch':
      return 'b.name';
    case 'city':
      return 'b.city';
    case 'status':
      return dataset === 'customers' ? 'c.status' : 'a.status';
    case 'customer':
      return 'c.full_name';
    case 'channel':
      return 't.channel';
    case 'rejection_reason':
      return 'a.rejection_reason';
    case 'region':
      return 'b.region';
    case 'weekday':
      if (!dateColumn) {
        throw new QuerySecurityError('Weekday grouping is not available for this dataset.');
      }
      return `CASE CAST(strftime('%w', ${dateColumn}) AS INTEGER) WHEN 0 THEN 'Sunday' WHEN 1 THEN 'Monday' WHEN 2 THEN 'Tuesday' WHEN 3 THEN 'Wednesday' WHEN 4 THEN 'Thursday' WHEN 5 THEN 'Friday' WHEN 6 THEN 'Saturday' END`;
    default: {
      const exhaustive: never = dimension;
      throw new QuerySecurityError(`Unsupported dimension: ${String(exhaustive)}`);
    }
  }
}

function filterColumn(
  dataset: DatasetId,
  field: QueryFilter['field'],
  dateColumn: string | null,
): string {
  switch (field) {
    case 'segment':
      return dataset === 'transactions'
        ? 'c.segment'
        : dataset === 'customers'
          ? 'c.segment'
          : 'a.segment';
    case 'branch':
      return 'b.name';
    case 'city':
      return 'b.city';
    case 'status':
      return dataset === 'customers' || dataset === 'transactions' ? 'c.status' : 'a.status';
    case 'channel':
      return 't.channel';
    case 'customer':
      return 'c.full_name';
    case 'customer_number':
      return 'c.customer_number';
    case 'amount':
      return 't.amount';
    case 'txn_type':
      return 't.txn_type';
    case 'rejection_reason':
      return 'a.rejection_reason';
    case 'region':
      return 'b.region';
    case 'weekday':
      if (!dateColumn) {
        throw new QuerySecurityError('Weekday filters are not available for this dataset.');
      }
      return `CAST(strftime('%w', ${dateColumn}) AS INTEGER)`;
    case 'date':
      if (!dateColumn) {
        throw new QuerySecurityError('Date filters are not available for this dataset.');
      }
      return dateColumn;
    default: {
      const exhaustive: never = field;
      throw new QuerySecurityError(`Unsupported filter: ${String(exhaustive)}`);
    }
  }
}

function compileFilter(
  dataset: DatasetId,
  filter: QueryFilter,
  dateColumn: string | null,
  params: Array<string | number>,
): string {
  const column = filterColumn(dataset, filter.field, dateColumn);

  if (filter.op === 'gte' || filter.op === 'lte' || filter.op === 'gt' || filter.op === 'lt') {
    if (typeof filter.value !== 'string' && typeof filter.value !== 'number') {
      throw new QuerySecurityError('Range filters require a scalar value.');
    }
    params.push(filter.value);
    const operator =
      filter.op === 'gte' ? '>=' : filter.op === 'lte' ? '<=' : filter.op === 'gt' ? '>' : '<';
    return `${column} ${operator} ?`;
  }

  const values = Array.isArray(filter.value) ? filter.value : [filter.value];
  if (values.length === 0) {
    throw new QuerySecurityError('IN filters require at least one value.');
  }
  for (const value of values) {
    params.push(value);
  }
  const placeholders = values.map(() => '?').join(', ');
  return `${column} ${filter.op === 'nin' ? 'NOT IN' : 'IN'} (${placeholders})`;
}

function templateMeta(spec: QuerySpec): { templateId: string; templateLabel: string } {
  if (spec.intent === 'list') {
    const columns = (spec.columns ?? []).join('+');
    return {
      templateId: `${spec.dataset}:list:${columns}`,
      templateLabel:
        spec.dataset === 'onboarding'
          ? 'Onboarding application list'
          : spec.dataset === 'transactions'
            ? 'Transaction list'
            : spec.dataset === 'branches'
              ? 'Branch list'
              : 'Customer list',
    };
  }
  const dims = spec.dimensions.length > 0 ? spec.dimensions.join('+') : 'total';
  const measures = spec.measures.join('+');
  return {
    templateId: `${spec.dataset}:${measures}:by:${dims}`,
    templateLabel: `${spec.measures.join(', ')} on ${spec.dataset}${
      spec.dimensions.length > 0 ? ` grouped by ${spec.dimensions.join(', ')}` : ''
    }`,
  };
}

function listColumnSql(dataset: DatasetId, column: ListColumnId): string {
  switch (column) {
    case 'customer_number':
      return 'c.customer_number';
    case 'full_name':
      return 'c.full_name';
    case 'applicant_name':
      return 'a.applicant_name';
    case 'application_number':
      return 'a.application_number';
    case 'transaction_ref':
      return 't.transaction_ref';
    case 'segment':
      return dataset === 'transactions'
        ? 'c.segment'
        : dataset === 'customers'
          ? 'c.segment'
          : 'a.segment';
    case 'branch':
      return 'b.name';
    case 'city':
      return 'b.city';
    case 'region':
      return 'b.region';
    case 'status':
      return dataset === 'customers' ? 'c.status' : 'a.status';
    case 'onboarded_at':
      return 'c.onboarded_at';
    case 'submitted_at':
      return 'a.submitted_at';
    case 'decided_at':
      return 'a.decided_at';
    case 'rejection_reason':
      return 'a.rejection_reason';
    case 'customer':
      return 'c.full_name';
    case 'amount':
      return 't.amount';
    case 'channel':
      return 't.channel';
    case 'txn_type':
      return 't.txn_type';
    case 'occurred_at':
      return 't.occurred_at';
    case 'code':
      return 'b.code';
    case 'name':
      return 'b.name';
    default: {
      const exhaustive: never = column;
      throw new QuerySecurityError(`Unsupported list column: ${String(exhaustive)}`);
    }
  }
}

function listPlan(dataset: DatasetId): DatasetPlan {
  if (dataset === 'onboarding') {
    return {
      fromSql: 'onboarding_applications a JOIN branches b ON b.id = a.branch_id',
      alias: 'a',
      dateColumn: 'a.submitted_at',
      tables: ['onboarding_applications', 'branches'],
    };
  }
  if (dataset === 'transactions') {
    return {
      fromSql:
        'transactions t JOIN customers c ON c.id = t.customer_id JOIN branches b ON b.id = t.branch_id',
      alias: 't',
      dateColumn: 't.occurred_at',
      tables: ['transactions', 'customers', 'branches'],
    };
  }
  if (dataset === 'customers') {
    return {
      fromSql: 'customers c JOIN branches b ON b.id = c.branch_id',
      alias: 'c',
      dateColumn: 'c.onboarded_at',
      tables: ['customers', 'branches'],
    };
  }
  return {
    fromSql: 'branches b',
    alias: 'b',
    dateColumn: null,
    tables: ['branches'],
  };
}

function defaultListOrder(dataset: DatasetId): { column: ListColumnId; direction: 'asc' | 'desc' } {
  if (dataset === 'customers') return { column: 'full_name', direction: 'asc' };
  if (dataset === 'branches') return { column: 'name', direction: 'asc' };
  if (dataset === 'onboarding') return { column: 'submitted_at', direction: 'desc' };
  return { column: 'occurred_at', direction: 'desc' };
}

function compileListQuery(spec: QuerySpec): CompiledQuery {
  const plan = listPlan(spec.dataset);
  for (const used of plan.tables) {
    if (!isAllowedTable(used)) {
      throw new QuerySecurityError(`Table "${used}" is not allow-listed.`);
    }
  }

  const columns = spec.columns ?? [];
  const selectParts = columns.map(
    (column) => `${listColumnSql(spec.dataset, column)} AS ${column}`,
  );
  const params: Array<string | number> = [];
  const whereParts = spec.filters.map((filter) =>
    compileFilter(spec.dataset, filter, plan.dateColumn, params),
  );

  let sql = `SELECT ${selectParts.join(', ')} FROM ${plan.fromSql}`;
  let countSql = `SELECT COUNT(*) AS n FROM ${plan.fromSql}`;
  if (whereParts.length > 0) {
    sql += ` WHERE ${whereParts.join(' AND ')}`;
    countSql += ` WHERE ${whereParts.join(' AND ')}`;
  }

  const fallbackOrder = defaultListOrder(spec.dataset);
  const orderColumn =
    spec.orderBy?.column ??
    (columns.includes(fallbackOrder.column) ? fallbackOrder.column : columns[0]);
  if (!orderColumn) {
    throw new QuerySecurityError('List queries require at least one allow-listed column.');
  }
  const orderDirection = spec.orderBy?.column
    ? spec.orderBy.direction
    : columns.includes(fallbackOrder.column)
      ? fallbackOrder.direction
      : 'asc';
  sql += ` ORDER BY ${listColumnSql(spec.dataset, orderColumn)} ${
    orderDirection === 'asc' ? 'ASC' : 'DESC'
  }`;

  const limit = spec.limit ?? DEFAULT_LIST_LIMIT;
  const offset = spec.offset ?? 0;
  params.push(limit, offset);
  sql += ' LIMIT ? OFFSET ?';

  assertSelectOnly(sql);
  assertSelectOnly(countSql);

  const meta = templateMeta(spec);
  return {
    sql,
    params,
    tables: plan.tables,
    templateId: meta.templateId,
    templateLabel: meta.templateLabel,
    countSql,
    countParams: params.slice(0, params.length - 2),
  };
}

export function compileQuery(input: unknown): CompiledQuery {
  const spec = validateQuerySpec(input);
  const table = DATASET_TABLE[spec.dataset];
  if (!isAllowedTable(table)) {
    throw new QuerySecurityError(`Table "${table}" is not allow-listed.`);
  }

  if (spec.intent === 'list') {
    return compileListQuery(spec);
  }

  const plan = datasetPlan(spec.dataset, spec);
  for (const used of plan.tables) {
    if (!isAllowedTable(used)) {
      throw new QuerySecurityError(`Table "${used}" is not allow-listed.`);
    }
  }

  const selectParts: string[] = [];
  const groupParts: string[] = [];

  for (const dimension of spec.dimensions) {
    const expr = dimensionSql(spec.dataset, dimension, plan.dateColumn);
    selectParts.push(`${expr} AS ${dimension}`);
    groupParts.push(expr);
  }

  if (spec.dimensions.includes('customer')) {
    selectParts.push('c.customer_number AS customer_number');
    groupParts.push('c.customer_number');
  }

  for (const measure of spec.measures) {
    const expr = measureSql(spec.dataset, measure);
    if (!expr) {
      throw new QuerySecurityError(`Measure "${measure}" is not allow-listed.`);
    }
    selectParts.push(`${expr} AS ${measure}`);
  }

  const params: Array<string | number> = [];
  const whereParts = spec.filters.map((filter) =>
    compileFilter(spec.dataset, filter, plan.dateColumn, params),
  );

  if (
    spec.dimensions.includes('rejection_reason') ||
    spec.filters.some((filter) => filter.field === 'rejection_reason')
  ) {
    whereParts.push(`a.status = 'rejected'`);
    whereParts.push('a.rejection_reason IS NOT NULL');
  }
  if (spec.dateField === 'decided') {
    whereParts.push('a.decided_at IS NOT NULL');
  }

  let sql = `SELECT ${selectParts.join(', ')} FROM ${plan.fromSql}`;
  if (whereParts.length > 0) {
    sql += ` WHERE ${whereParts.join(' AND ')}`;
  }
  if (groupParts.length > 0) {
    sql += ` GROUP BY ${groupParts.join(', ')}`;
  }

  if (spec.orderBy) {
    const orderExpr = spec.orderBy.measure ?? spec.orderBy.dimension;
    if (!orderExpr) {
      throw new QuerySecurityError('orderBy requires a measure or dimension.');
    }
    sql += ` ORDER BY ${orderExpr} ${spec.orderBy.direction === 'asc' ? 'ASC' : 'DESC'}`;
  } else if (spec.dimensions.includes('month')) {
    sql += ' ORDER BY month ASC';
  } else if (spec.dimensions.includes('quarter')) {
    sql += ' ORDER BY quarter ASC';
  } else if (spec.dimensions.includes('year')) {
    sql += ' ORDER BY year ASC';
  }

  if (spec.limit !== undefined) {
    params.push(spec.limit);
    sql += ' LIMIT ?';
  }

  assertSelectOnly(sql);

  const meta = templateMeta(spec);
  return {
    sql,
    params,
    tables: plan.tables,
    templateId: meta.templateId,
    templateLabel: meta.templateLabel,
  };
}
