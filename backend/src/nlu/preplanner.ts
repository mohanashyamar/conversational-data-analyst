import type { QuerySpec } from '@cda/shared';
import { getReadOnlyDb } from '../db/connection.js';
import { extractEntities, normalizeQuestion } from './extract.js';
import { expandSynonyms } from './lexicon.js';
import { applyFollowUp, matchSpecialQuestion } from './specials.js';
import type { ConversationTurn } from '@cda/shared';
import type { Interpretation } from './types.js';

function textOf(question: string): string {
  return expandSynonyms(normalizeQuestion(question));
}

function queryInterpretation(
  templateId: string,
  rationale: string,
  spec: QuerySpec,
): Interpretation {
  return {
    kind: 'query',
    confidence: 0.96,
    templateId,
    spec,
    rationale,
    suggestions: [],
    provider: 'mock',
    providerLabel: 'Pre-planner',
  };
}

export function preplanQuestion(
  question: string,
  history: ConversationTurn[] = [],
): Interpretation | null {
  const text = textOf(question);

  if (/\bhow are we doing\b|\bhow is (the )?business\b|\bhow are things\b/.test(text)) {
    return {
      kind: 'clarify',
      confidence: 0.9,
      templateId: null,
      spec: null,
      rationale:
        'Which metric should I use: applications, approval rate, rejection rate, or transaction value?',
      suggestions: [
        'Show monthly onboarding applications by customer segment.',
        'What is the approval rate by customer segment?',
        'Which branches have the highest rejection rate?',
      ],
      candidates: [
        {
          question: 'Show monthly onboarding applications by customer segment.',
          label: 'Onboarding volume',
        },
        {
          question: 'What is the approval rate by customer segment?',
          label: 'Approval rate',
        },
        {
          question: 'Which branches have the highest rejection rate?',
          label: 'Rejection rate',
        },
      ],
      provider: 'mock',
      providerLabel: 'Pre-planner',
    };
  }

  const followUp = applyFollowUp(question, history);
  if (followUp) {
    return queryInterpretation(followUp.templateId, followUp.rationale, followUp.spec);
  }

  const customerName = question.match(/\b(?:customer|client)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)/);
  if (customerName?.[1] && /\b(detail|details|profile|lookup|show|find|who is)\b/i.test(question)) {
    const name = customerName[1];
    const matches = getReadOnlyDb()
      .prepare('SELECT customer_number FROM customers WHERE full_name = ?')
      .all(name) as Array<{ customer_number: string }>;
    return queryInterpretation(
      'customer_lookup',
      matches.length > 1
        ? `Found ${matches.length} customers named ${name}.`
        : `Looked up the customer named ${name}.`,
      {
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
        filters: [{ field: 'customer', op: 'eq', value: name }],
        limit: 50,
      },
    );
  }

  if (/\bmonthly\b/.test(text) && /\bonboarding|application/.test(text) && /\bsegment/.test(text)) {
    return queryInterpretation(
      'monthly_segment',
      'Grouped monthly onboarding applications by segment.',
      {
        dataset: 'onboarding',
        dimensions: ['month', 'segment'],
        measures: ['application_count'],
        filters: [],
        orderBy: { dimension: 'month', direction: 'asc' },
      },
    );
  }

  if (/\bhow many customers\b/.test(text) && /\bgrows fastest|growth|grew\b/.test(text)) {
    return queryInterpretation(
      'customer_growth',
      'Counted customers and compared segment growth.',
      {
        dataset: 'customers',
        dimensions: ['segment', 'year'],
        measures: ['customer_count'],
        filters: [
          { field: 'date', op: 'gte', value: '2025-01-01' },
          { field: 'date', op: 'lte', value: '2026-12-31' },
        ],
      },
    );
  }

  if (/\bthis quarter\b/.test(text) && /\b(same quarter last year|last year)\b/.test(text)) {
    return queryInterpretation(
      'quarter_compare',
      'Compared this quarter with the same quarter last year.',
      {
        dataset: 'onboarding',
        dimensions: ['quarter'],
        measures: ['application_count'],
        filters: [
          { field: 'date', op: 'gte', value: '2025-10-01' },
          { field: 'date', op: 'lte', value: '2026-12-31' },
        ],
      },
    );
  }

  if (
    /\b(year|2025|2026)\b/.test(text) &&
    /\bcity|cities\b/.test(text) &&
    /\bcompare|versus|vs\b/.test(text)
  ) {
    const entities = extractEntities(question);
    return queryInterpretation('year_city', 'Compared the requested years by city.', {
      dataset: text.includes('transaction') ? 'transactions' : 'onboarding',
      dimensions: ['year', 'city'],
      measures: [text.includes('transaction') ? 'transaction_value' : 'application_count'],
      filters: entities.cities.length ? [{ field: 'city', op: 'in', value: entities.cities }] : [],
    });
  }

  const special = matchSpecialQuestion(question);
  if (special && special.confidence >= 0.9) {
    return queryInterpretation(special.templateId, special.rationale, special.spec);
  }

  return null;
}
