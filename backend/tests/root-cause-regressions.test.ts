import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { databaseFileExists } from '../src/db/connection.js';
import { findUnknownPlace, questionGuardMessage } from '../src/nlu/guards.js';
import { handleGracefully } from '../src/nlu/graceful.js';
import { isClearlyNonEnglish } from '../src/nlu/language.js';
import {
  describeSharePopulation,
  shareDenominatorSpec,
  shareMatchKeys,
  userAskedForShare,
} from '../src/nlu/shareIntent.js';
import { validateQuerySpec } from '../src/query/validateSpec.js';
import { QuerySecurityError } from '../src/security/allowlist.js';
import { extractEntities } from '../src/nlu/extract.js';
import { expectedResultShape, reshapeScalarCount, shapeMismatch } from '../src/nlu/resultShape.js';
import { plainInterpretation } from '../src/presentation/presenter.js';
import { sqlInterpretation } from '../src/presentation/sqlInterpretation.js';
import { validateReadOnlySql } from '../src/query/safeSql.js';
import { executeReadOnlySql } from '../src/query/safeSql.js';
import { toPercentPoints } from '../src/presentation/units.js';
import { clearAnswerCache } from '../src/pipeline/answerQuestion.js';

const app = createApp();

async function ask(question: string) {
  const response = await request(app).post('/api/ask').send({ question, history: [] });
  expect(response.status).toBe(200);
  return response.body.data;
}

describe('root-cause regressions', () => {
  beforeAll(() => {
    if (!databaseFileExists()) throw new Error('Seed the database first.');
    clearAnswerCache();
  });

  it('keeps percent and ratio on one declared scale', () => {
    expect(toPercentPoints(12.7471, 'ratio')).toBeCloseTo(1274.71, 2);
    expect(toPercentPoints(1274.71, 'percent')).toBe(1274.71);
  });

  it('does not treat a plain count question as a share request', async () => {
    expect(userAskedForShare('How many active corporate customers are in Pune?')).toBe(false);
    const data = await ask('How many active corporate customers are in Pune?');
    expect(data.status).toBe('answered');
    expect(data.spec?.shareOf).toBeUndefined();
    expect(data.answerText).not.toMatch(/%/);
  });

  it('matches customer shares by customer number when names can repeat', () => {
    expect(
      shareMatchKeys({
        dataset: 'transactions',
        dimensions: ['customer'],
        measures: ['transaction_value'],
        filters: [],
      }),
    ).toEqual(['customer', 'customer_number']);
  });

  it('does not rewrite an unknown multiword branch into a different branch', () => {
    const question = 'How many customers are booked at Pune MG Road branch?';
    const graceful = handleGracefully(question);
    expect(graceful.question).toBe(question);
    expect(graceful.block?.message ?? '').toMatch(/Pune MG Road/);
    expect(graceful.block?.message ?? '').not.toMatch(/Bengaluru MG Road has/);
  });

  it('does not treat the question word before branch as a city', () => {
    expect(findUnknownPlace('Which branch has the highest rejection rate?')).toBeNull();
    expect(questionGuardMessage('Which branch has the highest rejection rate?')).toBeNull();
    expect(findUnknownPlace('What branch received the most applications in 2026?')).toBeNull();
  });

  it('returns one count for a how-many question', async () => {
    const data = await ask('How many dormant retail customers are there?');
    expect(data.status).toBe('answered');
    expect(data.table.rows).toHaveLength(1);
    expect(data.table.rows[0].customer_count).toBe(88);
  });

  it('includes both sides of a comparison', async () => {
    const data = await ask('Compare retail and SME onboarding volumes.');
    expect(data.status).toBe('answered');
    expect(data.answerText).toMatch(/Retail/i);
    expect(data.answerText).toMatch(/SME/i);
  });

  it('asks for English when the question uses another script', async () => {
    expect(isClearlyNonEnglish('Сколько клиентов в Mumbai?')).toBe(true);
    expect(isClearlyNonEnglish('How many customers are there in Hyderabad?')).toBe(false);
    const data = await ask('Сколько клиентов в Mumbai?');
    expect(data.status).not.toBe('answered');
    expect(data.answerText).toMatch(/I can only help in English right now/);
  });

  it('accepts safe aggregate SQL with quoted values and table aliases', () => {
    const sql = validateReadOnlySql(
      'SELECT applications.status, COUNT(*) AS n FROM onboarding_applications applications WHERE applications.status = "approved" GROUP BY applications.status',
    );
    expect(sql).toMatch(/LIMIT/);
    expect(sql).toMatch(/'approved'/);
    const rows = executeReadOnlySql(
      'SELECT lower(city) AS city FROM branches WHERE region = "East"',
    );
    expect(rows).toHaveLength(1);
    expect(() => validateReadOnlySql('SELECT salary FROM customers LIMIT 5')).toThrow(
      /not allow-listed/,
    );
    expect(() => validateReadOnlySql('DELETE FROM customers')).toThrow();
  });

  it('does not sum a ranked grouped result into one total', () => {
    const rows = [
      { weekday: 'Monday', transaction_count: 20 },
      { weekday: 'Tuesday', transaction_count: 18 },
    ];
    expect(
      expectedResultShape('Which weekday had the most transactions?', null, rows, 'ranking'),
    ).toBe('ranking');
    expect(reshapeScalarCount('Which weekday had the most transactions?', rows)).toBeNull();
    expect(
      shapeMismatch('Which weekday had the most transactions?', null, rows, 'ranking'),
    ).toBeNull();
  });

  it('treats a one-row count as a scalar and does not add non-additive rates', () => {
    expect(
      shapeMismatch('How many customers are there?', null, [{ customer_count: 12 }], 'scalar'),
    ).toBeNull();
    expect(
      reshapeScalarCount('What is the rejection rate by branch?', [
        { branch: 'Pune FC Road', rejection_rate: 10 },
        { branch: 'Mumbai Fort', rejection_rate: 20 },
      ]),
    ).toBeNull();
  });

  it('describes CTE SQL and typed filters in plain language', () => {
    const interpretation = plainInterpretation({
      dataset: 'transactions',
      dimensions: [],
      measures: ['transaction_count'],
      filters: [{ field: 'amount', op: 'lt', value: 200000 }],
    });
    expect(interpretation).toMatch(/amount at most 200000/);
    expect(interpretation).not.toMatch(/submission dates|decision dates/);
    const data = executeReadOnlySql(
      'WITH monthly AS (SELECT COUNT(*) AS n FROM transactions) SELECT n FROM monthly',
    );
    expect(data[0]?.n).toBeGreaterThan(0);
  });

  it('describes SQL filters, separate date ranges, grouping, and ranking without SQL fragments', () => {
    const text = sqlInterpretation(
      "WITH scoped AS (SELECT id FROM transactions) SELECT b.city, COUNT(*) AS n FROM transactions t JOIN branches b ON b.id = t.branch_id WHERE b.city = 'Pune' AND t.channel = 'atm' AND ((t.occurred_at >= '2026-01-01' AND t.occurred_at <= '2026-03-31') OR (t.occurred_at >= '2026-07-01' AND t.occurred_at <= '2026-09-30')) GROUP BY b.city HAVING COUNT(id) >= 1 ORDER BY n DESC LIMIT 5",
    );
    expect(text).toMatch(/city is Pune/);
    expect(text).toMatch(/channel is atm/);
    expect(text).toMatch(/from 2026-01-01 to 2026-03-31/);
    expect(text).toMatch(/from 2026-07-01 to 2026-09-30/);
    expect(text).not.toMatch(/from 2026-01-01 to 2026-09-30/);
    expect(text).toMatch(/grouped by city/);
    expect(text).toMatch(/ranked from highest to lowest/);
    expect(text).toMatch(/at least 1/);
    expect(text).not.toMatch(/HAVING|COUNT\(|scoped|occurred_at|GROUP BY/i);
  });

  it('corrects a unique misspelt city and still rejects an unknown branch', async () => {
    expect(extractEntities('How many customers are there in Kolka?').cities).toEqual(['Kolkata']);
    const data = await ask('How many customers are there in Kolka?');
    expect(data.status).toBe('answered');
    expect(data.table.rows[0].customer_count).toBe(138);
    const unknown = await ask('How many customers are booked at Pune MG Road branch?');
    expect(unknown.status).not.toBe('answered');
    expect(unknown.answerText).toMatch(/Pune MG Road/);
  });

  it('says when a branch breakdown has only one matching branch', async () => {
    const data = await ask('How many customers are in the East region?');
    expect(data.status).toBe('answered');
    expect(data.answerText).toMatch(/Only one branch matched/);
  });

  it('builds a share denominator without the numerator status condition', () => {
    const denominator = shareDenominatorSpec({
      dataset: 'onboarding',
      dimensions: [],
      measures: ['approved_count'],
      filters: [
        { field: 'city', op: 'eq', value: 'Pune' },
        { field: 'status', op: 'eq', value: 'approved' },
      ],
      shareOf: {
        filters: [
          { field: 'city', op: 'eq', value: 'Pune' },
          { field: 'status', op: 'eq', value: 'approved' },
        ],
      },
    });
    expect(denominator.measures).toEqual(['application_count']);
    expect(denominator.filters).toEqual([{ field: 'city', op: 'eq', value: 'Pune' }]);
  });

  it('lists every matching branch in a regional breakdown', async () => {
    const data = await ask('How many customers are in the West region?');
    expect(data.status).toBe('answered');
    expect(data.answerText).not.toMatch(/Only one branch matched/);
    expect(data.answerText).toMatch(/Mumbai Fort/);
    expect(data.answerText).toMatch(/Pune FC Road/);
  });

  it('lets a misspelt multi-word branch reach the answer path', async () => {
    const graceful = handleGracefully(
      'How many customers are booked at Kolkatta Park Street branch?',
    );
    expect(graceful.block).toBeUndefined();
    const unknown = handleGracefully('How many customers are booked at Pune MG Road branch?');
    expect(unknown.block?.message ?? '').toMatch(/Pune MG Road/);
  });

  it('accepts a query with more than one CTE and rejects broken SQL without throwing a raw database error', () => {
    expect(
      validateReadOnlySql(
        'WITH a AS (SELECT id FROM branches), b AS (SELECT id FROM customers) SELECT COUNT(*) AS n FROM b',
      ),
    ).toMatch(/LIMIT/);
    expect(() => executeReadOnlySql('SELECT missing_column FROM customers LIMIT 1')).toThrow(
      QuerySecurityError,
    );
  });

  it('accepts a null date field when the plan has no date filter', () => {
    const spec = validateQuerySpec({
      dataset: 'customers',
      dimensions: [],
      measures: ['customer_count'],
      filters: [],
      dateField: null,
    });
    expect(spec.dateField).toBeUndefined();
  });

  it('keeps tests on the mock provider and a temporary ledger', () => {
    expect(process.env.AI_PROVIDER).toBe('mock');
    expect(process.env.GROQ_API_KEY).toBe('');
    expect(process.env.PROVIDER_LEDGER_PATH).toMatch(/cda-test-ledger/);
  });

  it('describes a share population in plain English', () => {
    const text = describeSharePopulation({
      dataset: 'customers',
      dimensions: [],
      measures: ['customer_count'],
      filters: [{ field: 'city', op: 'eq', value: 'Pune' }],
      shareOf: { filters: [{ field: 'city', op: 'eq', value: 'Pune' }] },
    });
    expect(text).toBe('customers in Pune');
    expect(text).not.toMatch(/\beq\b/);
  });

  it('does not publish precomputed model numbers in the interpretation', async () => {
    const { parseModelOutput } = await import('../src/nlu/llmAnalyst.js');
    const parsed = parseModelOutput(
      JSON.stringify({
        kind: 'query',
        answer: 'There were 0 customers and the ratio was 0.0.',
        rationale: 'Count customers and compare the requested share.',
        spec: {
          dataset: 'customers',
          dimensions: [],
          measures: ['customer_count'],
          filters: [{ field: 'city', op: 'eq', value: 'Pune' }],
        },
      }),
    );
    expect(parsed.rationale).not.toMatch(/\b0 customers\b/);
    const data = await ask('How many customers are there in Pune?');
    expect(data.interpretedAs).not.toMatch(/\b0 customers\b|\b0\.0\b/);
    expect(data.interpretedAs).toMatch(/Pune/);
  });

  it('lets a follow-up replace one status with another', async () => {
    const first = await request(app)
      .post('/api/ask')
      .send({ question: 'How many closed customers are there?', history: [] });
    expect(first.status).toBe(200);
    const follow = await request(app)
      .post('/api/ask')
      .send({
        question:
          'Change the customer status from closed to active, keep the other filters, and count them.',
        history: [
          {
            question: 'How many closed customers are there?',
            answerText: first.body.data.answerText,
            spec: first.body.data.spec,
            context: first.body.data.context,
          },
        ],
      });
    expect(follow.status).toBe(200);
    expect(follow.body.data.answerText).not.toMatch(/cannot be both active and closed/i);
    expect(follow.body.data.status).toBe('answered');
    expect(follow.body.data.table.rows[0].customer_count).toBe(1316);
  });

  it('still explains a true contradictory plan', async () => {
    const data = await ask('List customers who are Retail but not Retail and who joined in 2026.');
    expect(data.answerText).toMatch(/contradict|both conditions|0/i);
  });

  it('explains that satisfaction data is unavailable', async () => {
    const data = await ask('What is the average customer satisfaction in Mumbai?');
    expect(data.status).not.toBe('answered');
    expect(data.answerText).toMatch(/satisfaction/i);
    expect(data.suggestions.length).toBeGreaterThan(0);
  });

  it('still answers English questions with Indian names and lakh', async () => {
    expect(isClearlyNonEnglish('How many transactions above 2 lakh happened in Jaipur?')).toBe(
      false,
    );
    const data = await ask('How many customers are there in Hyderabad?');
    expect(data.status).toBe('answered');
    expect(data.table.rows[0].customer_count).toBe(159);
  });
});
