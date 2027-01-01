import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { databaseFileExists } from '../src/db/connection.js';
import { extractEntities } from '../src/nlu/extract.js';
import { parseModelOutput } from '../src/nlu/llmAnalyst.js';
import { ChainAnalyst } from '../src/nlu/chainAnalyst.js';
import { AnalystProviderError } from '../src/nlu/types.js';
import { clearAnswerCache } from '../src/pipeline/answerQuestion.js';
import { compileQuery } from '../src/query/builder.js';

const app = createApp();

async function ask(question: string, history: Array<Record<string, unknown>> = []) {
  const response = await request(app).post('/api/ask').send({ question, history });
  expect(response.status).toBe(200);
  return response.body.data;
}

describe('v8 root-cause regressions', () => {
  beforeAll(() => {
    if (!databaseFileExists()) throw new Error('Seed the database first.');
    clearAnswerCache();
  });

  it('uses the submitted population as the denominator for a conditional rejection share', async () => {
    const data = await ask(
      'What percentage of the SME applications submitted in Hyderabad during 2025 were rejected because of insufficient documents?',
    );
    expect(data.status).toBe('answered');
    expect(data.answerText).toMatch(/2 of 27/);
    expect(data.answerText).toMatch(/7\.41%/);
    expect(data.answerText).not.toMatch(/100\.00%/);
  });

  it('uses all Mumbai Fort customers as the denominator for a 2026 join share', async () => {
    const data = await ask(
      'Out of all customers booked at Mumbai Fort, what share joined during 2026?',
    );
    expect(data.status).toBe('answered');
    expect(data.answerText).toMatch(/87 of 188/);
    expect(data.answerText).toMatch(/46\.28%/);
  });

  it('covers October through December instead of October only', async () => {
    expect(
      extractEntities(
        'Jaipur branch mein 2025 ke October se December tak kitne naye SME customers aaye?',
      ),
    ).toMatchObject({ dateFrom: '2025-10-01', dateTo: '2025-12-31' });
    const data = await ask(
      'Jaipur branch mein 2025 ke October se December tak kitne naye SME customers aaye?',
    );
    expect(data.status).toBe('answered');
    expect(data.answerText).toMatch(/\b2\b/);
  });

  it('keeps the decision-date basis on a why follow-up', async () => {
    const first = await ask('whch brnch rejects most apps last qtr');
    const sme = await ask('and for SME only?', [
      { question: first.question, answerText: first.answerText, spec: first.spec },
    ]);
    const why = await ask('why?', [
      {
        question: sme.question,
        answerText: sme.answerText,
        spec: { ...sme.spec, dateField: 'decided' },
      },
    ]);
    expect(why.status).toBe('answered');
    expect(why.spec.dateField).toBe('decided');
    expect(why.explanation.sqlPreview).toContain('decided_at');
    const duplicate = why.table.rows.find(
      (row: { rejection_reason: string }) => row.rejection_reason === 'Duplicate application',
    );
    expect(duplicate.rejected_count).toBe(5);
  });

  it('answers Kolkata ATM debit lists without dropping debit or city', async () => {
    const data = await ask('ATM debits over 1 lakh in Kolkata in Q3 2026');
    expect(data.status).toBe('answered');
    expect(data.answerText).not.toMatch(/couldn't apply debit/i);
    expect(data.table.rows[0].transaction_count).toBe(8);
  });

  it('does not drop Kolkata from a channel question', async () => {
    const data = await ask(
      'Which channel had the highest average transaction amount for SME customers in Kolkata in 2025?',
    );
    expect(data.status).toBe('answered');
    expect(JSON.stringify(data.spec)).toMatch(/Kolkata/);
    expect(data.table.rows[0].channel).toBe('mobile');
    expect(data.table.rows[0].avg_transaction_value).toBe(65145.87);
  });

  it('asks for clarification instead of dumping every customer', async () => {
    const data = await ask('Show me the recent stuff about those particular customers.');
    expect(data.status).toBe('clarify');
    expect(data.table?.rows?.length ?? 0).toBe(0);
  });

  it('counts weekend transactions in February 2026', async () => {
    const data = await ask(
      'How many transactions took place on Saturdays or Sundays in February 2026?',
    );
    expect(data.status).toBe('answered');
    expect(data.table.rows[0].transaction_count).toBe(144);
    expect(compileQuery(data.spec).sql).toContain("strftime('%w'");
  });

  it('returns the two cities with the fewest corporate credit transactions', async () => {
    const data = await ask(
      'Which two cities had the lowest number of credit transactions from Corporate customers in 2026?',
    );
    expect(data.status).toBe('answered');
    expect(data.answerText).not.toMatch(/orderBy/i);
    const cities = data.table.rows.map((row: { city: string }) => row.city);
    expect(cities.slice(0, 2)).toEqual(['Jaipur', 'Pune']);
  });

  it('accepts a null shareOf from the model', () => {
    const interpretation = parseModelOutput(
      JSON.stringify({
        kind: 'query',
        spec: {
          dataset: 'customers',
          dimensions: [],
          measures: ['customer_count'],
          filters: [{ field: 'city', op: 'eq', value: 'Pune' }],
          shareOf: null,
        },
      }),
    );
    expect(interpretation.spec?.shareOf).toBeUndefined();
  });

  it('returns a busy message instead of a mock answer when live providers fail', async () => {
    const chain = new ChainAnalyst(
      [
        {
          name: 'groq',
          async interpret() {
            throw new AnalystProviderError('429 rate limit');
          },
        },
      ],
      {
        name: 'mock',
        async interpret() {
          return {
            kind: 'query',
            confidence: 0.99,
            templateId: 'customers_by_segment',
            spec: {
              dataset: 'customers',
              dimensions: [],
              measures: ['customer_count'],
              filters: [],
            },
            rationale: 'mock',
            suggestions: [],
          };
        },
      },
    );
    const result = await chain.interpret('How many customers are there?', {
      knownBranches: [],
      knownCities: [],
    });
    expect(result.kind).toBe('unsupported');
    expect(result.rationale).toMatch(/AI providers are busy, please retry in a few seconds/);
    expect(result.spec).toBeNull();
  });

  it('hides technical validation errors from the user', async () => {
    const data = await ask(
      'Rank the three largest outgoing debit transactions made by dormant customers through the mobile channel in 2026.',
    );
    expect(data.answerText).not.toMatch(/Filter "|orderBy requires|not allowed on dataset/i);
  });
});
