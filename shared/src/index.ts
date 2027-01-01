export type CustomerSegment = 'Retail' | 'SME' | 'Corporate';
export type ApplicationStatus = 'approved' | 'rejected' | 'pending';
export type CustomerStatus = 'Active' | 'Dormant' | 'Closed';
export type TransactionChannel = 'branch' | 'mobile' | 'online' | 'atm';
export type TransactionType = 'credit' | 'debit' | 'transfer';

export type PresentationKind = 'text' | 'table' | 'kpi' | 'bar' | 'line';
export type ValueFormat = 'text' | 'number' | 'currency' | 'percent' | 'date' | 'month';

export type DatasetId = 'onboarding' | 'transactions' | 'customers' | 'branches';

export type QueryIntent = 'aggregate' | 'list';

export type ListColumnId =
  | 'customer_number'
  | 'full_name'
  | 'applicant_name'
  | 'application_number'
  | 'transaction_ref'
  | 'segment'
  | 'branch'
  | 'city'
  | 'region'
  | 'status'
  | 'onboarded_at'
  | 'submitted_at'
  | 'decided_at'
  | 'rejection_reason'
  | 'customer'
  | 'amount'
  | 'channel'
  | 'txn_type'
  | 'occurred_at'
  | 'code'
  | 'name';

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
  | 'rejection_reason'
  | 'region'
  | 'weekday';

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

export type FilterField =
  | 'segment'
  | 'branch'
  | 'status'
  | 'date'
  | 'channel'
  | 'city'
  | 'customer'
  | 'customer_number'
  | 'amount'
  | 'txn_type'
  | 'rejection_reason'
  | 'region'
  | 'weekday';
export type FilterOp = 'eq' | 'in' | 'nin' | 'gte' | 'lte' | 'gt' | 'lt';
export type DateField = 'submitted' | 'decided' | 'onboarded' | 'occurred';

export interface QueryFilter {
  field: FilterField;
  op: FilterOp;
  value: string | number | Array<string | number>;
}

export interface QuerySpec {
  dataset: DatasetId;
  intent?: QueryIntent;
  dimensions: DimensionId[];
  measures: MeasureId[];
  columns?: ListColumnId[];
  filters: QueryFilter[];
  orderBy?: {
    measure?: MeasureId;
    dimension?: DimensionId;
    column?: ListColumnId;
    direction: 'asc' | 'desc';
  };
  limit?: number;
  offset?: number;
  dateField?: DateField;
  shareOf?: {
    filters: QueryFilter[];
  };
  unhandledConstraints?: string[];
}

export interface ConversationContext {
  dataset?: DatasetId;
  filters: QueryFilter[];
  measures: MeasureId[];
  dimensions?: DimensionId[];
  dateField?: DateField;
  period?: { from?: string; to?: string };
}

export interface ConversationTurn {
  question: string;
  answerText?: string;
  spec?: QuerySpec | null;
  context?: ConversationContext;
  resultRows?: Array<Record<string, string | number | null>>;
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
  history?: ConversationTurn[];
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
  totalCount?: number;
  filters: string[];
  confidence: number;
  interpretation: string;
  sqlPreview: string;
  evidence?: string;
  metricDefinition?: string;
}

export type AnswerStatus = 'answered' | 'unsupported' | 'unsafe' | 'clarify' | 'chat';

export type AiProviderId = 'mock' | 'groq' | 'gemini' | 'openrouter' | 'grok' | 'openai-compatible';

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
  provider?: AiProviderId;
  providerLabel?: string;
  spec?: QuerySpec | null;
  context?: ConversationContext;
  evidence?: string;
  backupWarning?: string;
  resultRows?: Array<Record<string, string | number | null>>;
  querySummary?: string;
  interpretedAs?: string;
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
  aiProviders?: string[];
  availableProviders?: string[];
  commit?: string;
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
  {
    id: 'customer-list',
    question: 'Show the customer list.',
    category: 'Customers',
  },
];
