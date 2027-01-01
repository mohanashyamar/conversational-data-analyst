import { describe, expect, it } from 'vitest';
import {
  DEFAULT_GEMINI_BASE_URL,
  DEFAULT_GEMINI_MODEL,
  DEFAULT_GROQ_BASE_URL,
  DEFAULT_GROQ_MODEL,
  DEFAULT_OPENROUTER_BASE_URL,
  DEFAULT_OPENROUTER_MODEL,
  parseProviderList,
  resolveConfiguredProviders,
  resolveGeminiApiKey,
  resolveOpenRouterApiKey,
} from '../src/config.js';
import { ChainAnalyst } from '../src/nlu/chainAnalyst.js';
import { LlmAnalyst } from '../src/nlu/llmAnalyst.js';
import { MockAnalyst } from '../src/nlu/mockAnalyst.js';
import {
  AnalystProviderError,
  type Analyst,
  type AnalystContext,
  type Interpretation,
} from '../src/nlu/types.js';

const context: AnalystContext = { knownBranches: [], knownCities: [] };

function stubAnalyst(name: string, impl: Analyst['interpret']): Analyst {
  return { name, interpret: impl };
}

const queryResult: Interpretation = {
  kind: 'query',
  confidence: 0.9,
  templateId: 'approval_rate_by_segment',
  spec: {
    dataset: 'onboarding',
    dimensions: ['segment'],
    measures: ['approval_rate'],
    filters: [],
  },
  rationale: 'Approval rate by segment',
  suggestions: [],
  provider: 'gemini',
  providerLabel: 'Gemini',
};

describe('provider chain', () => {
  it('uses documented default base URLs and model names', () => {
    expect(DEFAULT_GROQ_BASE_URL).toBe('https://api.groq.com/openai/v1');
    expect(DEFAULT_GROQ_MODEL).toBe('openai/gpt-oss-120b');
    expect(DEFAULT_GEMINI_BASE_URL).toBe(
      'https://generativelanguage.googleapis.com/v1beta/openai/',
    );
    expect(DEFAULT_GEMINI_MODEL).toBe('gemini-3.8-flash');
    expect(DEFAULT_OPENROUTER_BASE_URL).toBe('https://openrouter.ai/api/v1');
    expect(DEFAULT_OPENROUTER_MODEL).toBe('google/gemma-4-31b-it:free');
  });

  it('parses AI_PROVIDERS and reads Gemini and OpenRouter keys', () => {
    expect(parseProviderList('groq, gemini, openrouter')).toEqual(['groq', 'gemini', 'openrouter']);
    expect(resolveConfiguredProviders({ AI_PROVIDERS: 'groq,gemini' })).toEqual(['groq', 'gemini']);
    expect(resolveConfiguredProviders({ AI_PROVIDER: 'mock' })).toEqual(['mock']);
    expect(resolveGeminiApiKey({ GEMINI_API_KEY: 'gem-key' })).toBe('gem-key');
    expect(resolveOpenRouterApiKey({ OPENROUTER_API_KEY: 'or-key' })).toBe('or-key');
  });

  it('falls back to the next provider on timeout or invalid output, then to mock', async () => {
    const groq = stubAnalyst('groq', async () => {
      throw new AnalystProviderError('timeout');
    });
    const gemini = stubAnalyst('gemini', async () => queryResult);
    const chain = new ChainAnalyst([groq, gemini], new MockAnalyst());
    const result = await chain.interpret('What is the approval rate by customer segment?', context);
    expect(result.provider).toBe('gemini');
    expect(result.spec?.measures).toContain('approval_rate');

    const failing = stubAnalyst('openrouter', async () => {
      throw new AnalystProviderError('429');
    });
    const mockChain = new ChainAnalyst([failing], new MockAnalyst());
    const fallback = await mockChain.interpret(
      'Which branches have the highest rejection rate?',
      context,
    );
    expect(fallback.kind).toBe('query');
    expect(fallback.templateId).toBe('rejection_rate_by_branch');
    expect(fallback.rationale).toMatch(/mock interpreter/i);

    const low = await mockChain.interpret('something vague about the lobby plants', context);
    expect(low.kind).toBe('unsupported');
    expect(low.rationale).toMatch(/couldn't answer that reliably/i);
  });

  it('does not execute a provider that returns SQL', async () => {
    const analyst = new LlmAnalyst({
      name: 'groq',
      providerId: 'groq',
      providerLabel: 'Groq',
      fallback: null,
      client: {
        async complete() {
          return 'SELECT * FROM customers';
        },
      },
    });
    await expect(analyst.interpret('list customers', context)).rejects.toBeInstanceOf(
      AnalystProviderError,
    );
  });
});
