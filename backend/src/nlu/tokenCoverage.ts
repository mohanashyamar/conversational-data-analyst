import type { QuerySpec } from '@cda/shared';
import { BRANCH_CATALOG, CITY_CATALOG } from './lexicon.js';
import { expandSynonyms } from './lexicon.js';
import { normalizeQuestion } from './extract.js';

const STOPWORDS = new Set(
  `
a an the and or of for to in on at by with from during between vs versus than
how many much what which who whom whose is are was were be been being do does did
show give list tell me my our their there here please just also only currently still
mein hain hai kya the kitne kitna kitni evvalavu vanakkam namaste
year years month months quarter quarters
compare comparison
details detail profile lookup find
joined join recorded happened sit came booked submitted
branch branches
because reason reasons
not non either each every all across
last this previous same first second six half
group grouped order descending ascending
percentage percent share
grows fastest growth
why now then that
decision decided approval disbursal disbursed
submission submitted applied
q1 q2 q3 q4
january february march april may june july august september october november december
jan feb mar apr jun jul aug sep oct nov dec
inclusive rupees money moved through weekday weekdays region regions
different distinct unique made waiting fraction number
north south east west
`
    .trim()
    .split(/\s+/),
);

const DATASET_WORDS: Record<QuerySpec['dataset'], string[]> = {
  customers: ['customer', 'customers', 'client', 'clients'],
  transactions: ['transaction', 'transactions', 'payment', 'payments'],
  onboarding: ['application', 'applications', 'onboarding'],
  branches: ['branch', 'branches'],
};

const MEASURE_WORDS: Record<string, string[]> = {
  customer_count: ['count', 'number', 'how'],
  application_count: ['count', 'counts', 'number'],
  approved_count: ['count', 'number', 'approved'],
  rejected_count: ['count', 'number', 'rejected', 'reject', 'rejection'],
  pending_count: ['count', 'number', 'pending'],
  transaction_count: ['count', 'number'],
  transaction_value: ['value', 'amount', 'total', 'volume', 'sum'],
  avg_transaction_value: ['average', 'avg', 'value', 'amount'],
  rejection_rate: ['rate', 'rejection', 'reject', 'rejects'],
  approval_rate: ['rate', 'approval'],
};

const DIMENSION_WORDS: Record<string, string[]> = {
  month: ['month', 'monthly', 'months'],
  quarter: ['quarter', 'quarterly', 'quarters'],
  year: ['year', 'yearly', 'years'],
  segment: ['segment', 'segments'],
  branch: ['branch', 'branches'],
  status: ['status'],
  customer: ['customer', 'customers'],
  channel: ['channel', 'channels'],
  city: ['city', 'cities'],
  rejection_reason: ['reason', 'reasons'],
  region: ['region', 'regions'],
  weekday: ['weekday', 'weekdays', 'day'],
};

const OPERATOR_WORDS: Record<string, string[]> = {
  lt: ['under', 'below', 'less'],
  lte: ['under', 'below', 'most'],
  gt: ['over', 'above', 'more'],
  gte: ['over', 'above', 'least', 'lakh', 'lakhs', 'crore', 'crores'],
};

function addTokens(target: Set<string>, values: Array<string | number>): void {
  for (const value of values) {
    for (const token of String(value)
      .toLowerCase()
      .split(/[^a-z0-9]+/)) {
      if (token) target.add(token);
    }
  }
}

export function leftoverTokens(question: string, spec?: QuerySpec): string[] {
  const text = expandSynonyms(normalizeQuestion(question));
  const consumed = new Set<string>([...STOPWORDS, 'bangalore', 'bombay', 'madras', 'calcutta']);

  if (spec) {
    for (const city of CITY_CATALOG) {
      if (
        spec.filters.some(
          (filter) =>
            filter.field === 'city' && String(filter.value).toLowerCase() === city.toLowerCase(),
        ) ||
        spec.dimensions.includes('city')
      ) {
        consumed.add(city.toLowerCase());
      }
    }
    for (const branch of BRANCH_CATALOG) {
      const used = spec.filters.some(
        (filter) => filter.field === 'branch' && String(filter.value) === branch.name,
      );
      if (used || spec.dimensions.includes('branch')) {
        for (const alias of branch.aliases) {
          for (const part of alias.split(' ')) consumed.add(part);
        }
      }
    }
  }

  if (spec) {
    for (const word of DATASET_WORDS[spec.dataset]) consumed.add(word);
    for (const measure of spec.measures) {
      for (const word of MEASURE_WORDS[measure] ?? []) consumed.add(word);
    }
    for (const dimension of spec.dimensions) {
      for (const word of DIMENSION_WORDS[dimension] ?? []) consumed.add(word);
    }
    if (
      spec.dimensions.includes('segment') ||
      spec.filters.some((filter) => filter.field === 'segment')
    ) {
      consumed.add('customer');
      consumed.add('customers');
    }
    if (spec.intent === 'list') {
      consumed.add('list');
      consumed.add('which');
      consumed.add('sit');
    }
    if (spec.limit) {
      consumed.add('top');
      consumed.add('three');
      consumed.add('five');
    }
    if (spec.orderBy) {
      consumed.add('top');
      consumed.add('highest');
      consumed.add('lowest');
      consumed.add('most');
    }
    for (const filter of spec.filters) {
      addTokens(consumed, Array.isArray(filter.value) ? filter.value : [filter.value]);
      if (filter.field === 'date') {
        consumed.add('2025');
        consumed.add('2026');
      }
      if (filter.field === 'amount') {
        for (const word of OPERATOR_WORDS[filter.op] ?? []) consumed.add(word);
        consumed.add('lakh');
        consumed.add('lakhs');
        consumed.add('crore');
        consumed.add('crores');
        consumed.add('than');
      }
      if (filter.field === 'status') {
        consumed.add(String(filter.value).toLowerCase());
        consumed.add('active');
        consumed.add('closed');
        consumed.add('dormant');
        consumed.add('pending');
        consumed.add('approved');
        consumed.add('rejected');
      }
      if (filter.field === 'region') consumed.add('region');
      if (filter.field === 'channel') consumed.add(String(filter.value).toLowerCase());
      if (filter.field === 'txn_type') {
        consumed.add(String(filter.value).toLowerCase());
        consumed.add(`${String(filter.value).toLowerCase()}s`);
      }
      if (filter.field === 'rejection_reason') {
        addTokens(consumed, [String(filter.value)]);
        consumed.add('incomplete');
        consumed.add('kyc');
        consumed.add('mismatch');
        consumed.add('duplicate');
        consumed.add('applications');
      }
      if (filter.field === 'segment' && filter.op === 'nin') {
        consumed.add('retail');
      }
    }
    if (spec.shareOf) {
      consumed.add('percentage');
      consumed.add('percent');
      consumed.add('share');
    }
    if (spec.filters.some((filter) => filter.field === 'weekday')) {
      consumed.add('saturday');
      consumed.add('sundays');
      consumed.add('sunday');
      consumed.add('saturdays');
      consumed.add('weekend');
      consumed.add('took');
      consumed.add('place');
    }
    if (spec.dateField === 'decided') {
      consumed.add('decided');
      consumed.add('decision');
    }
  }

  return text
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 2 && !consumed.has(token) && !/^\d+$/.test(token));
}

export function fullyConsumed(question: string, spec?: QuerySpec): boolean {
  return leftoverTokens(question, spec).length === 0;
}
