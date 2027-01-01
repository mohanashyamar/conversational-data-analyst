import { beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { createApp } from '../src/app.js';
import { databaseFileExists } from '../src/db/connection.js';
import { MockAnalyst } from '../src/nlu/mockAnalyst.js';
import { ChainAnalyst } from '../src/nlu/chainAnalyst.js';
import { parseModelOutput, sanitizePlannerText } from '../src/nlu/llmAnalyst.js';
import { extractCompletionText } from '../src/nlu/openaiClient.js';
import { compileQuery } from '../src/query/builder.js';
import { executeCompiledQuery } from '../src/query/executor.js';
import { AnalystProviderError } from '../src/nlu/types.js';
import { answerNumbersMatchResults } from '../src/presentation/presenter.js';
import { clearAnswerCache } from '../src/pipeline/answerQuestion.js';

const app = createApp();
const analyst = new MockAnalyst();
const context = { knownBranches: [], knownCities: [] };

async function ask(
  question: string,
  history: Array<{ question: string; answerText?: string; spec?: unknown }> = [],
) {
  const response = await request(app).post('/api/ask').send({ question, history });
  expect(response.status).toBe(200);
  return response.body.data;
}

describe('live accuracy regressions', () => {
  beforeAll(() => {
    if (!databaseFileExists()) {
      throw new Error('Seed the database with `npm run seed` before running API tests.');
    }
    clearAnswerCache();
  });

  it('answers the typo last-quarter branch rejection question from decided rates', async () => {
    const data = await ask('whch brnch rejects most apps last qtr');
    expect(data.status).toBe('answered');
    expect(data.table.rows[0].branch).toBe('Jaipur MI Road');
    expect(data.table.rows[0].rejection_rate).toBe(36.84);
    const pune = data.table.rows.find((row: { branch: string }) => row.branch === 'Pune FC Road');
    expect(pune.rejection_rate).toBe(24.24);
    expect(pune.rejected_count).toBe(8);
    expect(data.answerText).toMatch(/Jaipur MI Road/);
    expect(data.answerText).toMatch(/36\.8%/);
    expect(data.answerText.toLowerCase()).toMatch(/highest/);
  });

  it('counts December 2026 customers for a Tamil-English mix', async () => {
    const data = await ask('last month customers evvalavu?');
    expect(data.status).toBe('answered');
    expect(data.table.rows[0].customer_count).toBe(79);
    expect(data.answerText).toMatch(/79/);
  });

  it('compares SME and Corporate transaction value by year and city', async () => {
    const data = await ask(
      'compare SME and Corporate transaction value 2025 vs 2026 for Chennai and Mumbai',
    );
    expect(data.status).toBe('answered');
    expect(data.table.rows.length).toBe(8);
    const mumbaiCorporate2026 = data.table.rows.find(
      (row: { segment: string; city: string; year: string }) =>
        row.segment === 'Corporate' && row.city === 'Mumbai' && row.year === '2026',
    );
    expect(mumbaiCorporate2026.transaction_value).toBe(479315964);
  });

  it('identifies SME as the fastest growing customer segment', async () => {
    const data = await ask('how many customers and which segment grows fastest');
    expect(data.status).toBe('answered');
    expect(data.answerText).toMatch(/SME/);
    expect(data.answerText).toMatch(/183/);
    expect(data.answerText).toMatch(/199/);
    expect(data.answerText).toMatch(/8\.74%/);
  });

  it('breaks 2026 transaction value down by channel despite typos', async () => {
    const data = await ask('shwo the totla transactoin value by channle in 2026');
    expect(data.status).toBe('answered');
    expect(data.table.rows[0].channel).toBe('online');
    expect(data.table.rows[0].transaction_value).toBe(484603397);
  });

  it('narrates the top three customers from the result rows', async () => {
    const data = await ask('top three customers by transaction value');
    expect(data.status).toBe('answered');
    expect(data.table.rows).toHaveLength(3);
    expect(data.table.rows[0].customer).toBe('Cascade Chemicals Ltd');
    expect(data.table.rows[0].transaction_count).toBe(39);
    expect(data.answerText).toMatch(/Cascade Chemicals Ltd/);
    expect(data.answerText).toMatch(/39/);
    expect(data.answerText).not.toMatch(/across 0 transactions/);
    expect(data.answerText.toLowerCase()).toMatch(/highest/);
  });

  it('looks up one customer by name', async () => {
    const data = await ask('Show me the details for customer Nikhil Iyer');
    expect(data.status).toBe('answered');
    expect(data.table.rows).toHaveLength(1);
    expect(data.table.rows[0].customer_number).toBe('CUST-000005');
    expect(data.table.rows[0].full_name).toBe('Nikhil Iyer');
  });

  it('keeps previous filters on SME and why follow-ups', async () => {
    const first = await ask('whch brnch rejects most apps last qtr');
    const sme = await ask('and for SME only?', [
      { question: first.question, answerText: first.answerText, spec: first.spec },
    ]);
    expect(sme.status).toBe('answered');
    expect(sme.explanation.filters.join(' ')).toMatch(/SME/);
    expect(sme.explanation.filters.join(' ')).toMatch(/2026-10-01/);

    const why = await ask('why?', [
      { question: sme.question, answerText: sme.answerText, spec: sme.spec },
    ]);
    expect(why.status).toBe('answered');
    expect(why.table.columns.map((column: { key: string }) => column.key)).toContain(
      'rejection_reason',
    );
    expect(why.explanation.filters.join(' ')).toMatch(/SME/);
    expect(why.explanation.filters.join(' ')).toMatch(/2026-10-01/);
  });

  it('accepts a messy but valid LLM plan after coercion', () => {
    const interpretation = parseModelOutput(
      JSON.stringify({
        kind: 'query',
        answer: 'Here is the channel breakdown.',
        spec: {
          dataset: 'transactions',
          dimensions: 'channel',
          measures: 'transaction_value',
          filters: [{ field: 'date', op: '>=', value: '2026-01-01' }],
          extra: true,
        },
      }),
    );
    expect(interpretation.spec?.dimensions).toEqual(['channel']);
    expect(interpretation.spec?.measures).toEqual(['transaction_value']);
    compileQuery(interpretation.spec);
  });

  it('does not treat reasoning prose as the completion text', () => {
    expect(
      extractCompletionText({
        choices: [
          {
            message: {
              content: null,
              reasoning: 'User asks for an explanation of the weather.',
            },
          },
        ],
      }),
    ).toBe('');
    expect(sanitizePlannerText('The user asked about weather today.', 'fallback')).toBe('fallback');
  });

  it('refuses a low-confidence mock fallback after every provider fails', async () => {
    const chain = new ChainAnalyst(
      [
        {
          name: 'groq',
          async interpret() {
            throw new AnalystProviderError('timeout');
          },
        },
      ],
      analyst,
    );
    const result = await chain.interpret('purple bananas in the lobby', context);
    expect(result.kind).toBe('unsupported');
    expect(result.rationale).toMatch(/couldn't answer that reliably/i);
  });

  it('post-validates narration numbers against result fields', () => {
    const spec = {
      dataset: 'transactions' as const,
      dimensions: ['customer' as const],
      measures: ['transaction_value' as const, 'transaction_count' as const],
      filters: [],
    };
    const compiled = compileQuery({
      ...spec,
      limit: 3,
      orderBy: { measure: 'transaction_value', direction: 'desc' },
    });
    const rows = executeCompiledQuery(compiled);
    expect(
      answerNumbersMatchResults('Cascade Chemicals Ltd has 39 transactions.', rows, spec),
    ).toBe(true);
    expect(answerNumbersMatchResults('invented 999999 customers', rows, spec)).toBe(false);
  });
});
