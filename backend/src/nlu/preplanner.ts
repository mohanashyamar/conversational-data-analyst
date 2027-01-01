import type { ConversationTurn, MeasureId, QueryFilter, QuerySpec } from '@cda/shared';
import { entityFilters, extractEntities, normalizeQuestion } from './extract.js';
import { expandSynonyms } from './lexicon.js';
import { applyDetectedConstraints, missingConstraints } from './constraints.js';
import { fullyConsumed } from './tokenCoverage.js';
import type { Interpretation } from './types.js';

function textOf(question: string): string {
  return expandSynonyms(normalizeQuestion(question));
}

function queryInterpretation(spec: QuerySpec): Interpretation {
  return {
    kind: 'query',
    confidence: 0.97,
    templateId: 'trivial_metric',
    spec,
    rationale: 'Answered a single unambiguous metric from the extracted filters.',
    suggestions: [],
    provider: 'mock',
    providerLabel: 'Pre-planner',
  };
}

const COMPLEX =
  /\b(by|which|compare|versus|vs|top|bottom|rate|share|percent|percentage|fraction|list|why|weekday|monthly|quarterly|yearly|group|grouped|rank|lowest|highest|average|avg|each|per|trend|breakdown|instead|only|more|less|than|difference|adhigam|zyada|kam|jyada)\b|அதிகம்|விட|ज़्यादा|ज्यादा|कम|அதிக/i;

function datasetOf(text: string): QuerySpec['dataset'] | null {
  const customers = /\bcustomers?\b/.test(text);
  const transactions = /\btransactions?\b/.test(text);
  const applications = /\bapplications?\b|\bonboarding\b/.test(text);
  const branches = /\bbranches\b/.test(text) && /\b(list|which|show)\b/.test(text);
  const hits = [customers, transactions, applications, branches].filter(Boolean).length;
  if (hits !== 1) return null;
  if (customers) return 'customers';
  if (transactions) return 'transactions';
  if (applications) return 'onboarding';
  return null;
}

function measureOf(dataset: QuerySpec['dataset'], text: string): MeasureId | null {
  if (dataset === 'customers') {
    return /\bhow many\b|\bcount\b|\bnumber of\b/.test(text) ? 'customer_count' : null;
  }
  if (dataset === 'transactions') {
    if (
      /\bhow many\b|\bcount\b|\bnumber of\b/.test(text) &&
      !/\bvalue\b|\bamount\b|\btotal\b/.test(text)
    ) {
      return 'transaction_count';
    }
    if (/\bvalue\b|\bamount\b|\btotal\b|\bsum\b/.test(text) && !/\bhow many\b/.test(text)) {
      return 'transaction_value';
    }
    return null;
  }
  if (dataset === 'onboarding') {
    if (/\brejected\b/.test(text) && /\bhow many\b|\bcount\b/.test(text)) return 'rejected_count';
    if (/\bapproved\b/.test(text) && /\bhow many\b|\bcount\b/.test(text)) return 'approved_count';
    if (/\bpending\b/.test(text) && /\bhow many\b|\bcount\b/.test(text)) return 'pending_count';
    if (/\bhow many\b|\bcount\b|\bnumber of\b/.test(text)) return 'application_count';
    return null;
  }
  return null;
}

export function preplanQuestion(
  question: string,
  history: ConversationTurn[] = [],
): Interpretation | null {
  if (history.length > 0) return null;
  const text = textOf(question);
  if (COMPLEX.test(text) || COMPLEX.test(question)) return null;
  if (
    /\b(between|through|until|till|from|quarter|h1|h2|20\d{2}|january|february|march|april|may|june|july|august|september|october|november|december|month|year)\b/.test(
      text,
    ) ||
    /\b(big ones|large ones|vague)\b/.test(text)
  ) {
    return null;
  }

  const dataset = datasetOf(text);
  if (!dataset) return null;
  const measure = measureOf(dataset, text);
  if (!measure) return null;

  const entities = extractEntities(question);
  if (entities.timeGrain || entities.topN || entities.wantsCompare || entities.wantsRate)
    return null;
  if (entities.cities.length > 1 || entities.branches.length > 1 || entities.segments.length > 1) {
    return null;
  }

  const filters: QueryFilter[] = entityFilters(
    entities,
    dataset === 'branches' ? 'customers' : dataset,
    { includeStatus: true },
  );
  const spec = applyDetectedConstraints(question, {
    dataset,
    dimensions: [],
    measures: [measure],
    filters,
  });
  if (spec.filters.length > 1) return null;
  if (spec.dimensions.length > 0 || spec.measures.length !== 1) return null;
  if (missingConstraints(question, spec).length > 0) return null;
  if (!fullyConsumed(question, spec)) return null;
  return queryInterpretation(spec);
}
