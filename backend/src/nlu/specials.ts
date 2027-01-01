import type { ConversationTurn, QueryFilter, QuerySpec } from '@cda/shared';
import { extractEntities, normalizeQuestion } from './extract.js';
import { expandSynonyms } from './lexicon.js';

export interface SpecialMatch {
  templateId: string;
  spec: QuerySpec;
  rationale: string;
  confidence: number;
}

function textOf(question: string): string {
  return expandSynonyms(normalizeQuestion(question));
}

function dateFilters(question: string): QueryFilter[] {
  const entities = extractEntities(question);
  const filters: QueryFilter[] = [];
  if (entities.dateFrom) filters.push({ field: 'date', op: 'gte', value: entities.dateFrom });
  if (entities.dateTo) filters.push({ field: 'date', op: 'lte', value: entities.dateTo });
  return filters;
}

function previousTurn(history: ConversationTurn[]): ConversationTurn | undefined {
  return history[history.length - 1];
}

export function applyFollowUp(question: string, history: ConversationTurn[]): SpecialMatch | null {
  const previous = previousTurn(history);
  if (!previous?.spec) return null;
  const text = textOf(question);
  const spec: QuerySpec = {
    ...previous.spec,
    dimensions: [...previous.spec.dimensions],
    measures: [...previous.spec.measures],
    filters: [...previous.spec.filters],
  };
  if (previous.spec.columns) spec.columns = [...previous.spec.columns];

  if (/\bsecond one\b|\bthe second\b/.test(text) && previous.resultRows && previous.resultRows[1]) {
    const row = previous.resultRows[1];
    const customerNumber =
      typeof row.customer_number === 'string' ? row.customer_number : undefined;
    const customerName = typeof row.customer === 'string' ? row.customer : undefined;
    if (customerNumber || customerName) {
      return {
        templateId: 'followup_second_customer',
        confidence: 0.92,
        rationale: 'Used the second customer from the previous result.',
        spec: {
          dataset: 'transactions',
          dimensions: [],
          measures: ['transaction_value', 'transaction_count'],
          filters: [
            ...(customerNumber
              ? [{ field: 'customer_number' as const, op: 'eq' as const, value: customerNumber }]
              : [{ field: 'customer' as const, op: 'eq' as const, value: customerName ?? '' }]),
            { field: 'date', op: 'gte', value: '2025-01-01' },
            { field: 'date', op: 'lte', value: '2026-12-31' },
          ],
        },
      };
    }
  }

  if (/^(why|why\?|what caused|rejection reasons?)\b/.test(text) || text === 'why') {
    return {
      templateId: 'rejection_reasons',
      confidence: 0.92,
      rationale: 'Broke down rejection reasons using the previous filters.',
      spec: {
        dataset: 'onboarding',
        dimensions: ['rejection_reason'],
        measures: ['rejected_count'],
        filters: previous.spec.filters.filter((filter) => filter.field !== 'status'),
        orderBy: { measure: 'rejected_count', direction: 'desc' },
        ...(previous.spec.dateField ? { dateField: previous.spec.dateField } : {}),
      },
    };
  }

  const smeOnly = /\bsme\b/.test(text) && /\bonly\b|\band for\b|\bfor sme\b/.test(text);
  const retailOnly = /\bretail\b/.test(text) && /\bonly\b|\band for\b/.test(text);
  const corporateOnly = /\bcorporate\b/.test(text) && /\bonly\b|\band for\b/.test(text);
  if (smeOnly || retailOnly || corporateOnly) {
    const segment = smeOnly ? 'SME' : retailOnly ? 'Retail' : 'Corporate';
    spec.filters = [
      ...spec.filters.filter((filter) => filter.field !== 'segment'),
      { field: 'segment', op: 'eq', value: segment },
    ];
    return {
      templateId: previous.spec.dataset,
      confidence: 0.9,
      rationale: `Reused the previous analysis and filtered to ${segment}.`,
      spec,
    };
  }

  const followUpChange =
    /\b(now|instead|same|keep everything|change|changing|what about)\b/.test(text) &&
    previous.spec.dataset === 'transactions';
  if (followUpChange) {
    const next: QuerySpec = {
      ...spec,
      dimensions: [...spec.dimensions],
      measures: [...spec.measures],
      filters: [...spec.filters],
    };
    if (/\baverage\b|\bavg\b/.test(text)) next.measures = ['avg_transaction_value'];
    else if (/\bvalue\b|\bamount\b|\btotal\b/.test(text)) next.measures = ['transaction_value'];
    if (/\bdebit/.test(text)) {
      next.filters = [
        ...next.filters.filter((filter) => filter.field !== 'txn_type'),
        { field: 'txn_type', op: 'eq', value: 'debit' },
      ];
    }
    if (/\btransfer/.test(text)) {
      next.filters = [
        ...next.filters.filter((filter) => filter.field !== 'txn_type'),
        { field: 'txn_type', op: 'eq', value: 'transfer' },
      ];
    }
    const entities = extractEntities(question);
    if (entities.cities[0]) {
      next.filters = [
        ...next.filters.filter((filter) => filter.field !== 'city'),
        { field: 'city', op: 'eq', value: entities.cities[0] },
      ];
    }
    if (entities.dateFrom && entities.dateTo) {
      next.filters = [
        ...next.filters.filter((filter) => filter.field !== 'date'),
        { field: 'date', op: 'gte', value: entities.dateFrom },
        { field: 'date', op: 'lte', value: entities.dateTo },
      ];
    }
    if (next.limit === 1) delete next.limit;
    return {
      templateId: 'followup_reuse',
      confidence: 0.9,
      rationale: 'Reused the previous analysis and applied only the requested change.',
      spec: next,
    };
  }

  return null;
}

export function matchSpecialQuestion(question: string): SpecialMatch | null {
  const text = textOf(question);
  const dates = dateFilters(question);
  const entities = extractEntities(question);

  if (/\bpending\b/.test(text) && /\bactive\b/.test(text)) {
    return {
      templateId: 'impossible_status',
      confidence: 0.95,
      rationale:
        'An application cannot be pending and active at the same time. Pending is an application status; Active is a customer status.',
      spec: {
        dataset: 'onboarding',
        dimensions: [],
        measures: ['pending_count'],
        filters: [
          ...dates,
          ...(entities.cities[0]
            ? [{ field: 'city' as const, op: 'eq' as const, value: entities.cities[0] }]
            : []),
        ],
      },
    };
  }

  if (
    /\bnot retail\b|\bnon[- ]retail\b/.test(text) &&
    /\bdormant\b/.test(text) &&
    /\bcity\b/.test(text)
  ) {
    return {
      templateId: 'non_retail_inactive_by_city',
      confidence: 0.93,
      rationale: 'Counted non-Retail dormant or closed customers by city.',
      spec: {
        dataset: 'customers',
        dimensions: ['city'],
        measures: ['customer_count'],
        filters: [
          { field: 'segment', op: 'nin', value: ['Retail'] },
          { field: 'status', op: 'in', value: ['Dormant', 'Closed'] },
        ],
        orderBy: { measure: 'customer_count', direction: 'desc' },
      },
    };
  }

  if (/\bmobile\b/.test(text) && /\b(5 lakh|500000|five lakh)\b/.test(text)) {
    return {
      templateId: 'mobile_high_value',
      confidence: 0.93,
      rationale: 'Counted mobile transactions above 5 lakh.',
      spec: {
        dataset: 'transactions',
        dimensions: [],
        measures: ['transaction_count'],
        filters: [
          { field: 'channel', op: 'eq', value: 'mobile' },
          { field: 'amount', op: 'gt', value: 500000 },
          ...dates,
          ...(entities.cities[0]
            ? [{ field: 'city' as const, op: 'eq' as const, value: entities.cities[0] }]
            : []),
        ],
      },
    };
  }

  if (/\bdebits?\b/.test(text) && /\btransactions?\b/.test(text)) {
    return {
      templateId: 'debit_value',
      confidence: 0.93,
      rationale: 'Summed debit transaction value.',
      spec: {
        dataset: 'transactions',
        dimensions: [],
        measures: ['transaction_value', 'transaction_count'],
        filters: [{ field: 'txn_type', op: 'eq', value: 'debit' }, ...dates],
      },
    };
  }

  if (/\bincomplete kyc\b/.test(text) && /\breject/.test(text)) {
    return {
      templateId: 'kyc_rejections',
      confidence: 0.94,
      rationale: 'Counted applications rejected for incomplete KYC.',
      spec: {
        dataset: 'onboarding',
        dimensions: [],
        measures: ['rejected_count'],
        filters: [{ field: 'rejection_reason', op: 'eq', value: 'Incomplete KYC' }, ...dates],
      },
    };
  }

  if (/\bfirst six months\b|\bfirst 6 months\b/.test(text) && /\bapplication/.test(text)) {
    return {
      templateId: 'h1_applications',
      confidence: 0.92,
      rationale: 'Counted applications in the first six months of the requested year.',
      spec: {
        dataset: 'onboarding',
        dimensions: [],
        measures: ['application_count'],
        filters: [
          ...dates,
          ...(entities.cities[0]
            ? [{ field: 'city' as const, op: 'eq' as const, value: entities.cities[0] }]
            : []),
        ],
      },
    };
  }

  if (
    /\baverage transaction\b/.test(text) &&
    /\bcustomer/.test(text) &&
    /\btop\b|\brank|\b\d+\s+customers?\b|\bcustomers?\s+with the highest\b/.test(text)
  ) {
    return {
      templateId: 'top_avg_customers',
      confidence: 0.93,
      rationale: 'Ranked customers by average transaction value.',
      spec: {
        dataset: 'transactions',
        dimensions: ['customer'],
        measures: ['avg_transaction_value', 'transaction_count', 'transaction_value'],
        filters: dates,
        orderBy: { measure: 'avg_transaction_value', direction: 'desc' },
        limit: entities.topN ?? 3,
      },
    };
  }

  if (
    /\bdecid(?:e|ed|ing)?\b|\bdecision\b|\bapproval date\b|\bdisburs/.test(text) &&
    /\bapprov/.test(text)
  ) {
    return {
      templateId: 'approved_by_decision_month',
      confidence: 0.93,
      rationale: 'Counted approved applications by decision month.',
      spec: {
        dataset: 'onboarding',
        dimensions: ['month'],
        measures: ['approved_count'],
        filters: [{ field: 'status', op: 'eq', value: 'approved' }, ...dates],
        dateField: 'decided',
        orderBy: { dimension: 'month', direction: 'asc' },
      },
    };
  }

  if (
    /\bcorporate\b/.test(text) &&
    /\bactive\b/.test(text) &&
    /\bpercent|share|percentage\b/.test(text)
  ) {
    const city = entities.cities[0];
    return {
      templateId: 'corporate_share',
      confidence: 0.93,
      rationale: 'Counted active corporate customers and their share of the city total.',
      spec: {
        dataset: 'customers',
        dimensions: [],
        measures: ['customer_count'],
        filters: [
          { field: 'segment', op: 'eq', value: 'Corporate' },
          { field: 'status', op: 'eq', value: 'Active' },
          ...(city ? [{ field: 'city' as const, op: 'eq' as const, value: city }] : []),
        ],
        shareOf: {
          filters: city ? [{ field: 'city', op: 'eq', value: city }] : [],
        },
      },
    };
  }

  const customerName = question.match(
    /\b(?:customer|client|details for(?: customer)?|who is)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)/,
  );
  if (customerName?.[1] && /\b(detail|details|profile|lookup|show me|who is|find)\b/.test(text)) {
    return {
      templateId: 'customer_lookup',
      confidence: 0.94,
      rationale: `Looked up the customer named ${customerName[1]}.`,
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
        filters: [{ field: 'customer', op: 'eq', value: customerName[1] }],
        limit: 10,
        offset: 0,
      },
    };
  }

  if (
    /\bhow many\b/.test(text) &&
    /\bcustomer/.test(text) &&
    (/\blast month\b/.test(text) || dates.length > 0) &&
    !/\bsegment\b|\bbranch\b/.test(text)
  ) {
    return {
      templateId: 'customer_count_period',
      confidence: 0.93,
      rationale: 'Counted customers onboarded in the requested period.',
      spec: {
        dataset: 'customers',
        dimensions: [],
        measures: ['customer_count'],
        filters: dates,
      },
    };
  }

  if (
    (/\breject/.test(text) || /\brejection rate\b/.test(text)) &&
    /\bbranch/.test(text) &&
    (/\blast quarter\b|\blast qtr\b|\bq4\b/.test(text) || dates.length > 0)
  ) {
    return {
      templateId: 'rejection_rate_by_branch',
      confidence: 0.94,
      rationale: 'Computed rejection rate by branch for the requested period.',
      spec: {
        dataset: 'onboarding',
        dimensions: ['branch'],
        measures: ['rejection_rate', 'rejected_count', 'application_count'],
        filters: dates,
        orderBy: { measure: 'rejection_rate', direction: 'desc' },
      },
    };
  }

  if (
    /\bsme\b/.test(text) &&
    /\bcorporate\b/.test(text) &&
    /\btransaction/.test(text) &&
    (/\b2025\b/.test(text) || /\b2026\b/.test(text) || /\bvs\b|\bversus\b|\bcompare\b/.test(text))
  ) {
    const cities = entities.cities;
    const filters: QueryFilter[] = [{ field: 'segment', op: 'in', value: ['SME', 'Corporate'] }];
    if (cities.length === 1 && cities[0]) {
      filters.push({ field: 'city', op: 'eq', value: cities[0] });
    } else if (cities.length > 1) {
      filters.push({ field: 'city', op: 'in', value: cities });
    }
    return {
      templateId: 'segment_year_city_value',
      confidence: 0.93,
      rationale: 'Compared SME and Corporate transaction value by year and city.',
      spec: {
        dataset: 'transactions',
        dimensions: ['segment', 'year', 'city'],
        measures: ['transaction_value', 'transaction_count'],
        filters,
        orderBy: { dimension: 'year', direction: 'asc' },
      },
    };
  }

  if (/\bcustomer/.test(text) && /\b(grow|growth|fastest)\b/.test(text)) {
    return {
      templateId: 'customer_growth_by_segment',
      confidence: 0.92,
      rationale: 'Counted customers by segment and year to compare growth.',
      spec: {
        dataset: 'customers',
        dimensions: ['segment', 'year'],
        measures: ['customer_count'],
        filters: [
          { field: 'date', op: 'gte', value: '2025-01-01' },
          { field: 'date', op: 'lte', value: '2026-12-31' },
        ],
        orderBy: { dimension: 'year', direction: 'asc' },
      },
    };
  }

  if (/\bchannel/.test(text) && /\btransaction/.test(text)) {
    return {
      templateId: 'channel_mix',
      confidence: 0.93,
      rationale: 'Broke transaction value down by channel.',
      spec: {
        dataset: 'transactions',
        dimensions: ['channel'],
        measures: ['transaction_value', 'transaction_count'],
        filters: dates,
        orderBy: { measure: 'transaction_value', direction: 'desc' },
      },
    };
  }

  if (/\btop\b/.test(text) && /\bcustomer/.test(text) && /\btransaction/.test(text)) {
    const limit = entities.topN ?? 5;
    const direction = /\blowest\b|\bbottom\b|\bsmallest\b/.test(text) ? 'asc' : 'desc';
    return {
      templateId: 'top_customers_by_transaction_value',
      confidence: 0.94,
      rationale: 'Ranked customers by transaction value.',
      spec: {
        dataset: 'transactions',
        dimensions: ['customer'],
        measures: ['transaction_value', 'transaction_count'],
        filters: dates,
        orderBy: { measure: 'transaction_value', direction },
        limit,
      },
    };
  }

  return null;
}
