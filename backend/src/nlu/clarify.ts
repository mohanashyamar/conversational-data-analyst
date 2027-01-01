import type { ClarificationCandidate, QuerySpec } from '@cda/shared';
import { QUERY_TEMPLATES } from '../query/catalog.js';
import { extractEntities } from './extract.js';
import { SUGGESTED_QUESTIONS } from './lexicon.js';

export const CONFIDENT_SCORE = 0.55;
export const MODERATE_SCORE = 0.3;
export const CLOSE_MARGIN = 0.08;

export const TEMPLATE_QUESTIONS: Record<string, string> = {
  monthly_onboarding_by_segment: 'Show monthly onboarding applications by customer segment.',
  rejection_rate_by_branch: 'Which branches have the highest rejection rate?',
  compare_retail_sme_onboarding: 'Compare retail and SME onboarding volumes.',
  top_customers_by_transaction_value: 'Show the top five customers by transaction value.',
  approval_rate_by_segment: 'What is the approval rate by customer segment?',
  monthly_transaction_volume: 'Show monthly transaction volume.',
  customers_by_segment: 'How many customers are in each segment?',
  pending_by_branch: 'Which branches have the most pending applications?',
  onboarding_by_branch: 'Show onboarding applications by branch.',
  transaction_value_by_segment: 'Show transaction value by customer segment.',
  rejection_reasons: 'What are the main rejection reasons?',
  monthly_onboarding_trend: 'Show the monthly onboarding trend.',
  channel_mix: 'Show transaction value by channel.',
  overall_onboarding_kpis: 'Show overall onboarding KPIs.',
  customers_by_branch: 'How many customers are in each branch?',
  quarterly_transaction_volume: 'Show quarterly transaction volume.',
  yearly_onboarding_volume: 'Show yearly onboarding volume.',
  avg_transaction_by_segment: 'What is the average transaction value by segment?',
  approval_rate_by_branch: 'Which branches have the highest approval rate?',
  rejection_rate_by_segment: 'What is the rejection rate by customer segment?',
  customers_by_status: 'Show customer counts by status.',
  transaction_value_by_city: 'Show transaction value by city.',
  applications_by_status: 'Break down onboarding applications by status.',
  top_branches_by_transaction_value: 'Which are the top branches by transaction value?',
  monthly_rejection_rate: 'Show the monthly rejection rate.',
  overall_rejection_rate: 'What is the overall rejection rate?',
  onboarding_by_segment: 'Show onboarding applications by customer segment.',
  list_customers: 'Show the customer list.',
  list_branches: 'List all branches.',
  list_applications: 'List onboarding applications.',
  list_transactions: 'List transactions.',
};

const CAPABILITY_HINT =
  'I can answer questions about onboarding, rejection and approval rates, branches, customer segments, and transaction value.';

export function capabilitySuggestions(): string[] {
  return SUGGESTED_QUESTIONS.slice(0, 4);
}

export function metaGuidance(question: string): string | null {
  if (
    /\b(how many|how much|show|list|count|customers?|branches?|applications?|transactions?|sme|retail|corporate)\b/i.test(
      question,
    )
  ) {
    return null;
  }
  const text = question
    .trim()
    .toLowerCase()
    .replace(/[!.?]+$/g, '');
  if (text.length === 0) {
    return `${CAPABILITY_HINT} Ask a question, or pick one of the suggestions.`;
  }
  if (
    /^(hi|hello|hey|good morning|good afternoon|good evening|namaste)$/.test(text) ||
    /^(hi|hello|hey)\b/.test(text)
  ) {
    return `Hello. ${CAPABILITY_HINT} Try one of the suggestions to get started.`;
  }
  if (/^(thanks|thank you|thx|ty|cheers)$/.test(text)) {
    return `You're welcome. ${CAPABILITY_HINT}`;
  }
  if (/^(help|what can you do|what can you answer|who are you)$/.test(text)) {
    return `${CAPABILITY_HINT} I only run allow-listed, read-only queries.`;
  }
  if (
    /^(what data do you have|what data is available|what tables|what can i ask|what do you know|describe the data|what is in the dataset)$/.test(
      text,
    )
  ) {
    return 'This demo covers branches, customers, onboarding applications, and transactions for 2025–2026. Ask for rates, trends, rankings, or a record list such as “show all customers”.';
  }
  return null;
}

export function templateQuestion(templateId: string): string {
  if (TEMPLATE_QUESTIONS[templateId]) return TEMPLATE_QUESTIONS[templateId];
  if (QUERY_TEMPLATES[templateId]?.label) return `${QUERY_TEMPLATES[templateId]?.label}?`;
  return 'Show the same analysis with one change.';
}

export function looksLikeInternalIdentifier(value: string): boolean {
  return (
    /[_:]/.test(value) ||
    /\b(constraint_plan|debit_value|onboarding:|transactions:|customers:)\b/.test(value)
  );
}

export function humanizeFollowUps(
  question: string,
  spec: QuerySpec,
  suggestions: string[],
): string[] {
  const cleaned = suggestions
    .map((item) => item.trim())
    .filter((item) => item.length > 0 && !looksLikeInternalIdentifier(item));
  if (cleaned.length > 0) return cleaned.slice(0, 3);
  return buildFollowUps(question, 'monthly_transaction_volume', spec).filter(
    (item) => !looksLikeInternalIdentifier(item),
  );
}

export function candidateFor(templateId: string): ClarificationCandidate {
  const template = QUERY_TEMPLATES[templateId];
  return {
    question: templateQuestion(templateId),
    label: template?.label ?? templateId,
    templateId,
  };
}

export function hasNamedDimension(text: string): boolean {
  return /\b(branch|segment|month|monthly|quarter|quarterly|year|yearly|city|channel|status|reason|customer|overall|total)\b/.test(
    text,
  );
}

export function underspecifiedDefault(text: string): string | null {
  if (hasNamedDimension(text)) return null;
  if (/\bwhy\b|\breason/.test(text)) return null;
  if (/\breject|\bdecline/.test(text) && !/\bapprov/.test(text)) {
    return 'rejection_rate_by_branch';
  }
  if (/\bapprov/.test(text) && !/\breject/.test(text) && !/\bonboard|\bapplication/.test(text)) {
    return 'approval_rate_by_branch';
  }
  if (/\bpending\b/.test(text)) return 'pending_by_branch';
  if (/\bcustomer\b/.test(text) && !/\btransaction|\bonboard|\bapplication/.test(text)) {
    return 'customers_by_segment';
  }
  if (/\btransaction\b/.test(text) && !/\btop\b|\baverage|\bavg\b|\bcustomer\b/.test(text)) {
    return 'monthly_transaction_volume';
  }
  if (/\bonboard|\bapplication/.test(text) && !/\breject|\bapprov|\bpending/.test(text)) {
    return 'monthly_onboarding_trend';
  }
  return null;
}

const BANKING_VOCAB = new Set([
  'onboard',
  'onboarding',
  'application',
  'applications',
  'reject',
  'rejection',
  'rejected',
  'decline',
  'declined',
  'approval',
  'approve',
  'approved',
  'pending',
  'customer',
  'customers',
  'client',
  'clients',
  'transaction',
  'transactions',
  'payment',
  'payments',
  'branch',
  'branches',
  'segment',
  'segments',
  'retail',
  'sme',
  'corporate',
  'channel',
  'channels',
  'city',
  'cities',
  'volume',
  'volumes',
  'rate',
  'rates',
  'kpi',
  'kpis',
  'value',
  'spend',
  'status',
  'reason',
  'reasons',
  'month',
  'monthly',
  'quarter',
  'quarterly',
  'year',
  'yearly',
  'top',
  'highest',
  'average',
  'avg',
  'compare',
  'overall',
  'total',
  'count',
  'counts',
  'office',
  'offices',
  'location',
  'locations',
  'mobile',
  'online',
  'atm',
  'active',
  'dormant',
  'closed',
  '2025',
  '2026',
]);

const CONTENT_STOP = new Set([
  'the',
  'a',
  'an',
  'of',
  'by',
  'for',
  'to',
  'in',
  'on',
  'and',
  'or',
  'show',
  'what',
  'which',
  'how',
  'many',
  'is',
  'are',
  'me',
  'please',
  'give',
  'list',
  'tell',
  'about',
  'with',
  'from',
  'were',
  'was',
  'do',
  'does',
  'did',
  'can',
  'you',
  'we',
  'our',
  'my',
  'all',
  'each',
  'per',
  'vs',
  'versus',
  'last',
  'only',
  'instead',
  'previous',
  'current',
  'this',
]);

export function looksLikeBankingQuestion(text: string): boolean {
  return /\b(onboard|application|reject|decline|approv|pending|customer|client|transaction|payment|branch|segment|retail|sme|corporate|channel|city|volume|rate|kpi)\b/.test(
    text,
  );
}

export function isMostlySupportedVocabulary(text: string): boolean {
  const tokens = text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 2 && !CONTENT_STOP.has(token));
  if (tokens.length === 0) return false;
  const unknown = tokens.filter((token) => !BANKING_VOCAB.has(token) && !/^\d+$/.test(token));
  return unknown.length === 0 || unknown.length / tokens.length <= 0.25;
}

export function buildAssumptions(
  _question: string,
  _templateId: string,
  spec: QuerySpec,
  usedDefault: boolean,
): string[] {
  const assumptions: string[] = [];
  if (spec.dimensions.length > 0) {
    assumptions.push(
      `Grouped by ${spec.dimensions.map((dimension) => dimension.replaceAll('_', ' ')).join(', ')}`,
    );
  }
  if (spec.dateField === 'decided') {
    assumptions.push('Dates use the decision date');
  } else if (spec.dataset === 'onboarding') {
    assumptions.push('Dates use the submission date');
  }

  const dateFrom = spec.filters.find((filter) => filter.field === 'date' && filter.op === 'gte');
  const dateTo = spec.filters.find((filter) => filter.field === 'date' && filter.op === 'lte');
  if (dateFrom || dateTo) {
    assumptions.push(`Dates ${dateFrom?.value ?? 'start'} to ${dateTo?.value ?? 'end'}`);
  } else if (spec.dataset !== 'branches') {
    assumptions.push('All available dates in the seeded dataset');
  }

  for (const filter of spec.filters) {
    if (filter.field === 'date') continue;
    const value = Array.isArray(filter.value) ? filter.value.join(', ') : String(filter.value);
    const verb = filter.op === 'nin' ? 'excluding' : 'limited to';
    assumptions.push(`${verb} ${value}`);
  }

  if (spec.limit !== undefined) {
    assumptions.push(`Showing up to ${spec.limit} rows`);
  }
  if (spec.shareOf) {
    assumptions.push('Also computed a share against the broader filter set');
  }
  if (usedDefault) {
    assumptions.push('Used a default grouping because the question did not name one');
  }
  return assumptions;
}

export function buildFollowUps(question: string, templateId: string, spec: QuerySpec): string[] {
  const entities = extractEntities(question);
  const followUps: string[] = [];
  const base = looksLikeInternalIdentifier(templateId)
    ? spec.dataset === 'transactions'
      ? 'Show transaction value'
      : spec.dataset === 'customers'
        ? 'How many customers are there'
        : 'Show onboarding applications'
    : templateQuestion(templateId).replace(/[.?]+$/, '');

  if (spec.dimensions.includes('branch') && !/\bsegment/.test(question.toLowerCase())) {
    if (templateId === 'rejection_rate_by_branch') {
      followUps.push('What is the rejection rate by customer segment?');
    } else if (templateId === 'approval_rate_by_branch') {
      followUps.push('What is the approval rate by customer segment?');
    } else {
      followUps.push(`${base} by segment instead`);
    }
  }
  if (spec.dimensions.includes('segment') && templateId === 'rejection_rate_by_segment') {
    followUps.push('Which branches have the highest rejection rate?');
  }
  if (!entities.dateFrom && spec.dataset !== 'customers' && spec.dataset !== 'branches') {
    followUps.push(`${base} for last quarter only`);
  }
  if (
    (templateId === 'top_customers_by_transaction_value' ||
      templateId === 'top_branches_by_transaction_value') &&
    (spec.limit ?? 5) === 5
  ) {
    followUps.push(
      templateId === 'top_customers_by_transaction_value'
        ? 'Show the top 10 customers by transaction value.'
        : 'Show the top 10 branches by transaction value.',
    );
  }
  return followUps.slice(0, 3);
}

export function mixedIntentCandidates(text: string): string[] | null {
  const families: string[] = [];
  if (/\breject|\bdecline/.test(text)) families.push('rejection');
  if (/\bapprov/.test(text)) families.push('approval');
  if (/\btransaction|\bpayment|\bspend/.test(text)) families.push('transaction');
  if (/\bonboard|\bapplication/.test(text) && !/\breject|\bdecline|\bapprov|\bpending/.test(text)) {
    families.push('onboarding');
  }
  const withoutSegment = text.replace(/\bcustomer segments?\b/g, 'segment');
  if (
    /\bcustomers?\b/.test(withoutSegment) &&
    !/\btransaction|\bonboard|\bapplication/.test(text)
  ) {
    families.push('customer');
  }
  if (families.length < 2) return null;

  const candidates: string[] = [];
  if (families.includes('rejection')) {
    candidates.push(/\bbranch/.test(text) ? 'rejection_rate_by_branch' : 'overall_rejection_rate');
  }
  if (families.includes('approval')) {
    candidates.push(/\bbranch/.test(text) ? 'approval_rate_by_branch' : 'approval_rate_by_segment');
  }
  if (families.includes('transaction')) candidates.push('monthly_transaction_volume');
  if (families.includes('onboarding')) candidates.push('monthly_onboarding_trend');
  if (families.includes('customer')) candidates.push('customers_by_segment');
  return candidates.slice(0, 3);
}

export function rateOnlyCandidates(text: string): string[] | null {
  if (!/\brate/.test(text)) return null;
  if (/\breject|\bapprov|\bdecline/.test(text)) return null;
  if (/\bbranch|\bsegment|\bmonth|\bquarter|\byear/.test(text)) return null;
  return ['overall_rejection_rate', 'approval_rate_by_segment', 'rejection_rate_by_branch'];
}

export function friendlyUnsupported(question: string, closest: string): string {
  const cleaned = closest.replace(/[.?!]+$/, '');
  if (!looksLikeBankingQuestion(question.toLowerCase())) {
    return `${CAPABILITY_HINT} Closest supported analysis: ${cleaned}.`;
  }
  return `I could not map that banking question with enough confidence. ${CAPABILITY_HINT} Closest supported analysis: ${cleaned}.`;
}
