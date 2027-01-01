import type { DatasetId, DimensionId, MeasureId, QueryFilter, QuerySpec } from '@cda/shared';
import {
  DATASET_TABLE,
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
}

interface DatasetPlan {
  fromSql: string;
  alias: string;
  dateColumn: string | null;
  tables: string[];
}

const MEASURE_SQL: Record<MeasureId, string> = {
  application_count: 'COUNT(*)',
  approved_count: `SUM(CASE WHEN a.status = 'approved' THEN 1 ELSE 0 END)`,
  rejected_count: `SUM(CASE WHEN a.status = 'rejected' THEN 1 ELSE 0 END)`,
  pending_count: `SUM(CASE WHEN a.status = 'pending' THEN 1 ELSE 0 END)`,
  rejection_rate: `ROUND(100.0 * SUM(CASE WHEN a.status = 'rejected' THEN 1 ELSE 0 END) / NULLIF(SUM(CASE WHEN a.status IN ('approved', 'rejected') THEN 1 ELSE 0 END), 0), 2)`,
  approval_rate: `ROUND(100.0 * SUM(CASE WHEN a.status = 'approved' THEN 1 ELSE 0 END) / NULLIF(SUM(CASE WHEN a.status IN ('approved', 'rejected') THEN 1 ELSE 0 END), 0), 2)`,
  transaction_count: 'COUNT(*)',
  transaction_value: 'ROUND(SUM(t.amount), 2)',
  avg_transaction_value: 'ROUND(AVG(t.amount), 2)',
  customer_count: 'COUNT(*)',
};

function datasetPlan(dataset: DatasetId, spec: QuerySpec): DatasetPlan {
  const needsBranch =
    spec.dimensions.includes('branch') ||
    spec.dimensions.includes('city') ||
    spec.filters.some((filter) => filter.field === 'branch' || filter.field === 'city');
  const needsCustomer =
    dataset === 'transactions' &&
    (spec.dimensions.includes('segment') ||
      spec.dimensions.includes('customer') ||
      spec.filters.some((filter) => filter.field === 'segment'));

  if (dataset === 'onboarding') {
    return {
      fromSql: needsBranch
        ? 'onboarding_applications a JOIN branches b ON b.id = a.branch_id'
        : 'onboarding_applications a',
      alias: 'a',
      dateColumn: 'a.submitted_at',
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
      return dataset === 'customers' ? 'c.status' : 'a.status';
    case 'channel':
      return 't.channel';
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

  if (filter.op === 'gte' || filter.op === 'lte') {
    if (typeof filter.value !== 'string' && typeof filter.value !== 'number') {
      throw new QuerySecurityError('Range filters require a scalar value.');
    }
    params.push(filter.value);
    return `${column} ${filter.op === 'gte' ? '>=' : '<='} ?`;
  }

  const values = Array.isArray(filter.value) ? filter.value : [filter.value];
  if (values.length === 0) {
    throw new QuerySecurityError('IN filters require at least one value.');
  }
  for (const value of values) {
    params.push(value);
  }
  const placeholders = values.map(() => '?').join(', ');
  return `${column} IN (${placeholders})`;
}

function templateMeta(spec: QuerySpec): { templateId: string; templateLabel: string } {
  const dims = spec.dimensions.length > 0 ? spec.dimensions.join('+') : 'total';
  const measures = spec.measures.join('+');
  return {
    templateId: `${spec.dataset}:${measures}:by:${dims}`,
    templateLabel: `${spec.measures.join(', ')} on ${spec.dataset}${
      spec.dimensions.length > 0 ? ` grouped by ${spec.dimensions.join(', ')}` : ''
    }`,
  };
}

export function compileQuery(input: unknown): CompiledQuery {
  const spec = validateQuerySpec(input);
  const table = DATASET_TABLE[spec.dataset];
  if (!isAllowedTable(table)) {
    throw new QuerySecurityError(`Table "${table}" is not allow-listed.`);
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
    const expr = MEASURE_SQL[measure];
    if (!expr) {
      throw new QuerySecurityError(`Measure "${measure}" is not allow-listed.`);
    }
    selectParts.push(`${expr} AS ${measure}`);
  }

  const params: Array<string | number> = [];
  const whereParts = spec.filters.map((filter) =>
    compileFilter(spec.dataset, filter, plan.dateColumn, params),
  );

  if (spec.dimensions.includes('rejection_reason')) {
    whereParts.push(`a.status = 'rejected'`);
    whereParts.push('a.rejection_reason IS NOT NULL');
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
