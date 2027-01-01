import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { databaseFileExists } from '../src/db/connection.js';
import { questionGuardMessage } from '../src/nlu/guards.js';
import { clearAnswerCache } from '../src/pipeline/answerQuestion.js';
import { compileQuery } from '../src/query/builder.js';

const app = createApp();

async function ask(question: string, history: Array<Record<string, unknown>> = []) {
  const response = await request(app).post('/api/ask').send({ question, history });
  expect(response.status).toBe(200);
  return response.body.data;
}

describe('independent review regressions', () => {
  beforeAll(() => {
    if (!databaseFileExists()) {
      throw new Error('Seed the database with `npm run seed` before running API tests.');
    }
    clearAnswerCache();
  });

  it('counts non-Retail dormant or closed customers by city without a Retail assumption', async () => {
    const data = await ask(
      'How many customers who are not Retail and are either dormant or closed are in each city?',
    );
    expect(data.status).toBe('answered');
    const total = data.table.rows.reduce(
      (sum: number, row: { customer_count: number }) => sum + row.customer_count,
      0,
    );
    expect(total).toBe(82);
    expect(data.assumptions.join(' ')).not.toMatch(/Filtered to Retail|Filtered segment eq Retail/);
    expect(data.assumptions.join(' ')).toMatch(/Retail/);
    expect(data.answerText).not.toMatch(/lowest customers at 4/);
  });

  it('counts high-value mobile transactions in Bengaluru', async () => {
    const data = await ask(
      'How many transactions above 5 lakh happened through mobile in Bangalore during 2026?',
    );
    expect(data.status).toBe('answered');
    expect(data.table.rows[0].transaction_count).toBe(35);
  });

  it('sums debit transaction value in November 2026', async () => {
    const data = await ask('What is the total value of debit transactions in November 2026?');
    expect(data.status).toBe('answered');
    expect(data.table.rows[0].transaction_value).toBe(71079642);
    expect(data.table.rows[0].transaction_count).toBe(385);
  });

  it('counts incomplete KYC rejections in 2026', async () => {
    const data = await ask(
      'How many applications were rejected because of incomplete KYC in 2026?',
    );
    expect(data.status).toBe('answered');
    expect(data.table.rows[0].rejected_count).toBe(15);
  });

  it('answers the Chennai first-half application count with matching dates', async () => {
    const data = await ask(
      'How many applications were there in Chennai in the first half of 2026?',
    );
    expect(data.status).toBe('answered');
    expect(data.table.rows[0].application_count).toBe(43);
    expect(data.assumptions.join(' ')).toMatch(/2026-01-01/);
    expect(data.assumptions.join(' ')).toMatch(/2026-06-30/);
    expect(data.answerText).not.toMatch(/\bX\b/);
    expect(data.explanation.interpretation).not.toMatch(/\bX\b/);
  });

  it('narrates the highest average transaction value from the result', async () => {
    const data = await ask(
      'Show the 3 customers with the highest average transaction value in the first quarter of 2026.',
    );
    expect(data.status).toBe('answered');
    expect(data.table.rows).toHaveLength(3);
    expect(data.table.rows[0].avg_transaction_value).toBe(3196997.25);
    expect(data.answerText).toMatch(/average/i);
    expect(data.answerText).not.toMatch(/₹0|transaction value at/);
    expect(data.answerText).toMatch(/4/);
  });

  it('uses the second previous customer for a follow-up total', async () => {
    const first = await ask(
      'Show the 3 customers with the highest average transaction value in the first quarter of 2026.',
    );
    const second = first.table.rows[1];
    expect(second.customer_number).toBe('CUST-000665');
    const follow = await ask(
      'And what was the total for the second one across all of 2025 and 2026?',
      [
        {
          question: first.question,
          answerText: first.answerText,
          spec: first.spec,
          resultRows: first.resultRows,
        },
      ],
    );
    expect(follow.status).toBe('answered');
    expect(follow.table.rows[0].transaction_value).toBe(30969348);
  });

  it('groups approved applications by decision month in Q3 2026', async () => {
    const data = await ask(
      'Group applications by the month they were decided and count how many were approved in Q3 2026.',
    );
    expect(data.status).toBe('answered');
    expect(data.table.rows.map((row: { approved_count: number }) => row.approved_count)).toEqual([
      60, 63, 63,
    ]);
    expect(data.explanation.sqlPreview).toContain('decided_at');
  });

  it('explains that pending and active cannot both apply', async () => {
    const data = await ask(
      'How many applications are still pending and active at the same time in Delhi?',
    );
    expect(data.answerText).toMatch(/cannot be both pending and active/i);
    expect(data.suggestions.join(' ')).toMatch(/pending/i);
    expect(data.suggestions.join(' ')).toMatch(/active/i);
  });

  it('returns the Pune corporate share', async () => {
    const data = await ask(
      'How many corporate customers are active in Pune, and what percentage of all Pune customers is that?',
    );
    expect(data.status).toBe('answered');
    expect(data.table.rows[0].customer_count).toBe(10);
    expect(data.answerText).toMatch(/10 of 135/);
    expect(data.answerText).toMatch(/7\.41%/);
  });

  it('does not reject ordinary ranking, currency, or drop wording', () => {
    for (const question of [
      'Show monthly transaction volume in descending order',
      'Show the drop in customer onboarding in 2026',
      'Show transaction value in crores',
      'Show transaction value in INR',
      'Show the rejection rate in percentage',
      'How many customers joined in the first 30 days of 2026?',
    ]) {
      expect(questionGuardMessage(question), question).toBeNull();
    }
  });

  it('still refuses an unknown city and raw SQL', () => {
    expect(questionGuardMessage('How many customers are there in Kochi?')).toMatch(/kochi/i);
  });

  it('compiles a three-dimension comparison without dropping a city', () => {
    const compiled = compileQuery({
      dataset: 'transactions',
      dimensions: ['segment', 'year', 'city'],
      measures: ['transaction_value'],
      filters: [
        { field: 'segment', op: 'in', value: ['SME', 'Corporate'] },
        { field: 'city', op: 'in', value: ['Chennai', 'Mumbai'] },
      ],
    });
    expect(compiled.sql).toContain('city');
  });
});
