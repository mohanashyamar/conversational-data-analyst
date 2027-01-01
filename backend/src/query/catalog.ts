import type { QuerySpec } from '@cda/shared';

export interface QueryTemplate {
  id: string;
  label: string;
  spec: QuerySpec;
}

export const QUERY_TEMPLATES: Record<string, QueryTemplate> = {
  monthly_onboarding_by_segment: {
    id: 'monthly_onboarding_by_segment',
    label: 'Monthly onboarding applications by customer segment',
    spec: {
      dataset: 'onboarding',
      dimensions: ['month', 'segment'],
      measures: ['application_count'],
      filters: [],
      orderBy: { dimension: 'month', direction: 'asc' },
    },
  },
  rejection_rate_by_branch: {
    id: 'rejection_rate_by_branch',
    label: 'Rejection rate by branch',
    spec: {
      dataset: 'onboarding',
      dimensions: ['branch'],
      measures: ['rejection_rate', 'rejected_count', 'application_count'],
      filters: [],
      orderBy: { measure: 'rejection_rate', direction: 'desc' },
    },
  },
  compare_retail_sme_onboarding: {
    id: 'compare_retail_sme_onboarding',
    label: 'Retail vs SME onboarding volume',
    spec: {
      dataset: 'onboarding',
      dimensions: ['segment'],
      measures: ['application_count'],
      filters: [{ field: 'segment', op: 'in', value: ['Retail', 'SME'] }],
      orderBy: { measure: 'application_count', direction: 'desc' },
    },
  },
  top_customers_by_transaction_value: {
    id: 'top_customers_by_transaction_value',
    label: 'Top customers by transaction value',
    spec: {
      dataset: 'transactions',
      dimensions: ['customer'],
      measures: ['transaction_value', 'transaction_count'],
      filters: [],
      orderBy: { measure: 'transaction_value', direction: 'desc' },
      limit: 5,
    },
  },
  approval_rate_by_segment: {
    id: 'approval_rate_by_segment',
    label: 'Approval rate by customer segment',
    spec: {
      dataset: 'onboarding',
      dimensions: ['segment'],
      measures: ['approval_rate', 'application_count'],
      filters: [],
      orderBy: { measure: 'approval_rate', direction: 'desc' },
    },
  },
  monthly_transaction_volume: {
    id: 'monthly_transaction_volume',
    label: 'Monthly transaction volume',
    spec: {
      dataset: 'transactions',
      dimensions: ['month'],
      measures: ['transaction_value', 'transaction_count'],
      filters: [],
      orderBy: { dimension: 'month', direction: 'asc' },
    },
  },
  customers_by_segment: {
    id: 'customers_by_segment',
    label: 'Customer count by segment',
    spec: {
      dataset: 'customers',
      dimensions: ['segment'],
      measures: ['customer_count'],
      filters: [],
      orderBy: { measure: 'customer_count', direction: 'desc' },
    },
  },
  pending_by_branch: {
    id: 'pending_by_branch',
    label: 'Pending applications by branch',
    spec: {
      dataset: 'onboarding',
      dimensions: ['branch'],
      measures: ['pending_count'],
      filters: [],
      orderBy: { measure: 'pending_count', direction: 'desc' },
    },
  },
  onboarding_by_branch: {
    id: 'onboarding_by_branch',
    label: 'Onboarding applications by branch',
    spec: {
      dataset: 'onboarding',
      dimensions: ['branch'],
      measures: ['application_count'],
      filters: [],
      orderBy: { measure: 'application_count', direction: 'desc' },
    },
  },
  transaction_value_by_segment: {
    id: 'transaction_value_by_segment',
    label: 'Transaction value by customer segment',
    spec: {
      dataset: 'transactions',
      dimensions: ['segment'],
      measures: ['transaction_value', 'transaction_count'],
      filters: [],
      orderBy: { measure: 'transaction_value', direction: 'desc' },
    },
  },
  rejection_reasons: {
    id: 'rejection_reasons',
    label: 'Rejection reasons',
    spec: {
      dataset: 'onboarding',
      dimensions: ['rejection_reason'],
      measures: ['rejected_count'],
      filters: [],
      orderBy: { measure: 'rejected_count', direction: 'desc' },
    },
  },
  monthly_onboarding_trend: {
    id: 'monthly_onboarding_trend',
    label: 'Monthly onboarding trend',
    spec: {
      dataset: 'onboarding',
      dimensions: ['month'],
      measures: ['application_count', 'approved_count', 'rejected_count'],
      filters: [],
      orderBy: { dimension: 'month', direction: 'asc' },
    },
  },
  channel_mix: {
    id: 'channel_mix',
    label: 'Transaction value by channel',
    spec: {
      dataset: 'transactions',
      dimensions: ['channel'],
      measures: ['transaction_value', 'transaction_count'],
      filters: [],
      orderBy: { measure: 'transaction_value', direction: 'desc' },
    },
  },
  overall_onboarding_kpis: {
    id: 'overall_onboarding_kpis',
    label: 'Overall onboarding KPIs',
    spec: {
      dataset: 'onboarding',
      dimensions: [],
      measures: ['application_count', 'approval_rate', 'rejection_rate', 'pending_count'],
      filters: [],
    },
  },
  customers_by_branch: {
    id: 'customers_by_branch',
    label: 'Customers by branch',
    spec: {
      dataset: 'customers',
      dimensions: ['branch'],
      measures: ['customer_count'],
      filters: [],
      orderBy: { measure: 'customer_count', direction: 'desc' },
    },
  },
  quarterly_transaction_volume: {
    id: 'quarterly_transaction_volume',
    label: 'Quarterly transaction volume',
    spec: {
      dataset: 'transactions',
      dimensions: ['quarter'],
      measures: ['transaction_value', 'transaction_count'],
      filters: [],
      orderBy: { dimension: 'quarter', direction: 'asc' },
    },
  },
  yearly_onboarding_volume: {
    id: 'yearly_onboarding_volume',
    label: 'Yearly onboarding volume',
    spec: {
      dataset: 'onboarding',
      dimensions: ['year'],
      measures: ['application_count', 'approved_count', 'rejected_count'],
      filters: [],
      orderBy: { dimension: 'year', direction: 'asc' },
    },
  },
  avg_transaction_by_segment: {
    id: 'avg_transaction_by_segment',
    label: 'Average transaction value by segment',
    spec: {
      dataset: 'transactions',
      dimensions: ['segment'],
      measures: ['avg_transaction_value', 'transaction_count'],
      filters: [],
      orderBy: { measure: 'avg_transaction_value', direction: 'desc' },
    },
  },
  approval_rate_by_branch: {
    id: 'approval_rate_by_branch',
    label: 'Approval rate by branch',
    spec: {
      dataset: 'onboarding',
      dimensions: ['branch'],
      measures: ['approval_rate', 'application_count'],
      filters: [],
      orderBy: { measure: 'approval_rate', direction: 'desc' },
    },
  },
  rejection_rate_by_segment: {
    id: 'rejection_rate_by_segment',
    label: 'Rejection rate by customer segment',
    spec: {
      dataset: 'onboarding',
      dimensions: ['segment'],
      measures: ['rejection_rate', 'rejected_count', 'application_count'],
      filters: [],
      orderBy: { measure: 'rejection_rate', direction: 'desc' },
    },
  },
  customers_by_status: {
    id: 'customers_by_status',
    label: 'Customer counts by status',
    spec: {
      dataset: 'customers',
      dimensions: ['status'],
      measures: ['customer_count'],
      filters: [],
      orderBy: { measure: 'customer_count', direction: 'desc' },
    },
  },
  transaction_value_by_city: {
    id: 'transaction_value_by_city',
    label: 'Transaction value by city',
    spec: {
      dataset: 'transactions',
      dimensions: ['city'],
      measures: ['transaction_value', 'transaction_count'],
      filters: [],
      orderBy: { measure: 'transaction_value', direction: 'desc' },
    },
  },
  applications_by_status: {
    id: 'applications_by_status',
    label: 'Onboarding applications by status',
    spec: {
      dataset: 'onboarding',
      dimensions: ['status'],
      measures: ['application_count'],
      filters: [],
      orderBy: { measure: 'application_count', direction: 'desc' },
    },
  },
  top_branches_by_transaction_value: {
    id: 'top_branches_by_transaction_value',
    label: 'Top branches by transaction value',
    spec: {
      dataset: 'transactions',
      dimensions: ['branch'],
      measures: ['transaction_value', 'transaction_count'],
      filters: [],
      orderBy: { measure: 'transaction_value', direction: 'desc' },
      limit: 5,
    },
  },
  list_customers: {
    id: 'list_customers',
    label: 'Customer list',
    spec: {
      dataset: 'customers',
      intent: 'list',
      dimensions: [],
      measures: [],
      columns: [
        'customer_number',
        'full_name',
        'segment',
        'branch',
        'city',
        'status',
        'onboarded_at',
      ],
      filters: [],
      orderBy: { column: 'full_name', direction: 'asc' },
      limit: 50,
      offset: 0,
    },
  },
  list_branches: {
    id: 'list_branches',
    label: 'Branch list',
    spec: {
      dataset: 'branches',
      intent: 'list',
      dimensions: [],
      measures: [],
      columns: ['code', 'name', 'city', 'region'],
      filters: [],
      orderBy: { column: 'name', direction: 'asc' },
      limit: 50,
      offset: 0,
    },
  },
  list_applications: {
    id: 'list_applications',
    label: 'Onboarding application list',
    spec: {
      dataset: 'onboarding',
      intent: 'list',
      dimensions: [],
      measures: [],
      columns: [
        'application_number',
        'applicant_name',
        'segment',
        'branch',
        'submitted_at',
        'status',
        'rejection_reason',
      ],
      filters: [],
      orderBy: { column: 'submitted_at', direction: 'desc' },
      limit: 50,
      offset: 0,
    },
  },
  list_transactions: {
    id: 'list_transactions',
    label: 'Transaction list',
    spec: {
      dataset: 'transactions',
      intent: 'list',
      dimensions: [],
      measures: [],
      columns: [
        'transaction_ref',
        'customer',
        'amount',
        'channel',
        'txn_type',
        'occurred_at',
        'branch',
      ],
      filters: [],
      orderBy: { column: 'occurred_at', direction: 'desc' },
      limit: 50,
      offset: 0,
    },
  },
  monthly_rejection_rate: {
    id: 'monthly_rejection_rate',
    label: 'Monthly rejection rate',
    spec: {
      dataset: 'onboarding',
      dimensions: ['month'],
      measures: ['rejection_rate', 'rejected_count'],
      filters: [],
      orderBy: { dimension: 'month', direction: 'asc' },
    },
  },
  overall_rejection_rate: {
    id: 'overall_rejection_rate',
    label: 'Overall rejection rate',
    spec: {
      dataset: 'onboarding',
      dimensions: [],
      measures: ['rejection_rate', 'rejected_count', 'application_count'],
      filters: [],
    },
  },
  onboarding_by_segment: {
    id: 'onboarding_by_segment',
    label: 'Onboarding applications by customer segment',
    spec: {
      dataset: 'onboarding',
      dimensions: ['segment'],
      measures: ['application_count'],
      filters: [],
      orderBy: { measure: 'application_count', direction: 'desc' },
    },
  },
};

export function getTemplate(id: string): QueryTemplate | undefined {
  return QUERY_TEMPLATES[id];
}
