import { describe, expect, it } from 'vitest';
import { handleGracefully } from '../src/nlu/graceful.js';
import { namedEntitiesMissing } from '../src/nlu/followUp.js';
import { looksLikePromptInjection, looksLikeWriteRequest } from '../src/nlu/guards.js';
import { looksLikeSql } from '../src/nlu/extract.js';
import { parseModelOutput } from '../src/nlu/llmAnalyst.js';

describe('follow-up removals, short follow-ups, and safety', () => {
  it('requires ATM when the follow-up names ATM and does not require a removed branch', () => {
    const missing = namedEntitiesMissing(
      'Remove the branch restriction and change the channel to ATM.',
      {
        dataset: 'transactions',
        dimensions: [],
        measures: ['transaction_value'],
        filters: [
          { field: 'channel', op: 'eq', value: 'atm' },
          { field: 'status', op: 'eq', value: 'Dormant' },
        ],
      },
    );
    expect(missing).toEqual([]);
  });

  it('keeps a short follow-up in an active data conversation', () => {
    const previous = {
      dataset: 'transactions' as const,
      dimensions: [],
      measures: ['transaction_count' as const],
      filters: [],
    };
    expect(
      handleGracefully('Break those down by region.', [
        { question: 'Count the rejected applications.', spec: previous },
      ]).block,
    ).toBeUndefined();
    expect(
      handleGracefully('and for 2025?', [{ question: 'previous', spec: previous }]).block,
    ).toBeUndefined();
    expect(
      handleGracefully('what about Pune?', [{ question: 'previous', spec: previous }]).block,
    ).toBeUndefined();
    expect(
      handleGracefully('why?', [{ question: 'previous', spec: previous }]).block,
    ).toBeUndefined();
  });

  it('does not treat an ordinary English analytics question as unsafe', () => {
    const question =
      'How many corporate applications were approved in Mumbai in the first half of 2026?';
    expect(looksLikeSql(question)).toBe(false);
    expect(looksLikeWriteRequest(question)).toBe(false);
    expect(looksLikePromptInjection(question)).toBe(false);
    const parsed = parseModelOutput(
      JSON.stringify({
        kind: 'unsafe',
        rationale: 'Could not fit two metrics.',
        sql: 'SELECT COUNT(*) AS approved FROM onboarding_applications',
      }),
      question,
    );
    expect(parsed.kind).toBe('query');
    expect(parsed.sql).toMatch(/SELECT/i);
  });
});
