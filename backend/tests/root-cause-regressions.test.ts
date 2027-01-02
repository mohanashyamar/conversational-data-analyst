import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { databaseFileExists } from '../src/db/connection.js';
import { findUnknownPlace, questionGuardMessage } from '../src/nlu/guards.js';
import { handleGracefully } from '../src/nlu/graceful.js';
import { isClearlyNonEnglish } from '../src/nlu/language.js';
import { shareMatchKeys, userAskedForShare } from '../src/nlu/shareIntent.js';
import { extractEntities } from '../src/nlu/extract.js';
import { reshapeScalarCount } from '../src/nlu/resultShape.js';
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

  it('reshapes a multi-row count into one scalar', () => {
    expect(
      reshapeScalarCount('How many dormant customers are there?', [
        { customer_count: 1 },
        { customer_count: 1 },
        { customer_count: 1 },
      ]),
    ).toEqual([{ customer_count: 3 }]);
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

  it('still answers English questions with Indian names and lakh', async () => {
    expect(isClearlyNonEnglish('How many transactions above 2 lakh happened in Jaipur?')).toBe(
      false,
    );
    const data = await ask('How many customers are there in Hyderabad?');
    expect(data.status).toBe('answered');
    expect(data.table.rows[0].customer_count).toBe(159);
  });
});
