import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { databaseFileExists } from '../src/db/connection.js';
import { findUnknownPlace, questionGuardMessage } from '../src/nlu/guards.js';
import { handleGracefully } from '../src/nlu/graceful.js';
import { isClearlyNonEnglish } from '../src/nlu/language.js';
import { shareMatchKeys, userAskedForShare } from '../src/nlu/shareIntent.js';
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

  it('still answers English questions with Indian names and lakh', async () => {
    expect(isClearlyNonEnglish('How many transactions above 2 lakh happened in Jaipur?')).toBe(
      false,
    );
    const data = await ask('How many customers are there in Hyderabad?');
    expect(data.status).toBe('answered');
    expect(data.table.rows[0].customer_count).toBe(159);
  });
});
