import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { databaseFileExists } from '../src/db/connection.js';
import { handleGracefully } from '../src/nlu/graceful.js';
import { preplanQuestion } from '../src/nlu/preplanner.js';
import { questionGuardMessage } from '../src/nlu/guards.js';
import { validateReadOnlySql } from '../src/query/safeSql.js';
import { clearAnswerCache } from '../src/pipeline/answerQuestion.js';
import { QuerySecurityError } from '../src/security/allowlist.js';

const app = createApp();

async function ask(question: string, history: Array<Record<string, unknown>> = []) {
  const response = await request(app).post('/api/ask').send({ question, history });
  expect(response.status).toBe(200);
  return response.body.data;
}

describe('graceful handling and LLM-first pipeline', () => {
  beforeAll(() => {
    if (!databaseFileExists()) throw new Error('Seed the database first.');
    clearAnswerCache();
  });

  it('does not treat ordinary words such as through as unknown places', () => {
    expect(
      questionGuardMessage(
        'How much money moved through branch-channel transfers in Bengaluru in May 2025?',
      ),
    ).toBeNull();
  });

  it('rewrites near-miss cities and answers with the correction note', async () => {
    const rewritten = handleGracefully('How many customers are there in Mumbi?');
    expect(rewritten.question).toBe('How many customers are there in Mumbi?');
    expect(rewritten.notes.join(' ')).toMatch(/I took mumbi to mean Mumbai/i);
    const data = await ask('How many customers are there in Mumbi?');
    expect(data.status).toBe('answered');
    expect(data.answerText).toMatch(/I took mumbi to mean Mumbai/i);
    expect(data.table.rows[0].customer_count).toBe(364);
    expect(data.interpretedAs).toMatch(/^Interpreted as:/);
  });

  it('lists valid options for a place with no close match and returns no number', async () => {
    const data = await ask('How many customers are there in Kochi?');
    expect(data.status).not.toBe('answered');
    expect(data.answerText).toMatch(/Kochi/);
    expect(data.answerText).toMatch(/Mumbai/);
    expect(data.answerText).not.toMatch(/1,?524/);
    expect(data.interpretedAs).toMatch(/^Interpreted as:/);
  });

  it('refuses impossible and out-of-range dates without a number', async () => {
    const future = await ask('How many customers joined in 2030?');
    expect(future.status).not.toBe('answered');
    expect(future.answerText).toMatch(/2025-01-01 to 2026-12-31/);
    expect(future.answerText).toMatch(/2026/);
    expect(future.suggestions.length).toBeGreaterThan(0);

    const invalid = await ask('How many customers joined on February 30 2026?');
    expect(invalid.status).not.toBe('answered');
    expect(invalid.answerText).toMatch(/not a real calendar date/);
  });

  it('suggests a nearby question when a field is missing', async () => {
    const data = await ask('What is the average credit score of customers in Pune?');
    expect(data.status).not.toBe('answered');
    expect(data.answerText).toMatch(/credit score/i);
    expect(data.suggestions.length).toBeGreaterThan(0);
  });

  it('explains contradictory filters and offers both readings', async () => {
    const data = await ask('How many applications were approved and rejected in 2026?');
    expect(data.status).toBe('clarify');
    expect(data.answerText).toMatch(/approved and rejected/);
    expect(data.suggestions.length).toBeGreaterThanOrEqual(2);
  });

  it('keeps the pre-planner off complex questions', () => {
    expect(
      preplanQuestion(
        'On which weekday were the most online transactions made by Retail customers in Delhi during 2026?',
      ),
    ).toBeNull();
    expect(
      preplanQuestion(
        'In Q2 2025, how many different Retail customers made online transactions at Pune FC Road?',
      ),
    ).toBeNull();
  });

  it('rejects unsafe SQL and accepts a single allow-listed SELECT', () => {
    expect(() => validateReadOnlySql('DELETE FROM customers')).toThrow(QuerySecurityError);
    expect(() => validateReadOnlySql('SELECT name FROM payroll')).toThrow(QuerySecurityError);
    expect(validateReadOnlySql('SELECT name FROM branches')).toMatch(/LIMIT/);
    expect(
      validateReadOnlySql('SELECT COUNT(*) AS n FROM customers WHERE status = "Active" LIMIT 1'),
    ).toMatch(/'Active'/);
  });

  it('shows an interpreted-as line and never leaks internal suggestion identifiers', async () => {
    const data = await ask('How many customers are booked at branches in Hyderabad?');
    expect(data.status).toBe('answered');
    expect(data.interpretedAs).toMatch(/^Interpreted as:/);
    expect(data.interpretedAs).toMatch(/customer/i);
    expect(data.interpretedAs).not.toMatch(/customer_count|occurred_at| eq /);
    for (const suggestion of data.suggestions ?? []) {
      expect(suggestion).not.toMatch(/constraint_plan|debit_value|:/);
    }
  });

  it('returns every rejection reason on a why follow-up', async () => {
    const first = await ask('whch brnch rejects most apps last qtr');
    const why = await ask('why?', [
      { question: first.question, answerText: first.answerText, spec: first.spec },
    ]);
    expect(why.status).toBe('answered');
    expect(why.table.rows.length).toBeGreaterThan(1);
  });
});
