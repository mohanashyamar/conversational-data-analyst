import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { databaseFileExists } from '../src/db/connection.js';
import { extractCompletionText } from '../src/nlu/openaiClient.js';
import { sanitizePlannerText } from '../src/nlu/llmAnalyst.js';
import { questionGuardMessage } from '../src/nlu/guards.js';
import { clearAnswerCache } from '../src/pipeline/answerQuestion.js';
import { buildPlannerSystemPrompt } from '../src/nlu/prompts.js';

const app = createApp();

async function ask(question: string) {
  const response = await request(app).post('/api/ask').send({ question });
  expect(response.status).toBe(200);
  return response.body.data;
}

describe('v7 live regressions', () => {
  beforeAll(() => {
    if (!databaseFileExists()) throw new Error('Seed the database first.');
    clearAnswerCache();
  });

  it('groups approved Q3 2026 applications by decision month', async () => {
    const data = await ask('Group Q3 2026 approved applications by the month of decision');
    expect(data.status).toBe('answered');
    expect(data.spec.dateField).toBe('decided');
    expect(data.table.rows.map((row: { approved_count: number }) => row.approved_count)).toEqual([
      60, 63, 63,
    ]);
    expect(data.explanation.sqlPreview).toContain('decided_at');
    expect(data.answerText).toMatch(/decision date/i);
  });

  it('keeps submission-month grouping when the user names submission dates', async () => {
    const data = await ask('Group Q3 2026 approved applications by the month of submission');
    expect(data.status).toBe('answered');
    expect(data.spec.dateField ?? 'submitted').toBe('submitted');
    expect(data.table.rows).toHaveLength(3);
    expect(data.table.rows.map((row: { approved_count: number }) => row.approved_count)).toEqual([
      59, 60, 63,
    ]);
    expect(data.answerText).toMatch(/submission date/i);
  });

  it('includes the requested Pune corporate share percentage', async () => {
    const data = await ask(
      'How many active corporate customers are in Pune, and what percentage of all Pune customers is that?',
    );
    expect(data.status).toBe('answered');
    expect(data.table.rows[0].customer_count).toBe(10);
    expect(data.answerText).toMatch(/7\.41%/);
    expect(data.spec.shareOf).toBeTruthy();
  });

  it('answers a rejected-application percentage instead of refusing the status word', async () => {
    const data = await ask('What percentage of applications were rejected in 2026?');
    expect(data.status).toBe('answered');
    expect(data.answerText).not.toMatch(/couldn't apply rejected/i);
    expect(data.table.rows[0].rejection_rate).toBe(16.92);
  });

  it('returns the combined SME West average without ranking customers', async () => {
    const data = await ask(
      'What is the average transaction value for SME customers in the West region?',
    );
    expect(data.status).toBe('answered');
    expect(data.spec.dimensions).toEqual([]);
    expect(data.table.rows[0].avg_transaction_value).toBe(54365.01);
    expect(data.spec.filters).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ field: 'segment', value: 'SME' }),
        expect.objectContaining({ field: 'region', value: 'West' }),
      ]),
    );
  });

  it('declines credit-score questions with a specific no-data explanation', async () => {
    const data = await ask('What is the average credit score by branch?');
    expect(data.status).toBe('unsupported');
    expect(data.answerText).toMatch(/does not include credit scores/i);
    expect(data.answerText).toMatch(/average transaction value/i);
    expect(questionGuardMessage('average credit score by branch')).toMatch(/credit scores/i);
  });

  it('never surfaces reasoning fields or think tags', () => {
    expect(
      extractCompletionText({
        choices: [
          {
            message: {
              content: '<think>region filters are unavailable</think>{"kind":"unsupported"}',
              reasoning: 'Wait, let me re-check the schema.',
            },
          },
        ],
      }),
    ).toBe('{"kind":"unsupported"}');
    expect(
      sanitizePlannerText(
        '<think>Let me check</think> Region filtering is unavailable.',
        'I could not map that question to this dataset.',
      ),
    ).toBe('Region filtering is unavailable.');
    expect(
      sanitizePlannerText(
        'Wait, let me re-check. Region filtering is unavailable.',
        'I could not map that question to this dataset.',
      ),
    ).toBe('I could not map that question to this dataset.');
  });

  it('tells the planner that region filters exist and which date column to use', () => {
    const prompt = buildPlannerSystemPrompt({ knownBranches: [], knownCities: [] });
    expect(prompt).toMatch(/Region filtering is available/);
    expect(prompt).toMatch(/dateField: use decided/);
    expect(prompt).toMatch(/shareOf/);
    expect(prompt).toMatch(/no credit score/);
  });
});
