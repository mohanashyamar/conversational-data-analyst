import type { QuerySpec } from '@cda/shared';
import { getReadOnlyDb } from '../db/connection.js';
import { extractEntities, normalizeQuestion } from './extract.js';
import { expandSynonyms } from './lexicon.js';
import { applyFollowUp, matchSpecialQuestion } from './specials.js';
import type { ConversationTurn } from '@cda/shared';
import type { Interpretation } from './types.js';
import { applyDetectedConstraints, missingConstraints, remapDataset } from './constraints.js';
import { fullyConsumed } from './tokenCoverage.js';
import { alignMeasureIntent } from './constraints.js';
import { alignPlan } from './alignPlan.js';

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

const OWNED_TEMPLATES = new Set([
  'customer_lookup',
  'monthly_segment',
  'customer_growth',
  'customer_growth_by_segment',
  'quarter_compare',
  'year_city',
  'region_branch_list',
  'constraint_plan',
  'non_retail_inactive_by_city',
  'mobile_high_value',
  'debit_value',
  'kyc_rejections',
  'h1_applications',
  'top_avg_customers',
  'approved_by_decision_month',
  'corporate_share',
  'customer_count_period',
  'rejection_rate_by_branch',
  'segment_year_city_value',
  'channel_mix',
  'top_customers_by_transaction_value',
  'followup_second_customer',
  'rejection_reasons',
  'onboarding',
  'transactions',
  'customers',
  'branches',
]);

function covered(question: string, interpretation: Interpretation | null): Interpretation | null {
  if (!interpretation || interpretation.kind !== 'query' || !interpretation.spec)
    return interpretation;
  if (!interpretation.templateId || !OWNED_TEMPLATES.has(interpretation.templateId)) return null;
  const spec = alignPlan(
    question,
    alignMeasureIntent(
      question,
      applyDetectedConstraints(question, remapDataset(question, interpretation.spec)),
    ),
  );
  if (missingConstraints(question, spec).length > 0) return null;
  if (!fullyConsumed(question, spec)) return null;
  return { ...interpretation, spec };
}

export function offlinePreplanQuestion(
  question: string,
  history: ConversationTurn[] = [],
): Interpretation | null {
  const text = textOf(question);

  if (/\blowest\b/.test(text) && /\bhighest\b/.test(text)) {
    return {
      kind: 'clarify',
      confidence: 0.95,
      templateId: null,
      spec: null,
      rationale:
        'Do you want the branches with the lowest rejection rate or the highest rejection rate?',
      suggestions: [
        'Which branches have the highest rejection rate?',
        'Which branches have the lowest rejection rate?',
      ],
      candidates: [
        {
          question: 'Which branches have the highest rejection rate?',
          label: 'Highest rejection rate',
        },
        {
          question: 'Which branches have the lowest rejection rate?',
          label: 'Lowest rejection rate',
        },
      ],
      provider: 'mock',
      providerLabel: 'Pre-planner',
    };
  }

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

  if (/\bpending\b/.test(text) && /\bactive\b/.test(text)) {
    return {
      kind: 'clarify',
      confidence: 0.95,
      templateId: null,
      spec: null,
      rationale:
        'An application cannot be both pending and active. Pending is an application status, and Active is a customer status. Ask for pending applications or active customers separately.',
      suggestions: [
        'How many applications are still pending in Delhi?',
        'How many customers are active in Delhi?',
      ],
      candidates: [
        {
          question: 'How many applications are still pending in Delhi?',
          label: 'Pending applications',
        },
        { question: 'How many customers are active in Delhi?', label: 'Active customers' },
      ],
      provider: 'mock',
      providerLabel: 'Pre-planner',
    };
  }

  const followUp = applyFollowUp(question, history);
  if (followUp) {
    return covered(
      question,
      queryInterpretation(followUp.templateId, followUp.rationale, followUp.spec),
    );
  }

  const customerName = question.match(/\b(?:customer|client)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)+)/);
  if (customerName?.[1] && /\b(detail|details|profile|lookup|show|find|who is)\b/i.test(question)) {
    const name = customerName[1];
    const matches = getReadOnlyDb()
      .prepare('SELECT customer_number FROM customers WHERE full_name = ?')
      .all(name) as Array<{ customer_number: string }>;
    return covered(
      question,
      queryInterpretation(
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
      ),
    );
  }

  if (/\bmonthly\b/.test(text) && /\bonboarding|application/.test(text) && /\bsegment/.test(text)) {
    return covered(
      question,
      queryInterpretation(
        'monthly_segment',
        'Grouped monthly onboarding applications by segment.',
        {
          dataset: 'onboarding',
          dimensions: ['month', 'segment'],
          measures: ['application_count'],
          filters: [],
          orderBy: { dimension: 'month', direction: 'asc' },
        },
      ),
    );
  }

  if (/\bhow many customers\b/.test(text) && /\bgrows fastest|growth|grew\b/.test(text)) {
    return covered(
      question,
      queryInterpretation('customer_growth', 'Counted customers and compared segment growth.', {
        dataset: 'customers',
        dimensions: ['segment', 'year'],
        measures: ['customer_count'],
        filters: [
          { field: 'date', op: 'gte', value: '2025-01-01' },
          { field: 'date', op: 'lte', value: '2026-12-31' },
        ],
      }),
    );
  }

  if (/\bthis quarter\b/.test(text) && /\b(same quarter last year|last year)\b/.test(text)) {
    return covered(
      question,
      queryInterpretation(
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
      ),
    );
  }

  if (
    /\b(year|2025|2026)\b/.test(text) &&
    /\bcity|cities\b/.test(text) &&
    /\bcompare|versus|vs\b/.test(text)
  ) {
    const entities = extractEntities(question);
    return covered(
      question,
      queryInterpretation('year_city', 'Compared the requested years by city.', {
        dataset: text.includes('transaction') ? 'transactions' : 'onboarding',
        dimensions: ['year', 'city'],
        measures: [text.includes('transaction') ? 'transaction_value' : 'application_count'],
        filters: entities.cities.length
          ? [{ field: 'city', op: 'in', value: entities.cities }]
          : [],
      }),
    );
  }

  if (
    /\bbranch/.test(text) &&
    /\b(north|south|east|west)\b/.test(text) &&
    /\bwhich|list|sit\b/.test(text)
  ) {
    const region = text.match(/\b(north|south|east|west)\b/)?.[1] ?? 'west';
    return covered(
      question,
      queryInterpretation('region_branch_list', 'Listed branches in the requested region.', {
        dataset: 'branches',
        intent: 'list',
        dimensions: [],
        measures: [],
        columns: ['name', 'city', 'region'],
        filters: [{ field: 'region', op: 'eq', value: region[0]!.toUpperCase() + region.slice(1) }],
        limit: 50,
      }),
    );
  }

  if (
    /\breject/.test(text) &&
    /\baddress mismatch\b/.test(text) &&
    /\b(north|south|east|west)\b/.test(text)
  ) {
    return covered(
      question,
      queryInterpretation('constraint_plan', 'Counted matching address-mismatch rejections.', {
        dataset: 'onboarding',
        dimensions: [],
        measures: ['rejected_count'],
        filters: [],
      }),
    );
  }

  const special = matchSpecialQuestion(question);
  if (special && special.confidence >= 0.9) {
    return covered(
      question,
      queryInterpretation(special.templateId, special.rationale, special.spec),
    );
  }

  return covered(question, genericConstraintPlan(question));
}

function genericConstraintPlan(question: string): Interpretation | null {
  const text = textOf(question);
  const wantsValue =
    /\btransaction|value|volume|debit|credit|transfer|atm|weekend|saturday|sunday\b/.test(text);
  const wantsCustomers = /\bcustomer/.test(text);
  const wantsApplications = /\bapplication|onboarding|reject/.test(text);
  if (!wantsValue && !wantsCustomers && !wantsApplications) return null;
  if (
    /\bhow many\b|\bkitne\b|\bcount\b|\btotal\b|\bvalue\b|\bsum\b|\baverage\b|\bamount\b|\bpercent(?:age)?\b|\bgroup|\bdebit|\bweekend|\bsaturday|\bsunday|\bshare/.test(
      text,
    ) === false
  ) {
    return null;
  }

  const dataset =
    wantsValue || /\btransfer|debit|credit|online|mobile|atm\b/.test(text)
      ? 'transactions'
      : wantsCustomers
        ? 'customers'
        : 'onboarding';
  const countIntent = /\bhow many\b|\bcount\b|\bnumber of\b|\bkitne\b|\bevvalavu\b/.test(text);
  const measures =
    dataset === 'transactions'
      ? /\baverage\b|\bavg\b/.test(text)
        ? (['avg_transaction_value'] as const)
        : countIntent && !/\bvalue\b|\bamount\b|\btotal\b/.test(text)
          ? (['transaction_count'] as const)
          : (['transaction_value'] as const)
      : dataset === 'customers'
        ? (['customer_count'] as const)
        : /\bpercent(?:age)?\b|\brate\b/.test(text) && /\breject/.test(text)
          ? (['rejection_rate', 'rejected_count', 'application_count'] as const)
          : /\bpercent(?:age)?\b|\brate\b/.test(text) && /\bapprov/.test(text)
            ? (['approval_rate', 'approved_count', 'application_count'] as const)
            : /\breject/.test(text)
              ? (['rejected_count'] as const)
              : /\bapprov/.test(text)
                ? (['approved_count'] as const)
                : (['application_count'] as const);

  const dimensions =
    /\bby month\b|\bgrouped by\b.*\bmonth\b|\bmonth of\b|\bdecision month\b|\bapproval date\b/.test(
      text,
    )
      ? (['month'] as const)
      : [];

  return queryInterpretation('constraint_plan', 'Applied every detected constraint.', {
    dataset,
    dimensions: [...dimensions],
    measures: [...measures],
    filters: [],
    ...(dimensions.length > 0
      ? { orderBy: { dimension: 'month' as const, direction: 'asc' as const } }
      : {}),
  });
}
