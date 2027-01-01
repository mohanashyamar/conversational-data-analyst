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

  return null;
}

export function matchSpecialQuestion(question: string): SpecialMatch | null {
  const text = textOf(question);
  const dates = dateFilters(question);
  const entities = extractEntities(question);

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
