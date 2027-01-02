import { z } from 'zod';
import type { QuerySpec } from '@cda/shared';
import {
  ALLOWED_APP_STATUSES,
  ALLOWED_BRANCHES,
  ALLOWED_CHANNELS,
  ALLOWED_CITIES,
  ALLOWED_CUSTOMER_STATUSES,
  ALLOWED_REGIONS,
  ALLOWED_REJECTION_REASONS,
  ALLOWED_SEGMENTS,
  ALLOWED_TXN_TYPES,
  DATASET_DIMENSIONS,
  DATASET_FILTERS,
  DATASET_LIST_COLUMNS,
  DATASET_MEASURES,
  DEFAULT_LIST_COLUMNS,
  DEFAULT_LIST_LIMIT,
  MAX_FILTER_VALUES,
  MAX_AGGREGATE_LIMIT,
  MAX_LIMIT,
  MAX_LIST_OFFSET,
  QuerySecurityError,
} from '../security/allowlist.js';

const datasetSchema = z.enum(['onboarding', 'transactions', 'customers', 'branches']);
const dimensionSchema = z.enum([
  'month',
  'quarter',
  'year',
  'segment',
  'branch',
  'status',
  'customer',
  'channel',
  'city',
  'rejection_reason',
  'region',
  'weekday',
]);
const measureSchema = z.enum([
  'application_count',
  'approved_count',
  'rejected_count',
  'pending_count',
  'rejection_rate',
  'approval_rate',
  'transaction_count',
  'transaction_value',
  'avg_transaction_value',
  'customer_count',
]);
const filterFieldSchema = z.enum([
  'segment',
  'branch',
  'status',
  'date',
  'channel',
  'city',
  'customer',
  'customer_number',
  'amount',
  'txn_type',
  'rejection_reason',
  'region',
  'weekday',
]);
const filterOpSchema = z.enum(['eq', 'in', 'nin', 'gte', 'lte', 'gt', 'lt']);
const listColumnSchema = z.enum([
  'customer_number',
  'full_name',
  'applicant_name',
  'application_number',
  'transaction_ref',
  'segment',
  'branch',
  'city',
  'region',
  'status',
  'onboarded_at',
  'submitted_at',
  'decided_at',
  'rejection_reason',
  'customer',
  'amount',
  'channel',
  'txn_type',
  'occurred_at',
  'code',
  'name',
]);

const filterValueSchema = z.union([
  z.string().min(1).max(80),
  z.number().finite(),
  z
    .array(z.union([z.string().min(1).max(80), z.number().finite()]))
    .min(1)
    .max(MAX_FILTER_VALUES),
]);

export const querySpecSchema = z
  .object({
    dataset: datasetSchema,
    intent: z.enum(['aggregate', 'list']).optional(),
    dimensions: z.array(dimensionSchema).max(4),
    measures: z.array(measureSchema).max(6),
    columns: z.array(listColumnSchema).max(8).optional(),
    filters: z
      .array(
        z.object({
          field: filterFieldSchema,
          op: filterOpSchema,
          value: filterValueSchema,
        }),
      )
      .max(8),
    orderBy: z
      .object({
        measure: measureSchema.optional(),
        dimension: dimensionSchema.optional(),
        column: listColumnSchema.optional(),
        direction: z.enum(['asc', 'desc']),
      })
      .optional(),
    limit: z.number().int().min(1).max(MAX_AGGREGATE_LIMIT).optional(),
    offset: z.number().int().min(0).max(MAX_LIST_OFFSET).optional(),
    dateField: z.enum(['submitted', 'decided', 'onboarded', 'occurred']).optional(),
    shareOf: z
      .object({
        filters: z
          .array(
            z.object({
              field: filterFieldSchema,
              op: filterOpSchema,
              value: filterValueSchema,
            }),
          )
          .max(8),
      })
      .optional(),
    unhandledConstraints: z.array(z.string().min(1).max(200)).max(6).optional(),
  })
  .strip();

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

function asStringList(value: QuerySpec['filters'][number]['value']): string[] {
  if (Array.isArray(value)) {
    return value.map(String);
  }
  return [String(value)];
}

function assertAllowedValues(field: string, values: string[], allowed: readonly string[]): void {
  for (const value of values) {
    if (!allowed.includes(value)) {
      throw new QuerySecurityError(`Filter value "${value}" is not allowed for ${field}.`);
    }
  }
}

export function validateQuerySpec(input: unknown): QuerySpec {
  if (typeof input === 'object' && input !== null && 'dateField' in input) {
    const record = input as { dateField?: unknown };
    if (record.dateField === null || record.dateField === '') {
      const { dateField: _dateField, ...rest } = record;
      input = rest;
    }
  }
  const parsed = querySpecSchema.safeParse(input);
  if (!parsed.success) {
    const detail = parsed.error.issues
      .slice(0, 4)
      .map((issue) => `${issue.path.join('.') || 'spec'}: ${issue.message}`)
      .join('; ');
    throw new QuerySecurityError(`Query specification failed validation. ${detail}`);
  }

  const spec = parsed.data as QuerySpec;
  if (spec.unhandledConstraints && spec.unhandledConstraints.length > 0) {
    throw new QuerySecurityError(
      `The plan left constraints unhandled: ${spec.unhandledConstraints.join('; ')}`,
    );
  }
  if (spec.dataset === 'branches' && spec.measures.includes('customer_count')) {
    spec.dataset = 'customers';
  }
  const intent = spec.intent ?? 'aggregate';
  const allowedDimensions = DATASET_DIMENSIONS[spec.dataset];
  const allowedMeasures = DATASET_MEASURES[spec.dataset];
  const allowedFilters = DATASET_FILTERS[spec.dataset];
  const allowedColumns = DATASET_LIST_COLUMNS[spec.dataset];

  if (intent === 'list') {
    if (spec.measures.length > 0) {
      throw new QuerySecurityError('List queries cannot include aggregate measures.');
    }
    if (spec.dimensions.length > 0) {
      throw new QuerySecurityError('List queries cannot include grouping dimensions.');
    }
    const columns =
      spec.columns && spec.columns.length > 0
        ? spec.columns
        : [...DEFAULT_LIST_COLUMNS[spec.dataset]];
    if (columns.length === 0) {
      throw new QuerySecurityError('List queries require at least one allow-listed column.');
    }
    for (const column of columns) {
      if (!allowedColumns.includes(column)) {
        throw new QuerySecurityError(
          `Column "${column}" is not allowed on dataset "${spec.dataset}".`,
        );
      }
    }
    spec.intent = 'list';
    spec.columns = columns;
    spec.measures = [];
    spec.dimensions = [];
    if (spec.limit === undefined) spec.limit = DEFAULT_LIST_LIMIT;
    if (spec.limit > MAX_LIMIT) spec.limit = MAX_LIMIT;
    if (spec.offset === undefined) spec.offset = 0;
  } else {
    if (spec.measures.length < 1) {
      throw new QuerySecurityError('Aggregate queries require at least one measure.');
    }
    if (
      spec.limit !== undefined &&
      spec.limit <= MAX_LIMIT &&
      spec.dimensions.some((dimension) => dimension === 'month' || dimension === 'quarter')
    ) {
      delete spec.limit;
    }
    if (spec.columns && spec.columns.length > 0) {
      throw new QuerySecurityError('Aggregate queries cannot include list columns.');
    }
    if (spec.offset !== undefined && spec.offset !== 0) {
      throw new QuerySecurityError('Offset is only supported for list queries.');
    }
    for (const dimension of spec.dimensions) {
      if (!allowedDimensions.includes(dimension)) {
        throw new QuerySecurityError(
          `Dimension "${dimension}" is not allowed on dataset "${spec.dataset}".`,
        );
      }
    }

    for (const measure of spec.measures) {
      if (!allowedMeasures.includes(measure)) {
        throw new QuerySecurityError(
          `Measure "${measure}" is not allowed on dataset "${spec.dataset}".`,
        );
      }
    }
  }

  for (const filter of spec.filters) {
    if (!allowedFilters.includes(filter.field)) {
      throw new QuerySecurityError(
        `Filter "${filter.field}" is not allowed on dataset "${spec.dataset}".`,
      );
    }

    if (filter.field === 'date') {
      if (filter.op !== 'gte' && filter.op !== 'lte') {
        throw new QuerySecurityError('Date filters only support gte and lte.');
      }
      if (typeof filter.value !== 'string' || !ISO_DATE.test(filter.value)) {
        throw new QuerySecurityError('Date filters must use YYYY-MM-DD values.');
      }
      continue;
    }

    if (filter.field === 'weekday') {
      const values = asStringList(filter.value);
      if (values.some((value) => !['0', '1', '2', '3', '4', '5', '6'].includes(value))) {
        throw new QuerySecurityError('Weekday filters must use day numbers 0 through 6.');
      }
      continue;
    }

    if (filter.field === 'amount') {
      if (
        filter.op !== 'gte' &&
        filter.op !== 'lte' &&
        filter.op !== 'gt' &&
        filter.op !== 'lt' &&
        filter.op !== 'eq'
      ) {
        throw new QuerySecurityError('Amount filters support eq, gt, gte, lt, and lte.');
      }
      if (typeof filter.value !== 'number' || !Number.isFinite(filter.value) || filter.value < 0) {
        throw new QuerySecurityError('Amount filters must use a non-negative number.');
      }
      continue;
    }

    if (filter.op !== 'eq' && filter.op !== 'in' && filter.op !== 'nin') {
      throw new QuerySecurityError(`Filter "${filter.field}" only supports eq, in, and nin.`);
    }

    const values = asStringList(filter.value);
    if (filter.field === 'segment') assertAllowedValues('segment', values, ALLOWED_SEGMENTS);
    if (filter.field === 'channel') assertAllowedValues('channel', values, ALLOWED_CHANNELS);
    if (filter.field === 'branch') assertAllowedValues('branch', values, ALLOWED_BRANCHES);
    if (filter.field === 'city') assertAllowedValues('city', values, ALLOWED_CITIES);
    if (filter.field === 'status') {
      const allowed =
        spec.dataset === 'customers' || spec.dataset === 'transactions'
          ? ALLOWED_CUSTOMER_STATUSES
          : ALLOWED_APP_STATUSES;
      assertAllowedValues('status', values, allowed);
    }
    if (filter.field === 'txn_type') assertAllowedValues('txn_type', values, ALLOWED_TXN_TYPES);
    if (filter.field === 'rejection_reason') {
      assertAllowedValues('rejection_reason', values, ALLOWED_REJECTION_REASONS);
    }
    if (filter.field === 'region') assertAllowedValues('region', values, ALLOWED_REGIONS);
    if (filter.field === 'customer' || filter.field === 'customer_number') {
      for (const value of values) {
        if (value.length < 2 || value.length > 80 || /['";]|--|\/\*/.test(value)) {
          throw new QuerySecurityError(
            `Filter value "${value}" is not allowed for ${filter.field}.`,
          );
        }
      }
    }
  }

  if (spec.shareOf) {
    for (const filter of spec.shareOf.filters) {
      if (!allowedFilters.includes(filter.field) && filter.field !== 'date') {
        throw new QuerySecurityError(
          `Share filter "${filter.field}" is not allowed on dataset "${spec.dataset}".`,
        );
      }
    }
  }

  if (spec.orderBy?.measure && !spec.measures.includes(spec.orderBy.measure)) {
    throw new QuerySecurityError('orderBy.measure must be one of the selected measures.');
  }
  if (spec.orderBy?.dimension && !spec.dimensions.includes(spec.orderBy.dimension)) {
    throw new QuerySecurityError('orderBy.dimension must be one of the selected dimensions.');
  }
  if (spec.orderBy?.column && !(spec.columns ?? []).includes(spec.orderBy.column)) {
    throw new QuerySecurityError('orderBy.column must be one of the selected list columns.');
  }

  return spec;
}
