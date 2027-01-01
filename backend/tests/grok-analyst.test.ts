import { describe, expect, it } from 'vitest';
import { DEFAULT_GROK_MODEL, resolveXaiApiKey } from '../src/config.js';
import { GrokAnalyst, parseModelOutput } from '../src/nlu/grokAnalyst.js';
import { xaiChatCompletionsUrl, type GrokClient } from '../src/nlu/grokClient.js';
import { compileQuery } from '../src/query/builder.js';
import { QuerySecurityError } from '../src/security/allowlist.js';

const context = {
  knownBranches: ['Mumbai Fort'],
  knownCities: ['Mumbai'],
};

function clientReturning(content: string): GrokClient {
  return {
    async complete() {
      return content;
    },
  };
}

const validSpec = {
  kind: 'query',
  rationale: 'Top customers by value',
  spec: {
    dataset: 'transactions',
    dimensions: ['customer'],
    measures: ['transaction_value', 'transaction_count'],
    filters: [{ field: 'segment', op: 'eq', value: 'sme' }],
    orderBy: { measure: 'transaction_value', direction: 'desc' },
    timeGrain: null,
    topN: 5,
    sort: { measure: 'transaction_value', direction: 'desc' },
  },
};

describe('Grok analyst', () => {
  it('defaults the xAI chat completions URL to api.x.ai', () => {
    expect(xaiChatCompletionsUrl('https://api.x.ai/v1')).toBe(
      'https://api.x.ai/v1/chat/completions',
    );
    expect(DEFAULT_GROK_MODEL).toBe('grok-4.7');
  });

  it('reads XAI_API_KEY and accepts GROK_API_KEY as an alias', () => {
    expect(resolveXaiApiKey({ XAI_API_KEY: 'xai-primary' })).toBe('xai-primary');
    expect(resolveXaiApiKey({ GROK_API_KEY: 'grok-alias' })).toBe('grok-alias');
    expect(resolveXaiApiKey({ XAI_API_KEY: 'xai-primary', GROK_API_KEY: 'grok-alias' })).toBe(
      'xai-primary',
    );
    expect(resolveXaiApiKey({})).toBe('');
  });

  it('turns valid Grok JSON into a QuerySpec and a parameterized SELECT', async () => {
    const analyst = new GrokAnalyst({ client: clientReturning(JSON.stringify(validSpec)) });
    const interpretation = await analyst.interpret(
      'Show the top five SME customers by transaction value.',
      context,
    );

    expect(interpretation.kind).toBe('query');
    expect(interpretation.spec?.dataset).toBe('transactions');
    expect(interpretation.spec?.limit).toBe(5);
    expect(interpretation.spec?.filters).toEqual([{ field: 'segment', op: 'eq', value: 'SME' }]);

    const compiled = compileQuery(interpretation.spec);
    expect(compiled.sql.toLowerCase().startsWith('select')).toBe(true);
    expect(compiled.sql).toContain('?');
    expect(compiled.sql).not.toContain('SME');
    expect(compiled.params).toContain('SME');
    expect(compiled.params).toContain(5);
  });

  it('accepts a bare QuerySpec and a fenced JSON payload', () => {
    const interpretation = parseModelOutput(
      '```json\n{"dataset":"onboarding","dimensions":["branch"],"measures":["rejection_rate"],"filters":[],"orderBy":{"measure":"rejection_rate","direction":"desc"}}\n```',
    );
    expect(interpretation.kind).toBe('query');
    expect(interpretation.spec?.measures).toEqual(['rejection_rate']);
  });

  it('folds timeGrain into an allow-listed dimension', () => {
    const interpretation = parseModelOutput(
      JSON.stringify({
        dataset: 'transactions',
        measures: ['transaction_value'],
        dimensions: [],
        filters: [],
        timeGrain: 'quarter',
      }),
    );
    expect(interpretation.spec?.dimensions).toEqual(['quarter']);
  });

  it('repairs invalid JSON once, then falls back to the mock analyst', async () => {
    let calls = 0;
    const analyst = new GrokAnalyst({
      client: {
        async complete() {
          calls += 1;
          return 'not-json';
        },
      },
    });
    const interpretation = await analyst.interpret('Show monthly transaction volume.', context);
    expect(calls).toBe(2);
    expect(interpretation.kind).toBe('query');
    expect(interpretation.spec).toBeTruthy();
    expect(interpretation.rationale).toMatch(/mock interpreter/i);
  });

  it('falls back after oversized model output', async () => {
    const analyst = new GrokAnalyst({
      client: clientReturning(`{"kind":"query","spec":${'x'.repeat(9000)}}`),
    });
    const interpretation = await analyst.interpret('Show monthly transaction volume.', context);
    expect(interpretation.kind).toBe('query');
    expect(interpretation.spec).toBeTruthy();
  });

  it('never compiles SQL emitted by the model', async () => {
    const analyst = new GrokAnalyst({
      client: clientReturning('SELECT * FROM customers'),
    });
    const interpretation = await analyst.interpret('list customers', context);
    expect(interpretation.spec?.intent).toBe('list');
    const compiled = compileQuery(interpretation.spec);
    expect(compiled.sql.toLowerCase()).not.toContain('select * from customers');
    expect(compiled.sql).toContain('?');
  });

  it('rejects unknown tables, columns, and values', () => {
    expect(() =>
      parseModelOutput(
        JSON.stringify({
          dataset: 'payroll',
          dimensions: [],
          measures: ['application_count'],
          filters: [],
        }),
      ),
    ).toThrow(QuerySecurityError);

    expect(() =>
      parseModelOutput(
        JSON.stringify({
          dataset: 'customers',
          dimensions: ['salary'],
          measures: ['customer_count'],
          filters: [],
        }),
      ),
    ).toThrow(QuerySecurityError);

    expect(() =>
      parseModelOutput(
        JSON.stringify({
          dataset: 'onboarding',
          dimensions: ['branch'],
          measures: ['application_count'],
          filters: [{ field: 'branch', op: 'eq', value: 'Unknown Branch' }],
        }),
      ),
    ).toThrow(QuerySecurityError);
  });

  it('rejects an off-allow-list column from a mocked model response', async () => {
    const analyst = new GrokAnalyst({
      client: clientReturning(
        JSON.stringify({
          kind: 'query',
          spec: {
            dataset: 'customers',
            dimensions: ['salary'],
            measures: ['customer_count'],
            filters: [],
          },
        }),
      ),
    });
    const interpretation = await analyst.interpret('Show customer salaries', context);
    expect(interpretation.spec?.dimensions ?? []).not.toContain('salary');
  });

  it('accepts a validated clarify response and does not execute a spec', () => {
    const interpretation = parseModelOutput(
      JSON.stringify({
        kind: 'clarify',
        rationale: 'This could mean rejection rate or approval rate.',
        candidates: [
          {
            question: 'What is the overall rejection rate?',
            label: 'Overall rejection rate',
            templateId: 'overall_rejection_rate',
          },
          {
            question: 'What is the approval rate by customer segment?',
            label: 'Approval rate by customer segment',
            templateId: 'approval_rate_by_segment',
          },
        ],
      }),
    );
    expect(interpretation.kind).toBe('clarify');
    expect(interpretation.spec).toBeNull();
    expect(interpretation.candidates).toHaveLength(2);
  });

  it('rejects clarify candidates that contain SQL', () => {
    expect(() =>
      parseModelOutput(
        JSON.stringify({
          kind: 'clarify',
          candidates: [
            { question: 'SELECT * FROM customers', label: 'Bad' },
            { question: 'What is the overall rejection rate?', label: 'Overall rejection rate' },
          ],
        }),
      ),
    ).toThrow(QuerySecurityError);
  });

  it('does not call the model for raw SQL questions', async () => {
    let called = false;
    const analyst = new GrokAnalyst({
      client: {
        async complete() {
          called = true;
          return '{}';
        },
      },
    });
    const interpretation = await analyst.interpret('DROP TABLE customers FROM db', context);
    expect(called).toBe(false);
    expect(interpretation.kind).toBe('unsafe');
  });
});
