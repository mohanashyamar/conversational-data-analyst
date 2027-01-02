import type { QuerySpec } from '@cda/shared';
import { CITY_CATALOG } from '../nlu/lexicon.js';
import type { Interpretation } from '../nlu/types.js';

function editDistance(left: string, right: string): number {
  const previous = Array.from({ length: left.length + 1 }, (_, index) => index);
  for (let row = 1; row <= right.length; row += 1) {
    let diagonal = previous[0] ?? 0;
    previous[0] = row;
    for (let column = 1; column <= left.length; column += 1) {
      const current = previous[column] ?? 0;
      const substitution = left[column - 1] === right[row - 1] ? 0 : 1;
      previous[column] = Math.min(
        (previous[column] ?? 0) + 1,
        (previous[column - 1] ?? 0) + 1,
        diagonal + substitution,
      );
      diagonal = current;
    }
  }
  return previous[left.length] ?? right.length;
}

function lookupQuestion(question: string): string {
  return question.replace(/\b[\p{L}]{5,}\b/gu, (token) => {
    const lower = token.toLowerCase();
    const maxDistance = lower.length >= 7 ? 2 : 1;
    let best: string | null = null;
    let bestDistance = maxDistance + 1;
    let ties = 0;
    for (const city of CITY_CATALOG) {
      const candidate = city.toLowerCase();
      if (Math.abs(candidate.length - lower.length) > maxDistance) continue;
      const distance = editDistance(lower, candidate);
      if (distance < bestDistance) {
        best = city;
        bestDistance = distance;
        ties = 1;
      } else if (distance === bestDistance) {
        ties += 1;
      }
    }
    return best && bestDistance > 0 && bestDistance <= maxDistance && ties === 1 ? best : token;
  });
}

function query(
  spec: QuerySpec,
  rationale = 'Stub planner returned the reference spec.',
): Interpretation {
  return {
    kind: 'query',
    confidence: 0.99,
    templateId: 'stub',
    spec,
    rationale,
    suggestions: [],
    provider: 'mock',
    providerLabel: 'Stub',
  };
}

function clarify(rationale: string, suggestions: string[]): Interpretation {
  return {
    kind: 'clarify',
    confidence: 0.95,
    templateId: null,
    spec: null,
    rationale,
    suggestions,
    candidates: suggestions.map((question) => ({ question, label: question })),
    provider: 'mock',
    providerLabel: 'Stub',
  };
}

const SPECS: Record<string, QuerySpec> = {
  'How many customers are booked at branches in Hyderabad?': {
    dataset: 'customers',
    dimensions: [],
    measures: ['customer_count'],
    filters: [{ field: 'city', op: 'eq', value: 'Hyderabad' }],
  },
  'How many customers are booked at branches in Kolkata?': {
    dataset: 'customers',
    dimensions: [],
    measures: ['customer_count'],
    filters: [{ field: 'city', op: 'eq', value: 'Kolkata' }],
  },
  'How many customers are booked at branches in Ahmedabad?': {
    dataset: 'customers',
    dimensions: [],
    measures: ['customer_count'],
    filters: [{ field: 'city', op: 'eq', value: 'Ahmedabad' }],
  },
  'How many customers are booked at branches in Jaipur?': {
    dataset: 'customers',
    dimensions: [],
    measures: ['customer_count'],
    filters: [{ field: 'city', op: 'eq', value: 'Jaipur' }],
  },
  'How many customers are booked at branches in Pune?': {
    dataset: 'customers',
    dimensions: [],
    measures: ['customer_count'],
    filters: [{ field: 'city', op: 'eq', value: 'Pune' }],
  },
  'What was the mobile channel transaction value during 2025?': {
    dataset: 'transactions',
    dimensions: [],
    measures: ['transaction_value'],
    filters: [
      { field: 'channel', op: 'eq', value: 'mobile' },
      { field: 'date', op: 'gte', value: '2025-01-01' },
      { field: 'date', op: 'lte', value: '2025-12-31' },
    ],
  },
  'What was the online channel transaction value during 2025?': {
    dataset: 'transactions',
    dimensions: [],
    measures: ['transaction_value'],
    filters: [
      { field: 'channel', op: 'eq', value: 'online' },
      { field: 'date', op: 'gte', value: '2025-01-01' },
      { field: 'date', op: 'lte', value: '2025-12-31' },
    ],
  },
  'What was the branch channel transaction value during 2025?': {
    dataset: 'transactions',
    dimensions: [],
    measures: ['transaction_value'],
    filters: [
      { field: 'channel', op: 'eq', value: 'branch' },
      { field: 'date', op: 'gte', value: '2025-01-01' },
      { field: 'date', op: 'lte', value: '2025-12-31' },
    ],
  },
  'What was the atm channel transaction value during 2025?': {
    dataset: 'transactions',
    dimensions: [],
    measures: ['transaction_value'],
    filters: [
      { field: 'channel', op: 'eq', value: 'atm' },
      { field: 'date', op: 'gte', value: '2025-01-01' },
      { field: 'date', op: 'lte', value: '2025-12-31' },
    ],
  },
  'How many Retail customers are dormant?': {
    dataset: 'customers',
    dimensions: [],
    measures: ['customer_count'],
    filters: [
      { field: 'segment', op: 'eq', value: 'Retail' },
      { field: 'status', op: 'eq', value: 'Dormant' },
    ],
  },
  'Which branches sit in the West region?': {
    dataset: 'branches',
    intent: 'list',
    dimensions: [],
    measures: [],
    columns: ['name', 'city', 'region'],
    filters: [{ field: 'region', op: 'eq', value: 'West' }],
    limit: 50,
  },
  'How many transfer transactions happened in Q2 2026?': {
    dataset: 'transactions',
    dimensions: [],
    measures: ['transaction_count'],
    filters: [
      { field: 'txn_type', op: 'eq', value: 'transfer' },
      { field: 'date', op: 'gte', value: '2026-04-01' },
      { field: 'date', op: 'lte', value: '2026-06-30' },
    ],
  },
  'How many 2025 applications were rejected for address mismatch?': {
    dataset: 'onboarding',
    dimensions: [],
    measures: ['rejected_count'],
    filters: [
      { field: 'status', op: 'eq', value: 'rejected' },
      { field: 'rejection_reason', op: 'eq', value: 'Address mismatch' },
      { field: 'date', op: 'gte', value: '2025-01-01' },
      { field: 'date', op: 'lte', value: '2025-12-31' },
    ],
  },
  'How many corporate customers joined in 2025?': {
    dataset: 'customers',
    dimensions: [],
    measures: ['customer_count'],
    filters: [
      { field: 'segment', op: 'eq', value: 'Corporate' },
      { field: 'date', op: 'gte', value: '2025-01-01' },
      { field: 'date', op: 'lte', value: '2025-12-31' },
    ],
  },
  'How many pending applications are there in Hyderabad?': {
    dataset: 'onboarding',
    dimensions: [],
    measures: ['pending_count'],
    filters: [
      { field: 'city', op: 'eq', value: 'Hyderabad' },
      { field: 'status', op: 'eq', value: 'pending' },
    ],
  },
  'What is the average online transaction amount?': {
    dataset: 'transactions',
    dimensions: [],
    measures: ['avg_transaction_value'],
    filters: [{ field: 'channel', op: 'eq', value: 'online' }],
  },
  'How many SME customers are closed?': {
    dataset: 'customers',
    dimensions: [],
    measures: ['customer_count'],
    filters: [
      { field: 'segment', op: 'eq', value: 'SME' },
      { field: 'status', op: 'eq', value: 'Closed' },
    ],
  },
  'How many onboarding applications came from North region branches?': {
    dataset: 'onboarding',
    dimensions: [],
    measures: ['application_count'],
    filters: [{ field: 'region', op: 'eq', value: 'North' }],
  },
  'Count pending applications at Mumbai Fort.': {
    dataset: 'onboarding',
    dimensions: [],
    measures: ['pending_count'],
    filters: [
      { field: 'branch', op: 'eq', value: 'Mumbai Fort' },
      { field: 'status', op: 'eq', value: 'pending' },
    ],
  },
  'Count pending applications at Pune FC Road.': {
    dataset: 'onboarding',
    dimensions: [],
    measures: ['pending_count'],
    filters: [
      { field: 'branch', op: 'eq', value: 'Pune FC Road' },
      { field: 'status', op: 'eq', value: 'pending' },
    ],
  },
  'Count pending applications at Chennai T Nagar.': {
    dataset: 'onboarding',
    dimensions: [],
    measures: ['pending_count'],
    filters: [
      { field: 'branch', op: 'eq', value: 'Chennai T Nagar' },
      { field: 'status', op: 'eq', value: 'pending' },
    ],
  },
  'Count pending applications at Delhi Connaught Place.': {
    dataset: 'onboarding',
    dimensions: [],
    measures: ['pending_count'],
    filters: [
      { field: 'branch', op: 'eq', value: 'Delhi Connaught Place' },
      { field: 'status', op: 'eq', value: 'pending' },
    ],
  },
  'How many Retail customers are currently active?': {
    dataset: 'customers',
    dimensions: [],
    measures: ['customer_count'],
    filters: [
      { field: 'segment', op: 'eq', value: 'Retail' },
      { field: 'status', op: 'eq', value: 'Active' },
    ],
  },
  'How many SME customers are currently active?': {
    dataset: 'customers',
    dimensions: [],
    measures: ['customer_count'],
    filters: [
      { field: 'segment', op: 'eq', value: 'SME' },
      { field: 'status', op: 'eq', value: 'Active' },
    ],
  },
  'How many Corporate customers are currently active?': {
    dataset: 'customers',
    dimensions: [],
    measures: ['customer_count'],
    filters: [
      { field: 'segment', op: 'eq', value: 'Corporate' },
      { field: 'status', op: 'eq', value: 'Active' },
    ],
  },
  'What is the total transaction value for East region branches in 2026?': {
    dataset: 'transactions',
    dimensions: [],
    measures: ['transaction_value'],
    filters: [
      { field: 'region', op: 'eq', value: 'East' },
      { field: 'date', op: 'gte', value: '2026-01-01' },
      { field: 'date', op: 'lte', value: '2026-12-31' },
    ],
  },
  'How many applications were rejected as duplicate applications?': {
    dataset: 'onboarding',
    dimensions: [],
    measures: ['rejected_count'],
    filters: [
      { field: 'status', op: 'eq', value: 'rejected' },
      { field: 'rejection_reason', op: 'eq', value: 'Duplicate application' },
    ],
  },
  'How many onboarding applications were submitted in 2025-01?': {
    dataset: 'onboarding',
    dimensions: [],
    measures: ['application_count'],
    filters: [
      { field: 'date', op: 'gte', value: '2025-01-01' },
      { field: 'date', op: 'lte', value: '2025-01-31' },
    ],
  },
  'How many onboarding applications were submitted in 2025-06?': {
    dataset: 'onboarding',
    dimensions: [],
    measures: ['application_count'],
    filters: [
      { field: 'date', op: 'gte', value: '2025-06-01' },
      { field: 'date', op: 'lte', value: '2025-06-30' },
    ],
  },
  'How many onboarding applications were submitted in 2026-02?': {
    dataset: 'onboarding',
    dimensions: [],
    measures: ['application_count'],
    filters: [
      { field: 'date', op: 'gte', value: '2026-02-01' },
      { field: 'date', op: 'lte', value: '2026-02-28' },
    ],
  },
  'How many onboarding applications were submitted in 2026-09?': {
    dataset: 'onboarding',
    dimensions: [],
    measures: ['application_count'],
    filters: [
      { field: 'date', op: 'gte', value: '2026-09-01' },
      { field: 'date', op: 'lte', value: '2026-09-30' },
    ],
  },
  'How many online transactions were recorded in 2026?': {
    dataset: 'transactions',
    dimensions: [],
    measures: ['transaction_count'],
    filters: [
      { field: 'channel', op: 'eq', value: 'online' },
      { field: 'date', op: 'gte', value: '2026-01-01' },
      { field: 'date', op: 'lte', value: '2026-12-31' },
    ],
  },
  'How many applications were approved in 2025?': {
    dataset: 'onboarding',
    dimensions: [],
    measures: ['approved_count'],
    filters: [
      { field: 'status', op: 'eq', value: 'approved' },
      { field: 'date', op: 'gte', value: '2025-01-01' },
      { field: 'date', op: 'lte', value: '2025-12-31' },
    ],
  },
  'What was the debit transaction value at Chennai branches?': {
    dataset: 'transactions',
    dimensions: [],
    measures: ['transaction_value'],
    filters: [
      { field: 'city', op: 'eq', value: 'Chennai' },
      { field: 'txn_type', op: 'eq', value: 'debit' },
    ],
  },
  'How many corporate online credit transactions were under 20 lakh in Bombay in Q1 2025?': {
    dataset: 'transactions',
    dimensions: [],
    measures: ['transaction_count'],
    filters: [
      { field: 'segment', op: 'eq', value: 'Corporate' },
      { field: 'channel', op: 'eq', value: 'online' },
      { field: 'txn_type', op: 'eq', value: 'credit' },
      { field: 'amount', op: 'lt', value: 2_000_000 },
      { field: 'city', op: 'eq', value: 'Mumbai' },
      { field: 'date', op: 'gte', value: '2025-01-01' },
      { field: 'date', op: 'lte', value: '2025-03-31' },
    ],
  },
  'ATM debits over 1 lakh in Kolkata in Q3 2026': {
    dataset: 'transactions',
    intent: 'list',
    dimensions: [],
    measures: [],
    columns: ['customer', 'amount', 'channel', 'txn_type', 'city', 'occurred_at'],
    filters: [
      { field: 'channel', op: 'eq', value: 'atm' },
      { field: 'txn_type', op: 'eq', value: 'debit' },
      { field: 'amount', op: 'gt', value: 100_000 },
      { field: 'city', op: 'eq', value: 'Kolkata' },
      { field: 'date', op: 'gte', value: '2026-07-01' },
      { field: 'date', op: 'lte', value: '2026-09-30' },
    ],
    limit: 50,
  },
  'How many approved applications in Q3 2026 grouped by decision month?': {
    dataset: 'onboarding',
    dimensions: ['month'],
    measures: ['approved_count'],
    filters: [
      { field: 'status', op: 'eq', value: 'approved' },
      { field: 'date', op: 'gte', value: '2026-07-01' },
      { field: 'date', op: 'lte', value: '2026-09-30' },
    ],
    dateField: 'decided',
    orderBy: { dimension: 'month', direction: 'asc' },
  },
  'How many active corporate customers are in Pune, and what percentage of all Pune customers is that?':
    {
      dataset: 'customers',
      dimensions: [],
      measures: ['customer_count'],
      filters: [
        { field: 'segment', op: 'eq', value: 'Corporate' },
        { field: 'status', op: 'eq', value: 'Active' },
        { field: 'city', op: 'eq', value: 'Pune' },
      ],
      shareOf: { filters: [{ field: 'city', op: 'eq', value: 'Pune' }] },
    },
  'What percentage of applications were rejected in 2026?': {
    dataset: 'onboarding',
    dimensions: [],
    measures: ['rejection_rate', 'rejected_count', 'application_count'],
    filters: [
      { field: 'date', op: 'gte', value: '2026-01-01' },
      { field: 'date', op: 'lte', value: '2026-12-31' },
    ],
  },
  'What is the average transaction value for SME customers in the West region?': {
    dataset: 'transactions',
    dimensions: [],
    measures: ['avg_transaction_value'],
    filters: [
      { field: 'segment', op: 'eq', value: 'SME' },
      { field: 'region', op: 'eq', value: 'West' },
    ],
  },
  'Counting by approval decision date, how many Retail applications from the South region got approved during October 2026?':
    {
      dataset: 'onboarding',
      dimensions: [],
      measures: ['approved_count'],
      filters: [
        { field: 'region', op: 'eq', value: 'South' },
        { field: 'segment', op: 'eq', value: 'Retail' },
        { field: 'status', op: 'eq', value: 'approved' },
        { field: 'date', op: 'gte', value: '2026-10-01' },
        { field: 'date', op: 'lte', value: '2026-10-31' },
      ],
      dateField: 'decided',
    },
  'Rank the three largest outgoing debit transactions made by dormant customers through the mobile channel in 2026.':
    {
      dataset: 'transactions',
      intent: 'list',
      dimensions: [],
      measures: [],
      columns: ['transaction_ref', 'customer', 'amount', 'channel', 'txn_type', 'occurred_at'],
      filters: [
        { field: 'status', op: 'eq', value: 'Dormant' },
        { field: 'channel', op: 'eq', value: 'mobile' },
        { field: 'txn_type', op: 'eq', value: 'debit' },
        { field: 'date', op: 'gte', value: '2026-01-01' },
        { field: 'date', op: 'lte', value: '2026-12-31' },
      ],
      orderBy: { column: 'amount', direction: 'desc' },
      limit: 3,
    },
  'Out of all customers booked at Mumbai Fort, what share joined during 2026?': {
    dataset: 'customers',
    dimensions: [],
    measures: ['customer_count'],
    filters: [
      { field: 'branch', op: 'eq', value: 'Mumbai Fort' },
      { field: 'date', op: 'gte', value: '2026-01-01' },
      { field: 'date', op: 'lte', value: '2026-12-31' },
    ],
    shareOf: { filters: [{ field: 'branch', op: 'eq', value: 'Mumbai Fort' }] },
  },
  'Give me the total value of online credit transactions in Chennai for 2025.': {
    dataset: 'transactions',
    dimensions: [],
    measures: ['transaction_value'],
    filters: [
      { field: 'channel', op: 'eq', value: 'online' },
      { field: 'txn_type', op: 'eq', value: 'credit' },
      { field: 'city', op: 'eq', value: 'Chennai' },
      { field: 'date', op: 'gte', value: '2025-01-01' },
      { field: 'date', op: 'lte', value: '2025-12-31' },
    ],
  },
  'Give me the total value of online credit transactions in Kolkata for 2026.': {
    dataset: 'transactions',
    dimensions: [],
    measures: ['transaction_value'],
    filters: [
      { field: 'channel', op: 'eq', value: 'online' },
      { field: 'txn_type', op: 'eq', value: 'credit' },
      { field: 'city', op: 'eq', value: 'Kolkata' },
      { field: 'date', op: 'gte', value: '2026-01-01' },
      { field: 'date', op: 'lte', value: '2026-12-31' },
    ],
  },
  'How many West region corporate applications in Q1 2026 were rejected for failed identity verification?':
    {
      dataset: 'onboarding',
      dimensions: [],
      measures: ['application_count'],
      filters: [
        { field: 'region', op: 'eq', value: 'West' },
        { field: 'segment', op: 'eq', value: 'Corporate' },
        { field: 'status', op: 'eq', value: 'rejected' },
        { field: 'rejection_reason', op: 'eq', value: 'Failed identity verification' },
        { field: 'date', op: 'gte', value: '2026-01-01' },
        { field: 'date', op: 'lte', value: '2026-03-31' },
      ],
    },
  'How many new SME customers joined Jaipur branches from October to December 2025?': {
    dataset: 'customers',
    dimensions: [],
    measures: ['customer_count'],
    filters: [
      { field: 'city', op: 'eq', value: 'Jaipur' },
      { field: 'segment', op: 'eq', value: 'SME' },
      { field: 'date', op: 'gte', value: '2025-10-01' },
      { field: 'date', op: 'lte', value: '2025-12-31' },
    ],
  },
  'wat was teh avrage size of SME debit transaktons throuogh brach channel in Hyderabad during 2026?':
    {
      dataset: 'transactions',
      dimensions: [],
      measures: ['avg_transaction_value'],
      filters: [
        { field: 'segment', op: 'eq', value: 'SME' },
        { field: 'txn_type', op: 'eq', value: 'debit' },
        { field: 'channel', op: 'eq', value: 'branch' },
        { field: 'city', op: 'eq', value: 'Hyderabad' },
        { field: 'date', op: 'gte', value: '2026-01-01' },
        { field: 'date', op: 'lte', value: '2026-12-31' },
      ],
    },
  'Which month of 2025 had the fewest onboarding applications submitted across the whole bank?': {
    dataset: 'onboarding',
    dimensions: ['month'],
    measures: ['application_count'],
    filters: [
      { field: 'date', op: 'gte', value: '2025-01-01' },
      { field: 'date', op: 'lte', value: '2025-12-31' },
    ],
    orderBy: { measure: 'application_count', direction: 'asc' },
  },
  'What percentage of the SME applications submitted in Hyderabad during 2025 were rejected because of insufficient documents?':
    {
      dataset: 'onboarding',
      dimensions: [],
      measures: ['application_count'],
      filters: [
        { field: 'segment', op: 'eq', value: 'SME' },
        { field: 'city', op: 'eq', value: 'Hyderabad' },
        { field: 'date', op: 'gte', value: '2025-01-01' },
        { field: 'date', op: 'lte', value: '2025-12-31' },
        { field: 'rejection_reason', op: 'eq', value: 'Insufficient documents' },
      ],
      shareOf: {
        filters: [
          { field: 'segment', op: 'eq', value: 'SME' },
          { field: 'city', op: 'eq', value: 'Hyderabad' },
          { field: 'date', op: 'gte', value: '2025-01-01' },
          { field: 'date', op: 'lte', value: '2025-12-31' },
        ],
      },
    },
  'Between 10 February 2026 and 20 March 2026 inclusive, how many ATM transactions by Retail customers were at most 50,000 rupees in Ahmedabad or Pune?':
    {
      dataset: 'transactions',
      dimensions: [],
      measures: ['transaction_count'],
      filters: [
        { field: 'channel', op: 'eq', value: 'atm' },
        { field: 'segment', op: 'eq', value: 'Retail' },
        { field: 'amount', op: 'lte', value: 50000 },
        { field: 'city', op: 'in', value: ['Ahmedabad', 'Pune'] },
        { field: 'date', op: 'gte', value: '2026-02-10' },
        { field: 'date', op: 'lte', value: '2026-03-20' },
      ],
    },
  'What fraction of applications submitted at Chennai T Nagar in 2026 is still waiting for a decision?':
    {
      dataset: 'onboarding',
      dimensions: [],
      measures: ['application_count'],
      filters: [
        { field: 'status', op: 'eq', value: 'pending' },
        { field: 'branch', op: 'eq', value: 'Chennai T Nagar' },
        { field: 'date', op: 'gte', value: '2026-01-01' },
        { field: 'date', op: 'lte', value: '2026-12-31' },
      ],
      shareOf: {
        filters: [
          { field: 'branch', op: 'eq', value: 'Chennai T Nagar' },
          { field: 'date', op: 'gte', value: '2026-01-01' },
          { field: 'date', op: 'lte', value: '2026-12-31' },
        ],
      },
    },
  'Which three reasons accounted for the most rejected Retail applications in the South region, based on decisions made across 2025 and 2026?':
    {
      dataset: 'onboarding',
      dimensions: ['rejection_reason'],
      measures: ['rejected_count'],
      filters: [
        { field: 'segment', op: 'eq', value: 'Retail' },
        { field: 'region', op: 'eq', value: 'South' },
        { field: 'date', op: 'gte', value: '2025-01-01' },
        { field: 'date', op: 'lte', value: '2026-12-31' },
      ],
      dateField: 'decided',
      orderBy: { measure: 'rejected_count', direction: 'desc' },
      limit: 3,
    },
  'How much money moved through branch-channel transfers in Bengaluru in May 2025?': {
    dataset: 'transactions',
    dimensions: [],
    measures: ['transaction_value'],
    filters: [
      { field: 'channel', op: 'eq', value: 'branch' },
      { field: 'txn_type', op: 'eq', value: 'transfer' },
      { field: 'city', op: 'eq', value: 'Bengaluru' },
      { field: 'date', op: 'gte', value: '2025-05-01' },
      { field: 'date', op: 'lte', value: '2025-05-31' },
    ],
  },
  'How many dormant customers in Kolkata joined in 2026?': {
    dataset: 'customers',
    dimensions: [],
    measures: ['customer_count'],
    filters: [
      { field: 'city', op: 'eq', value: 'Kolkata' },
      { field: 'status', op: 'eq', value: 'Dormant' },
      { field: 'date', op: 'gte', value: '2026-01-01' },
      { field: 'date', op: 'lte', value: '2026-12-31' },
    ],
  },
  'How many Retail customers joined Chennai T Nagar in 2025?': {
    dataset: 'customers',
    dimensions: [],
    measures: ['customer_count'],
    filters: [
      { field: 'branch', op: 'eq', value: 'Chennai T Nagar' },
      { field: 'segment', op: 'eq', value: 'Retail' },
      { field: 'date', op: 'gte', value: '2025-01-01' },
      { field: 'date', op: 'lte', value: '2025-12-31' },
    ],
  },
  'shw me teh nuber of custmers with clsed status in teh East reigon': {
    dataset: 'customers',
    dimensions: [],
    measures: ['customer_count'],
    filters: [
      { field: 'status', op: 'eq', value: 'Closed' },
      { field: 'region', op: 'eq', value: 'East' },
    ],
  },
  'On which weekday were the most online transactions made by Retail customers in Delhi during 2026?':
    {
      dataset: 'transactions',
      dimensions: ['weekday'],
      measures: ['transaction_count'],
      filters: [
        { field: 'channel', op: 'eq', value: 'online' },
        { field: 'segment', op: 'eq', value: 'Retail' },
        { field: 'city', op: 'eq', value: 'Delhi' },
        { field: 'date', op: 'gte', value: '2026-01-01' },
        { field: 'date', op: 'lte', value: '2026-12-31' },
      ],
      orderBy: { measure: 'transaction_count', direction: 'desc' },
      limit: 1,
    },
  'For customers who joined in 2025, compare the number still active in the North region with the number still active in the East region.':
    {
      dataset: 'customers',
      dimensions: ['region'],
      measures: ['customer_count'],
      filters: [
        { field: 'status', op: 'eq', value: 'Active' },
        { field: 'region', op: 'in', value: ['North', 'East'] },
        { field: 'date', op: 'gte', value: '2025-01-01' },
        { field: 'date', op: 'lte', value: '2025-12-31' },
      ],
    },
  'In Q2 2025, how many different Retail customers made online transactions at Pune FC Road?': {
    dataset: 'transactions',
    dimensions: [],
    measures: ['customer_count'],
    filters: [
      { field: 'segment', op: 'eq', value: 'Retail' },
      { field: 'channel', op: 'eq', value: 'online' },
      { field: 'branch', op: 'eq', value: 'Pune FC Road' },
      { field: 'date', op: 'gte', value: '2025-04-01' },
      { field: 'date', op: 'lte', value: '2025-06-30' },
    ],
  },
  'How many customers are there in Mumbai?': {
    dataset: 'customers',
    dimensions: [],
    measures: ['customer_count'],
    filters: [{ field: 'city', op: 'eq', value: 'Mumbai' }],
  },
  'How many customers are booked in Bengaluru?': {
    dataset: 'customers',
    dimensions: [],
    measures: ['customer_count'],
    filters: [{ field: 'city', op: 'eq', value: 'Bengaluru' }],
  },
  'SME rejections for address mismatch in the South region last quarter': {
    dataset: 'onboarding',
    dimensions: [],
    measures: ['rejected_count'],
    filters: [
      { field: 'segment', op: 'eq', value: 'SME' },
      { field: 'status', op: 'eq', value: 'rejected' },
      { field: 'rejection_reason', op: 'eq', value: 'Address mismatch' },
      { field: 'region', op: 'eq', value: 'South' },
      { field: 'date', op: 'gte', value: '2026-10-01' },
      { field: 'date', op: 'lte', value: '2026-12-31' },
    ],
  },
};

export function stubInterpretation(question: string): Interpretation {
  if (/approved and rejected/i.test(question)) {
    return clarify(
      'An application cannot be both approved and rejected. Which count do you want?',
      [
        'How many applications were approved in 2026?',
        'How many applications were rejected in 2026?',
      ],
    );
  }
  if (/lowest/i.test(question) && /highest/i.test(question)) {
    return clarify(
      'Do you want the branches with the lowest rejection rate or the highest rejection rate?',
      [
        'Which branches have the highest rejection rate?',
        'Which branches have the lowest rejection rate?',
      ],
    );
  }
  const spec = SPECS[question] ?? SPECS[lookupQuestion(question)];
  if (!spec) {
    return {
      kind: 'unsupported',
      confidence: 0,
      templateId: null,
      spec: null,
      rationale: 'The stub planner has no spec for that question.',
      suggestions: [],
      provider: 'mock',
      providerLabel: 'Stub',
    };
  }
  return query(spec);
}
