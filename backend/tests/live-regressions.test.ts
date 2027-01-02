import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { databaseFileExists } from '../src/db/connection.js';
import { questionGuardMessage } from '../src/nlu/guards.js';
import { sanitizePlannerText } from '../src/nlu/llmAnalyst.js';
import { clearAnswerCache } from '../src/pipeline/answerQuestion.js';
import { providerCatalog } from '../src/nlu/registry.js';
import { recordAttempt, resetLedgerForTests, getLedgerEntry } from '../src/nlu/ledger.js';

const app = createApp();

async function ask(question: string) {
  const response = await request(app).post('/api/ask').send({ question });
  expect(response.status).toBe(200);
  return response.body.data;
}

describe('live verification regressions', () => {
  beforeAll(() => {
    if (!databaseFileExists()) throw new Error('Seed the database first.');
    clearAnswerCache();
  });

  it('looks up a unique customer and lists duplicate names', async () => {
    const unique = await ask('Show me the details for customer Nikhil Iyer');
    expect(unique.status).toBe('answered');
    expect(unique.table.rows).toHaveLength(1);
    expect(unique.table.rows[0].customer_number).toBe('CUST-000005');

    const duplicates = await ask('Show me the details for customer Northstar Steel Ltd');
    expect(duplicates.table.rows.length).toBeGreaterThan(1);
  });

  it('counts high-value mobile transactions in Bangalore', async () => {
    const data = await ask(
      'How many transactions above 5 lakh happened through mobile in Bangalore during 2026?',
    );
    expect(data.table.rows[0].transaction_count).toBe(35);
  });

  it('counts incomplete KYC rejections in 2026', async () => {
    const data = await ask(
      'How many applications were rejected because of incomplete KYC in 2026?',
    );
    expect(data.table.rows[0].rejected_count).toBe(15);
  });

  it('groups approved applications by decision month', async () => {
    const data = await ask(
      'Group applications by the month they were decided and count how many were approved in Q3 2026.',
    );
    expect(data.table.rows.map((row: { approved_count: number }) => row.approved_count)).toEqual([
      60, 63, 63,
    ]);
  });

  it('returns the Pune corporate share', async () => {
    const data = await ask(
      'How many corporate customers are active in Pune, and what percentage of all Pune customers is that?',
    );
    expect(data.answerText).toMatch(/10 of 135/);
    expect(data.answerText).toMatch(/7\.41%/);
  });

  it('does not treat ISO months as unknown places', () => {
    expect(questionGuardMessage('How many applications were submitted in 2025-01?')).toBeNull();
    expect(questionGuardMessage('How many applications were submitted in Q4 2026?')).toBeNull();
  });

  it('returns every month for monthly onboarding by segment', async () => {
    const data = await ask('Show monthly onboarding applications by customer segment.');
    const months = new Set(data.table.rows.map((row: { month: string }) => row.month));
    expect(months.size).toBe(24);
    expect(data.table.rows.length).toBe(72);
  });

  it('answers customer count and fastest segment growth together', async () => {
    const data = await ask('How many customers are there and which segment grows fastest?');
    expect(data.answerText).toMatch(/1,?524/);
    expect(data.answerText).toMatch(/183/);
    expect(data.answerText).toMatch(/199/);
    expect(data.answerText).toMatch(/8\.74%/);
  });

  it('compares this quarter with the same quarter last year', async () => {
    const data = await ask(
      'How many applications were submitted this quarter vs the same quarter last year?',
    );
    expect(data.answerText).toMatch(/273/);
    expect(data.table.rows).toHaveLength(2);
  });

  it('asks which metric for a vague performance question', async () => {
    const data = await ask('How are we doing?');
    expect(data.status).toBe('clarify');
    expect(data.answerText).toMatch(/metric/i);
    expect(data.answerText).not.toMatch(/Namaste|Sab theek/i);
    expect(data.suggestions.length).toBeGreaterThanOrEqual(2);
  });

  it('strips third-person planning text from clarifications', () => {
    expect(sanitizePlannerText('The user wants a comparison.', 'Please pick a metric.')).toBe(
      'Please pick a metric.',
    );
  });

  it('includes city names in a year by city summary', async () => {
    const data = await ask('Compare application counts for 2025 vs 2026 by city.');
    expect(data.answerText).toMatch(/Chennai|Mumbai|city/i);
    expect(data.table.rows.some((row: { city?: string }) => Boolean(row.city))).toBe(true);
  });

  it('states the total for a Chennai first-half how-many question', async () => {
    const data = await ask(
      'How many applications were there in Chennai in the first half of 2026?',
    );
    expect(data.answerText).toMatch(/43/);
  });

  it('lists override models in the provider catalog', () => {
    process.env.GROQ_MODELS = 'qwen/qwen3.8-27b,custom-override-model';
    const groq = providerCatalog().find((item) => item.id === 'groq');
    expect(groq?.models).toContain('custom-override-model');
    delete process.env.GROQ_MODELS;
  });

  it('puts payment and daily-cap failures on a long cooldown', () => {
    resetLedgerForTests();
    recordAttempt('sambanova', 'gpt-oss-120b', {
      ok: false,
      latencyMs: 10,
      error: '402 payment required',
      cooldownMs: 24 * 60 * 60 * 1000,
    });
    expect(getLedgerEntry('sambanova', 'gpt-oss-120b').cooldownUntil).toBeGreaterThan(
      Date.now() + 23 * 60 * 60 * 1000,
    );
  });
});
