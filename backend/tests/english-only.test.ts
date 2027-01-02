import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { databaseFileExists } from '../src/db/connection.js';
import { isClearlyNonEnglish } from '../src/nlu/language.js';
import { clearAnswerCache } from '../src/pipeline/answerQuestion.js';

const app = createApp();

async function ask(question: string) {
  const response = await request(app).post('/api/ask').send({ question, history: [] });
  expect(response.status).toBe(200);
  return response.body.data;
}

describe('English-only replies', () => {
  beforeAll(() => {
    if (!databaseFileExists()) throw new Error('Seed the database first.');
    clearAnswerCache();
  });

  it('asks for English when the question is Tamil, Hindi, Hinglish, or Tanglish', async () => {
    const questions = [
      'Hyderabad-ல் எத்தனை pending applications?',
      'मुंबई में कितने ग्राहक हैं?',
      '2025 mein kitne corporate customers the?',
      'last month customers evvalavu?',
    ];
    for (const question of questions) {
      expect(isClearlyNonEnglish(question)).toBe(true);
      const data = await ask(question);
      expect(data.status).not.toBe('answered');
      expect(data.answerText).toMatch(/I can only help in English right now/);
      expect(data.answerText).toMatch(/How many customers are there in Hyderabad/);
      expect(data.suggestions.length).toBeGreaterThanOrEqual(2);
      expect(data.table?.rows?.length ?? 0).toBe(0);
    }
  });

  it('still answers English questions with Indian city names and lakh or crore', async () => {
    expect(isClearlyNonEnglish('How many customers are there in Hyderabad?')).toBe(false);
    expect(isClearlyNonEnglish('How many transactions above 5 lakh happened in Mumbai?')).toBe(
      false,
    );
    expect(isClearlyNonEnglish('What is the total value in crore for Pune in 2026?')).toBe(false);
    const data = await ask('How many customers are there in Hyderabad?');
    expect(data.status).toBe('answered');
    expect(data.table.rows[0].customer_count).toBeGreaterThan(0);
  });
});
