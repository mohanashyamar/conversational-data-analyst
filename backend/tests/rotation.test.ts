import { beforeEach, describe, expect, it } from 'vitest';
import { presentAnswer } from '../src/presentation/presenter.js';
import { compileQuery } from '../src/query/builder.js';
import { containsPlaceholder, normalizeCompletionText } from '../src/nlu/normalizeCompletion.js';
import { getLedgerEntry, recordAttempt, resetLedgerForTests } from '../src/nlu/ledger.js';
import { listConfiguredModels } from '../src/nlu/registry.js';
import {
  isAvailable,
  parseRateLimitHeaders,
  resetRotationForTests,
  selectModels,
} from '../src/nlu/rotation.js';
import type { RegisteredModel } from '../src/nlu/registry.js';

const model = (provider: string, name: string, rpd = 100): RegisteredModel => ({
  provider,
  model: name,
  label: `${provider} ${name}`,
  baseUrl: 'https://example.test/v1',
  apiKey: 'test',
  limits: { rpm: 10, rpd, tpm: 10_000 },
  jsonSchema: false,
});

describe('provider rotation', () => {
  beforeEach(() => {
    resetLedgerForTests();
    resetRotationForTests();
  });

  it('spreads selection across healthy models', () => {
    const models = [model('groq', 'a'), model('gemini', 'b'), model('openrouter', 'c')];
    const first = selectModels(models, 1)[0]?.model;
    const second = selectModels(models, 1)[0]?.model;
    expect(first).toBeTruthy();
    expect(second).toBeTruthy();
    expect(second).not.toBe(first);
  });

  it('skips a model whose daily quota is exhausted', () => {
    const exhausted = model('groq', 'openai/gpt-oss-120b', 1);
    recordAttempt('groq', 'openai/gpt-oss-120b', { ok: true, latencyMs: 10 });
    expect(isAvailable(exhausted)).toBe(false);
    expect(selectModels([exhausted, model('gemini', 'flash')], 1)[0]?.provider).toBe('gemini');
  });

  it('honors cooldown and the circuit breaker', () => {
    const target = model('groq', 'slow');
    recordAttempt('groq', 'slow', { ok: false, latencyMs: 20, error: '429', cooldownMs: 30_000 });
    expect(isAvailable(target)).toBe(false);
    resetLedgerForTests();
    for (let index = 0; index < 3; index += 1) {
      recordAttempt('groq', 'slow', { ok: false, latencyMs: 20, error: 'timeout' });
    }
    expect(getLedgerEntry('groq', 'slow').circuitOpenUntil).toBeGreaterThan(Date.now());
    expect(isAvailable(target)).toBe(false);
  });

  it('parses retry and remaining quota headers', () => {
    const headers = new Headers({
      'retry-after': '13',
      'x-ratelimit-remaining-requests': '4',
      'x-ratelimit-remaining-tokens': '1200',
    });
    expect(parseRateLimitHeaders(headers)).toEqual({
      retryAfterMs: 13_000,
      remainingRequests: 4,
      remainingTokens: 1200,
    });
  });

  it('enables a provider only when its key is present', () => {
    const previous = process.env.CEREBRAS_API_KEY;
    delete process.env.CEREBRAS_API_KEY;
    expect(listConfiguredModels().some((item) => item.provider === 'cerebras')).toBe(false);
    process.env.CEREBRAS_API_KEY = 'test-key';
    expect(listConfiguredModels().some((item) => item.provider === 'cerebras')).toBe(true);
    if (previous === undefined) delete process.env.CEREBRAS_API_KEY;
    else process.env.CEREBRAS_API_KEY = previous;
  });
});

describe('completion normalization and placeholders', () => {
  it('strips think tags and code fences are handled later', () => {
    expect(normalizeCompletionText('<think>plan</think>{"kind":"chat"}')).toBe('{"kind":"chat"}');
  });

  it('detects placeholder narration', () => {
    expect(containsPlaceholder('You have X customers booked at branches in Ahmedabad.')).toBe(true);
    expect(containsPlaceholder('Ahmedabad has 12 customers.')).toBe(false);
  });

  it('templates a placeholder interpretation from executed rows', () => {
    const spec = {
      dataset: 'customers' as const,
      dimensions: [],
      measures: ['customer_count' as const],
      filters: [{ field: 'city' as const, op: 'eq' as const, value: 'Ahmedabad' }],
    };
    const compiled = compileQuery(spec);
    const rows = [{ customer_count: 12 }];
    const answer = presentAnswer({
      question: 'How many customers are booked at branches in Ahmedabad?',
      spec,
      compiled,
      rows,
      confidence: 0.8,
      interpretation: 'You have X customers booked at branches in Ahmedabad.',
      templateId: compiled.templateId,
    });
    expect(answer.answerText).not.toMatch(/\bX\b/);
    expect(answer.answerText).toMatch(/12/);
    expect(answer.explanation.interpretation).not.toMatch(/\bX\b/);
  });

  it('returns identical answers for equivalent specs from different providers', () => {
    const spec = {
      dataset: 'customers' as const,
      dimensions: [],
      measures: ['customer_count' as const],
      filters: [],
    };
    const compiled = compileQuery(spec);
    const rows = [{ customer_count: 1524 }];
    const left = presentAnswer({
      question: 'How many customers are there?',
      spec,
      compiled,
      rows,
      confidence: 0.9,
      interpretation: 'Counted customers.',
      templateId: compiled.templateId,
      providerLabel: 'Groq · openai/gpt-oss-120b',
    });
    const right = presentAnswer({
      question: 'How many customers are there?',
      spec,
      compiled,
      rows,
      confidence: 0.7,
      interpretation: 'Counted customers.',
      templateId: compiled.templateId,
      providerLabel: 'Gemini · gemini-3.8-flash',
    });
    expect(left.answerText).toBe(right.answerText);
    expect(left.table).toEqual(right.table);
  });
});
