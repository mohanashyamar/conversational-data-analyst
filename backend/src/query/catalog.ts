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
};

export function getTemplate(id: string): QueryTemplate | undefined {
  return QUERY_TEMPLATES[id];
}
