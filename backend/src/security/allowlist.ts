import type { DatasetId, DimensionId, FilterField, ListColumnId, MeasureId } from '@cda/shared';

export const ALLOWED_TABLES = [
  'branches',
  'customers',
  'onboarding_applications',
  'transactions',
] as const;

export type AllowedTable = (typeof ALLOWED_TABLES)[number];

export const ALLOWED_COLUMNS: Record<AllowedTable, readonly string[]> = {
  branches: ['id', 'code', 'name', 'city', 'region'],
  customers: [
    'id',
    'customer_number',
    'full_name',
    'segment',
    'branch_id',
    'onboarded_at',
    'status',
  ],
  onboarding_applications: [
    'id',
    'application_number',
    'applicant_name',
    'segment',
    'branch_id',
    'submitted_at',
    'decided_at',
    'status',
    'rejection_reason',
  ],
  transactions: [
    'id',
    'transaction_ref',
    'customer_id',
    'branch_id',
    'amount',
    'currency',
    'txn_type',
    'channel',
    'occurred_at',
  ],
};

export const DATASET_TABLE: Record<DatasetId, AllowedTable> = {
  onboarding: 'onboarding_applications',
  transactions: 'transactions',
  customers: 'customers',
  branches: 'branches',
};

export const DATASET_DIMENSIONS: Record<DatasetId, readonly DimensionId[]> = {
  onboarding: [
    'month',
    'quarter',
    'year',
    'segment',
    'branch',
    'status',
    'city',
    'region',
    'rejection_reason',
    'weekday',
  ],
  transactions: [
    'month',
    'quarter',
    'year',
    'segment',
    'branch',
    'customer',
    'channel',
    'city',
    'region',
    'weekday',
  ],
  customers: [
    'segment',
    'branch',
    'status',
    'city',
    'region',
    'month',
    'quarter',
    'year',
    'weekday',
  ],
  branches: ['branch', 'city', 'region'],
};

export const DATASET_MEASURES: Record<DatasetId, readonly MeasureId[]> = {
  onboarding: [
    'application_count',
    'approved_count',
    'rejected_count',
    'pending_count',
    'rejection_rate',
    'approval_rate',
  ],
  transactions: [
    'transaction_count',
    'transaction_value',
    'avg_transaction_value',
    'customer_count',
  ],
  customers: ['customer_count'],
  branches: ['customer_count'],
};

export const DATASET_FILTERS: Record<DatasetId, readonly FilterField[]> = {
  onboarding: ['segment', 'branch', 'status', 'date', 'city', 'rejection_reason', 'region'],
  transactions: [
    'segment',
    'branch',
    'date',
    'channel',
    'city',
    'customer',
    'customer_number',
    'amount',
    'txn_type',
    'region',
    'status',
    'weekday',
  ],
  customers: [
    'segment',
    'branch',
    'status',
    'date',
    'city',
    'customer',
    'customer_number',
    'region',
  ],
  branches: ['city', 'branch', 'region'],
};

export const ALLOWED_TXN_TYPES = ['credit', 'debit', 'transfer'] as const;
export const ALLOWED_REJECTION_REASONS = [
  'Incomplete KYC',
  'Insufficient documents',
  'Failed identity verification',
  'Credit policy decline',
  'Duplicate application',
  'Address mismatch',
] as const;
export const ALLOWED_REGIONS = ['West', 'North', 'South', 'East'] as const;

export const DATASET_LIST_COLUMNS: Record<DatasetId, readonly ListColumnId[]> = {
  customers: [
    'customer_number',
    'full_name',
    'segment',
    'branch',
    'city',
    'status',
    'onboarded_at',
  ],
  branches: ['code', 'name', 'city', 'region'],
  onboarding: [
    'application_number',
    'applicant_name',
    'segment',
    'branch',
    'city',
    'submitted_at',
    'decided_at',
    'status',
    'rejection_reason',
  ],
  transactions: [
    'transaction_ref',
    'customer',
    'amount',
    'channel',
    'txn_type',
    'occurred_at',
    'branch',
    'city',
    'segment',
  ],
};

export const DEFAULT_LIST_COLUMNS: Record<DatasetId, readonly ListColumnId[]> = {
  customers: [
    'customer_number',
    'full_name',
    'segment',
    'branch',
    'city',
    'status',
    'onboarded_at',
  ],
  branches: ['code', 'name', 'city', 'region'],
  onboarding: [
    'application_number',
    'applicant_name',
    'segment',
    'branch',
    'submitted_at',
    'status',
    'rejection_reason',
  ],
  transactions: [
    'transaction_ref',
    'customer',
    'amount',
    'channel',
    'txn_type',
    'occurred_at',
    'branch',
  ],
};

export const ALLOWED_SEGMENTS = ['Retail', 'SME', 'Corporate'] as const;
export const ALLOWED_APP_STATUSES = ['approved', 'rejected', 'pending'] as const;
export const ALLOWED_CUSTOMER_STATUSES = ['Active', 'Dormant', 'Closed'] as const;
export const ALLOWED_CHANNELS = ['branch', 'mobile', 'online', 'atm'] as const;
export const ALLOWED_BRANCHES = [
  'Mumbai Fort',
  'Mumbai Andheri',
  'Delhi Connaught Place',
  'Bengaluru MG Road',
  'Hyderabad Banjara Hills',
  'Chennai T Nagar',
  'Pune FC Road',
  'Kolkata Park Street',
  'Ahmedabad CG Road',
  'Jaipur MI Road',
] as const;
export const ALLOWED_CITIES = [
  'Mumbai',
  'Delhi',
  'Bengaluru',
  'Hyderabad',
  'Chennai',
  'Pune',
  'Kolkata',
  'Ahmedabad',
  'Jaipur',
] as const;

export const MAX_LIMIT = 50;
export const MAX_AGGREGATE_LIMIT = 500;
export const DEFAULT_LIST_LIMIT = 50;
export const MAX_LIST_OFFSET = 5_000;
export const MAX_FILTER_VALUES = 12;

const FORBIDDEN_SQL =
  /\b(insert|update|delete|drop|alter|attach|detach|pragma|create|grant|vacuum|reindex|exec|execute)\b/i;

export function isAllowedTable(value: string): value is AllowedTable {
  return (ALLOWED_TABLES as readonly string[]).includes(value);
}

export function isAllowedColumn(table: AllowedTable, column: string): boolean {
  return ALLOWED_COLUMNS[table].includes(column);
}

export function assertSelectOnly(sql: string): void {
  const trimmed = sql.trim();
  if (!/^(select|with)\b/i.test(trimmed)) {
    throw new QuerySecurityError('Only SELECT statements may be executed.');
  }
  if (trimmed.includes(';') || trimmed.includes('--') || trimmed.includes('/*')) {
    throw new QuerySecurityError('Query text contains disallowed punctuation or comments.');
  }
  if (FORBIDDEN_SQL.test(trimmed)) {
    throw new QuerySecurityError('Query text contains a disallowed SQL keyword.');
  }
}

export class QuerySecurityError extends Error {
  readonly code = 'QUERY_REJECTED';

  constructor(message: string) {
    super(message);
    this.name = 'QuerySecurityError';
  }
}
