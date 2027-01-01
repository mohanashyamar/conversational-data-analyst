export type CustomerSegment = 'Retail' | 'SME' | 'Corporate';
export type ApplicationStatus = 'approved' | 'rejected' | 'pending';
export type CustomerStatus = 'Active' | 'Dormant' | 'Closed';
export type TransactionChannel = 'branch' | 'mobile' | 'online' | 'atm';
export type TransactionType = 'credit' | 'debit' | 'transfer';

export type PresentationKind = 'text' | 'table' | 'kpi' | 'bar' | 'line';
export type ValueFormat = 'text' | 'number' | 'currency' | 'percent' | 'date' | 'month';

export type DatasetId = 'onboarding' | 'transactions' | 'customers' | 'branches';

export type DimensionId =
  | 'month'
  | 'quarter'
  | 'year'
  | 'segment'
  | 'branch'
  | 'status'
  | 'customer'
  | 'channel'
  | 'city'
  | 'rejection_reason';

export type TimeGrain = 'month' | 'quarter' | 'year';

export type MeasureId =
  | 'application_count'
  | 'approved_count'
  | 'rejected_count'
  | 'pending_count'
  | 'rejection_rate'
  | 'approval_rate'
  | 'transaction_count'
  | 'transaction_value'
  | 'avg_transaction_value'
  | 'customer_count';

export type FilterField = 'segment' | 'branch' | 'status' | 'date' | 'channel' | 'city';
export type FilterOp = 'eq' | 'in' | 'gte' | 'lte';

export interface QueryFilter {
  field: FilterField;
  op: FilterOp;
  value: string | number | Array<string | number>;
}

export interface QuerySpec {
  dataset: DatasetId;
  dimensions: DimensionId[];
  measures: MeasureId[];
  filters: QueryFilter[];
  orderBy?: {
    measure?: MeasureId;
    dimension?: DimensionId;
    direction: 'asc' | 'desc';
  };
  limit?: number;
}

export interface ApiMeta {
  requestId: string;
  cached?: boolean;
}

export interface ApiSuccess<T> {
  success: true;
  data: T;
  meta: ApiMeta;
}

export interface ApiErrorBody {
  code: string;
  message: string;
  details?: unknown;
}

export interface ApiFailure {
  success: false;
  error: ApiErrorBody;
  meta: ApiMeta;
}

export type ApiResponse<T> = ApiSuccess<T> | ApiFailure;

export interface AskRequest {
  question: string;
}

export interface KpiItem {
  id: string;
  label: string;
  value: string;
  hint?: string;
}

export interface ChartSeries {
  key: string;
  label: string;
}

export interface ChartSpec {
  kind: 'bar' | 'line';
  xKey: string;
  xLabel: string;
  yLabel: string;
  valueFormat: Exclude<ValueFormat, 'text' | 'date' | 'month'>;
  series: ChartSeries[];
  data: Array<Record<string, string | number>>;
}

export interface TableColumn {
  key: string;
  label: string;
  format: ValueFormat;
}

export interface TableSpec {
  columns: TableColumn[];
  rows: Array<Record<string, string | number | null>>;
}

export interface QueryExplanation {
  tables: string[];
  templateId: string;
  templateLabel: string;
  rowCount: number;
  filters: string[];
  confidence: number;
  interpretation: string;
  sqlPreview: string;
}

export type AnswerStatus = 'answered' | 'unsupported' | 'unsafe' | 'clarify';

export interface ClarificationCandidate {
  question: string;
  label: string;
  templateId?: string;
}

export interface AnalystAnswer {
  status: AnswerStatus;
  question: string;
  answerText: string;
  presentations: PresentationKind[];
  defaultPresentation: PresentationKind;
  kpis?: KpiItem[];
  table?: TableSpec;
  chart?: ChartSpec;
  explanation: QueryExplanation;
  suggestions: string[];
  assumptions?: string[];
  candidates?: ClarificationCandidate[];
  followUps?: string[];
}

export interface SuggestionItem {
  id: string;
  question: string;
  category: string;
}

export interface HealthPayload {
  status: 'ok' | 'degraded';
  database: 'ready' | 'missing';
  aiProvider: string;
}

export const EXAMPLE_QUESTIONS: SuggestionItem[] = [
  {
    id: 'monthly-segment',
    question: 'Show monthly onboarding applications by customer segment.',
    category: 'Onboarding',
  },
  {
    id: 'branch-rejection',
    question: 'Which branches have the highest rejection rate?',
    category: 'Risk',
  },
  {
    id: 'retail-sme',
    question: 'Compare retail and SME onboarding volumes.',
    category: 'Onboarding',
  },
  {
    id: 'top-customers',
    question: 'Show the top five customers by transaction value.',
    category: 'Transactions',
  },
  {
    id: 'approval-segment',
    question: 'What is the approval rate by customer segment?',
    category: 'Risk',
  },
  {
    id: 'monthly-txn',
    question: 'Show monthly transaction volume.',
    category: 'Transactions',
  },
  {
    id: 'customers-segment',
    question: 'How many customers are in each segment?',
    category: 'Customers',
  },
  {
    id: 'pending-branch',
    question: 'Which branches have the most pending applications?',
    category: 'Onboarding',
  },
  {
    id: 'quarterly-txn',
    question: 'Show quarterly transaction volume.',
    category: 'Transactions',
  },
  {
    id: 'avg-txn-segment',
    question: 'What is the average transaction value by segment?',
    category: 'Transactions',
  },
];
