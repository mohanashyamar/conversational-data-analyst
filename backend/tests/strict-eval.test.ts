import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { databaseFileExists, getReadOnlyDb } from '../src/db/connection.js';
import { leftoverTokens } from '../src/nlu/tokenCoverage.js';
import { preplanQuestion } from '../src/nlu/preplanner.js';
import { detectConstraints } from '../src/nlu/constraints.js';
import { questionGuardMessage } from '../src/nlu/guards.js';
import { sanitizePlannerText } from '../src/nlu/llmAnalyst.js';
import { clearAnswerCache } from '../src/pipeline/answerQuestion.js';
import { compileQuery } from '../src/query/builder.js';

const app = createApp();

async function ask(question: string) {
  const response = await request(app).post('/api/ask').send({ question });
  expect(response.status).toBe(200);
  return response.body.data;
}

describe('v6 structural regressions', () => {
  beforeAll(() => {
    if (!databaseFileExists()) throw new Error('Seed the database first.');
    clearAnswerCache();
  });

  it('lists West region branches without a grouping error', async () => {
    const data = await ask('Which branches sit in the West region?');
    expect(data.status).toBe('answered');
    const names = data.table.rows.map((row: { name: string }) => row.name).sort();
    expect(names).toEqual(['Ahmedabad CG Road', 'Mumbai Andheri', 'Mumbai Fort', 'Pune FC Road']);
  });

  it('counts Q2 2026 transfers instead of summing value', async () => {
    const data = await ask('How many transfer transactions happened in Q2 2026?');
    expect(data.table.rows[0].transaction_count).toBe(787);
  });

  it('counts 2026 online transactions', async () => {
    const data = await ask('How many online transactions were recorded in 2026?');
    expect(data.table.rows[0].transaction_count).toBe(2574);
  });

  it('counts closed SME customers', async () => {
    const data = await ask('How many SME customers are closed?');
    expect(data.table.rows[0].customer_count).toBe(11);
  });

  it.each([
    ['Retail', 857],
    ['SME', 328],
    ['Corporate', 131],
  ])('counts currently active %s customers', async (segment, expected) => {
    const data = await ask(`How many ${segment} customers are currently active?`);
    expect(data.table.rows[0].customer_count).toBe(expected);
  });

  it('refuses Kochi and January 2027 instead of returning the customer total', async () => {
    const kochi = await ask('How many customers are there in Kochi?');
    expect(kochi.status).toBe('unsupported');
    expect(kochi.answerText).toMatch(/kochi/i);
    expect(kochi.answerText).not.toMatch(/1,?524/);

    const future = await ask(
      'How many customers joined between 1 January 2027 and 15 January 2027?',
    );
    expect(future.status).toBe('unsupported');
    expect(future.answerText).toMatch(/2026-12-31|2027/);
    expect(future.answerText).not.toMatch(/1,?524/);
  });

  it('asks whether lowest or highest rejection was meant', async () => {
    const data = await ask('top 5 branches with lowest highest rejection');
    expect(data.status).toBe('clarify');
    expect(data.answerText).toMatch(/lowest/i);
    expect(data.answerText).toMatch(/highest/i);
  });

  it('counts South region SME address-mismatch rejections last quarter', async () => {
    const expected = (
      getReadOnlyDb()
        .prepare(
          `SELECT COUNT(*) AS n FROM onboarding_applications a JOIN branches b ON b.id = a.branch_id WHERE b.region = 'South' AND a.segment = 'SME' AND a.status = 'rejected' AND a.rejection_reason = 'Address mismatch' AND a.submitted_at >= '2026-10-01' AND a.submitted_at <= '2026-12-31'`,
        )
        .get() as { n: number }
    ).n;
    const data = await ask('SME rejections for address mismatch in the South region last quarter');
    expect(data.status).toBe('answered');
    expect(data.table.rows[0].rejected_count).toBe(expected);
  });

  it('uses a strict less-than filter for under 20 lakh', async () => {
    const data = await ask(
      'How many corporate online credit transactions were under 20 lakh in Bombay in Q1 2025?',
    );
    expect(data.status).toBe('answered');
    expect(data.table.rows[0].transaction_count).toBe(1);
    expect(data.spec.filters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'amount', op: 'lt', value: 2000000 }),
      ]),
    );
    const compiled = compileQuery(data.spec);
    expect(compiled.sql).toMatch(/amount < \?/);
  });

  it('keeps over 1 lakh as a greater-than amount filter', () => {
    const constraints = detectConstraints('ATM debits over 1 lakh in Kolkata in Q3 2026');
    expect(constraints).toEqual(
      expect.arrayContaining([expect.objectContaining({ kind: 'amount', value: 'gt:100000' })]),
    );
  });

  it('does not let the pre-planner answer when a content word is unused', () => {
    expect(leftoverTokens('How many customers are there in Kochi?').includes('kochi')).toBe(true);
    expect(preplanQuestion('How many customers are there in Kochi?')).toBeNull();
    expect(questionGuardMessage('How many customers are there in Kochi?')).toMatch(/kochi/i);
  });

  it('strips internal reasoning from refusals', () => {
    expect(
      sanitizePlannerText(
        'Wait, let me re-check. Address mismatch is not a known rejection reason.',
        'I could not map that question to this dataset.',
      ),
    ).toBe('I could not map that question to this dataset.');
  });
});
