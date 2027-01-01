import { describe, expect, it, vi } from 'vitest';
import { DEFAULT_GROQ_BASE_URL, DEFAULT_GROQ_MODEL, resolveLlmApiKey } from '../src/config.js';
import { LlmAnalyst, parseModelOutput } from '../src/nlu/llmAnalyst.js';
import {
  OpenAiCompatibleClient,
  chatCompletionsUrl,
  type FetchLike,
} from '../src/nlu/openaiClient.js';
import { compileQuery } from '../src/query/builder.js';
import { QuerySecurityError } from '../src/security/allowlist.js';

const context = {
  knownBranches: ['Mumbai Fort'],
  knownCities: ['Mumbai'],
};

const validSpec = {
  kind: 'query',
  rationale: 'Top customers by value',
  spec: {
    dataset: 'transactions',
    dimensions: ['customer'],
    measures: ['transaction_value', 'transaction_count'],
    filters: [{ field: 'segment', op: 'eq', value: 'Retail' }],
    orderBy: { measure: 'transaction_value', direction: 'desc' },
    limit: 5,
  },
};

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  });
}

function completion(content: string): unknown {
  return {
    choices: [{ message: { content } }],
  };
}

describe('OpenAI-compatible provider', () => {
  it('defaults Groq to the documented free chat-completions URL and model', () => {
    expect(DEFAULT_GROQ_BASE_URL).toBe('https://api.groq.com/openai/v1');
    expect(DEFAULT_GROQ_MODEL).toBe('openai/gpt-oss-120b');
    expect(chatCompletionsUrl(DEFAULT_GROQ_BASE_URL)).toBe(
      'https://api.groq.com/openai/v1/chat/completions',
    );
  });

  it('reads LLM_API_KEY and accepts GROQ_API_KEY as an alias', () => {
    expect(resolveLlmApiKey({ LLM_API_KEY: 'llm-primary' })).toBe('llm-primary');
    expect(resolveLlmApiKey({ GROQ_API_KEY: 'groq-alias' })).toBe('groq-alias');
    expect(resolveLlmApiKey({})).toBe('');
  });

  it('posts to the configured chat-completions endpoint and maps valid JSON to a QuerySpec', async () => {
    const fetchImpl = vi.fn<FetchLike>(async (url, init) => {
      expect(url).toBe('https://api.groq.com/openai/v1/chat/completions');
      expect(init?.method).toBe('POST');
      expect(init?.headers?.Authorization).toBe('Bearer test-key');
      const body = JSON.parse(String(init?.body)) as { model: string };
      expect(body.model).toBe('openai/gpt-oss-120b');
      return jsonResponse(completion(JSON.stringify(validSpec)));
    });

    const client = new OpenAiCompatibleClient({
      apiKey: 'test-key',
      baseUrl: DEFAULT_GROQ_BASE_URL,
      model: DEFAULT_GROQ_MODEL,
      timeoutMs: 5_000,
      fetchImpl,
    });
    const analyst = new LlmAnalyst({ name: 'openai-compatible', client });
    const interpretation = await analyst.interpret(
      'Show the top five retail customers by transaction value.',
      context,
    );

    expect(fetchImpl).toHaveBeenCalledOnce();
    expect(interpretation.kind).toBe('query');
    expect(interpretation.spec?.limit).toBe(5);
    const compiled = compileQuery(interpretation.spec);
    expect(compiled.sql.toLowerCase().startsWith('select')).toBe(true);
    expect(compiled.params).toContain('Retail');
    expect(compiled.sql).not.toContain('Retail');
  });

  it('tolerates fenced JSON from the model', async () => {
    const fetchImpl = vi.fn<FetchLike>(async () =>
      jsonResponse(
        completion(
          '```json\n{"dataset":"onboarding","dimensions":["branch"],"measures":["rejection_rate"],"filters":[]}\n```',
        ),
      ),
    );
    const analyst = new LlmAnalyst({
      name: 'openai-compatible',
      client: new OpenAiCompatibleClient({
        apiKey: 'test-key',
        baseUrl: DEFAULT_GROQ_BASE_URL,
        model: DEFAULT_GROQ_MODEL,
        timeoutMs: 5_000,
        fetchImpl,
      }),
    });
    const interpretation = await analyst.interpret('Which branches reject the most?', context);
    expect(interpretation.kind).toBe('query');
    expect(interpretation.spec?.measures).toEqual(['rejection_rate']);
  });

  it('rejects oversized model output safely', async () => {
    const analyst = new LlmAnalyst({
      name: 'openai-compatible',
      client: {
        async complete() {
          return `{"kind":"query","spec":${'x'.repeat(9000)}}`;
        },
      },
    });
    const interpretation = await analyst.interpret('Show monthly volume', context);
    expect(interpretation.kind).toBe('unsafe');
    expect(interpretation.spec).toBeNull();
  });

  it('rejects off-allow-list JSON before any query is compiled', () => {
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
  });

  it('falls back to the mock interpreter when the model id is invalid', async () => {
    const fetchImpl = vi.fn<FetchLike>(async () =>
      jsonResponse({ error: { message: 'The model `not-a-real-model` does not exist' } }, 404),
    );
    const analyst = new LlmAnalyst({
      name: 'openai-compatible',
      model: 'not-a-real-model',
      client: new OpenAiCompatibleClient({
        apiKey: 'test-key',
        baseUrl: DEFAULT_GROQ_BASE_URL,
        model: 'not-a-real-model',
        timeoutMs: 5_000,
        fetchImpl,
      }),
    });
    const interpretation = await analyst.interpret(
      'Show the top five customers by transaction value.',
      context,
    );
    expect(interpretation.kind).toBe('query');
    expect(interpretation.templateId).toBe('top_customers_by_transaction_value');
    expect(interpretation.rationale).toMatch(/mock interpreter/i);
  });
});
