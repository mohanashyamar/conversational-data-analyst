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
    expect(DEFAULT_GROK_MODEL).toBe('grok-4-latest');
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

  it('rejects malformed JSON safely', async () => {
    const analyst = new GrokAnalyst({ client: clientReturning('not-json') });
    const interpretation = await analyst.interpret('Show monthly volume', context);
    expect(interpretation.kind).toBe('unsafe');
    expect(interpretation.spec).toBeNull();
    expect(interpretation.rationale).toMatch(/JSON/i);
  });

  it('rejects oversized model output safely', async () => {
    const analyst = new GrokAnalyst({
      client: clientReturning(`{"kind":"query","spec":${'x'.repeat(9000)}}`),
    });
    const interpretation = await analyst.interpret('Show monthly volume', context);
    expect(interpretation.kind).toBe('unsafe');
    expect(interpretation.spec).toBeNull();
    expect(interpretation.rationale).toMatch(/size/i);
  });

  it('rejects SQL emitted by the model and never compiles it', async () => {
    const analyst = new GrokAnalyst({
      client: clientReturning('SELECT * FROM customers'),
    });
    const interpretation = await analyst.interpret('list customers', context);
    expect(interpretation.kind).toBe('unsafe');
    expect(interpretation.spec).toBeNull();
    expect(() => compileQuery(interpretation.spec)).toThrow();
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
    expect(interpretation.kind).toBe('unsafe');
    expect(interpretation.spec).toBeNull();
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
