import { beforeAll, describe, expect, it } from 'vitest';
import { contradictoryFilters } from '../src/nlu/contradiction.js';
import { inheritConversationState } from '../src/nlu/followUp.js';
import { answerQuestion, clearAnswerCache } from '../src/pipeline/answerQuestion.js';
import { databaseFileExists } from '../src/db/connection.js';
import { compileQuery } from '../src/query/builder.js';
import { executeCompiledQuery } from '../src/query/executor.js';

describe('v11 follow-ups, contradictions, and shares', () => {
  beforeAll(() => {
    if (!databaseFileExists()) throw new Error('Seed the database first.');
    clearAnswerCache();
  });

  it('keeps inherited filters when a follow-up only adds a branch', () => {
    const previous = {
      dataset: 'transactions' as const,
      dimensions: [],
      measures: ['transaction_count' as const],
      filters: [
        { field: 'status' as const, op: 'eq' as const, value: 'Dormant' },
        { field: 'channel' as const, op: 'eq' as const, value: 'branch' },
        { field: 'date' as const, op: 'gte' as const, value: '2026-08-15' },
        { field: 'date' as const, op: 'lte' as const, value: '2026-09-15' },
      ],
    };
    const next = inheritConversationState(
      'Only those at Pune FC Road, please.',
      {
        dataset: 'transactions',
        dimensions: [],
        measures: ['transaction_count'],
        filters: [{ field: 'branch', op: 'eq', value: 'Pune FC Road' }],
      },
      [{ question: 'previous', spec: previous }],
    );
    expect(next.filters).toEqual(
      expect.arrayContaining([
        { field: 'status', op: 'eq', value: 'Dormant' },
        { field: 'channel', op: 'eq', value: 'branch' },
        { field: 'branch', op: 'eq', value: 'Pune FC Road' },
      ]),
    );
  });

  it('treats a segment that is both included and excluded as a contradiction', () => {
    expect(
      contradictoryFilters({
        dataset: 'customers',
        dimensions: [],
        measures: ['customer_count'],
        filters: [
          { field: 'segment', op: 'eq', value: 'Retail' },
          { field: 'segment', op: 'nin', value: ['Retail'] },
        ],
      }),
    ).toMatch(/contradict/);
  });

  it('returns zero for a contradictory customer list', async () => {
    const { answer } = await answerQuestion(
      'List customers who are Retail but not Retail and who joined in 2026.',
    );
    expect(answer.answerText).toMatch(/\b0\b/);
    expect(answer.answerText).not.toMatch(/489/);
  });

  it('uses the same date column for a rejection-reason share', () => {
    const numerator = executeCompiledQuery(
      compileQuery({
        dataset: 'onboarding',
        dimensions: [],
        measures: ['application_count'],
        dateField: 'decided',
        filters: [
          { field: 'status', op: 'eq', value: 'rejected' },
          { field: 'rejection_reason', op: 'eq', value: 'Insufficient documents' },
          { field: 'date', op: 'gte', value: '2026-01-01' },
          { field: 'date', op: 'lte', value: '2026-06-30' },
        ],
      }),
    );
    const denominator = executeCompiledQuery(
      compileQuery({
        dataset: 'onboarding',
        dimensions: [],
        measures: ['application_count'],
        dateField: 'decided',
        filters: [
          { field: 'status', op: 'eq', value: 'rejected' },
          { field: 'date', op: 'gte', value: '2026-01-01' },
          { field: 'date', op: 'lte', value: '2026-06-30' },
        ],
      }),
    );
    expect(Number(numerator[0]?.application_count)).toBe(22);
    expect(Number(denominator[0]?.application_count)).toBe(70);
  });
});
