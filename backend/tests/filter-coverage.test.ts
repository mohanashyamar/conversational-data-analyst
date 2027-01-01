import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { databaseFileExists } from '../src/db/connection.js';
import { detectConstraints, missingConstraints } from '../src/nlu/constraints.js';
import { preplanQuestion } from '../src/nlu/preplanner.js';
import { clearAnswerCache } from '../src/pipeline/answerQuestion.js';
import { sanitizePlannerText } from '../src/nlu/llmAnalyst.js';

const app = createApp();

async function ask(question: string) {
  const response = await request(app).post('/api/ask').send({ question });
  expect(response.status).toBe(200);
  return response.body.data;
}

describe('filter coverage', () => {
  beforeAll(() => {
    if (!databaseFileExists()) throw new Error('Seed the database first.');
    clearAnswerCache();
  });

  it.each([
    ['What was the mobile channel transaction value during 2025?', 170990773],
    ['What was the online channel transaction value during 2025?', 140616914],
    ['What was the branch channel transaction value during 2025?', 133294684],
    ['What was the atm channel transaction value during 2025?', 130567437],
  ])('filters %s', async (question, expected) => {
    const data = await ask(question);
    expect(data.status).toBe('answered');
    expect(data.table.rows[0].transaction_value).toBe(expected);
    expect(data.spec.filters).toEqual(
      expect.arrayContaining([expect.objectContaining({ field: 'channel' })]),
    );
  });

  it('counts corporate customers onboarded in 2025 from the Hindi question', async () => {
    const data = await ask('2025 mein kitne corporate customers the?');
    expect(data.table.rows[0].customer_count).toBe(78);
  });

  it('sums debit transactions at Chennai branches only', async () => {
    const data = await ask('What was the debit transaction value at Chennai branches?');
    expect(data.table.rows[0].transaction_value).toBe(88460626);
  });

  it('returns the North region application total with a branch breakdown', async () => {
    const data = await ask('How many onboarding applications came from North region branches?');
    expect(data.table.rows[0].application_count).toBe(370);
    expect(data.answerText).toMatch(/370/);
    expect(data.answerText).toMatch(/Delhi Connaught Place/);
    expect(data.answerText).toMatch(/Jaipur MI Road/);
  });

  it('counts 2025 address-mismatch rejections', async () => {
    const data = await ask('How many 2025 applications were rejected for address mismatch?');
    expect(data.table.rows[0].rejected_count).toBe(28);
  });

  it('sums East region transaction value in 2026', async () => {
    const data = await ask('What is the total transaction value for East region branches in 2026?');
    expect(data.table.rows[0].transaction_value).toBe(222556083);
  });

  it('labels year, city, and segment in the comparison summary', async () => {
    const data = await ask(
      'Compare SME and Corporate transaction value 2025 vs 2026 for Chennai and Mumbai.',
    );
    expect(data.answerText).toMatch(/Corporate Mumbai 2026|Corporate Chennai 2026|SME Mumbai/);
  });

  it('removes lowest-highest clarification wording', () => {
    expect(sanitizePlannerText('lowest highest rejection', 'Which metric should I use?')).toBe(
      'Which metric should I use?',
    );
  });

  it('states the Delhi pending and active contradiction first', async () => {
    const data = await ask(
      'How many applications are still pending and active at the same time in Delhi?',
    );
    expect(data.answerText.startsWith('An application cannot be both pending and active')).toBe(
      true,
    );
    expect(data.suggestions.length).toBeGreaterThanOrEqual(2);
  });

  it('never lets the pre-planner answer when a detected entity is unmapped', () => {
    const questions = [
      'What was the mobile channel transaction value during 2025?',
      '2025 mein kitne corporate customers the?',
      'What was the debit transaction value at Chennai branches?',
      'How many onboarding applications came from North region branches?',
      'How many 2025 applications were rejected for address mismatch?',
      'What is the total transaction value for East region branches in 2026?',
    ];
    for (const question of questions) {
      const planned = preplanQuestion(question);
      expect(planned?.kind, question).toBe('query');
      expect(planned?.spec, question).toBeTruthy();
      if (planned?.spec) {
        expect(missingConstraints(question, planned.spec), question).toEqual([]);
        expect(detectConstraints(question).length, question).toBeGreaterThan(0);
      }
    }
  });
});
