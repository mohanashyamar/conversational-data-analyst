import { describe, expect, it } from 'vitest';
import { handleGracefully } from '../src/nlu/graceful.js';
import { inheritConversationState, removedFields } from '../src/nlu/followUp.js';
import { looksLikePromptInjection, looksLikeWriteRequest } from '../src/nlu/guards.js';
import { looksLikeSql } from '../src/nlu/extract.js';
import { parseModelOutput } from '../src/nlu/llmAnalyst.js';

const previous = {
  dataset: 'transactions' as const,
  dimensions: [],
  measures: ['transaction_count' as const],
  filters: [
    { field: 'status' as const, op: 'eq' as const, value: 'Active' },
    { field: 'branch' as const, op: 'eq' as const, value: 'Pune FC Road' },
    { field: 'city' as const, op: 'eq' as const, value: 'Pune' },
    { field: 'segment' as const, op: 'eq' as const, value: 'SME' },
  ],
};

describe('follow-up removals, short follow-ups, and safety', () => {
  it('does not restore a status the user asked to drop', () => {
    const next = inheritConversationState(
      'Now show how many distinct customers made those, and drop the active-status restriction.',
      {
        dataset: 'transactions',
        dimensions: [],
        measures: ['customer_count'],
        filters: [
          { field: 'branch', op: 'eq', value: 'Pune FC Road' },
          { field: 'segment', op: 'eq', value: 'SME' },
        ],
      },
      [{ question: 'previous', spec: previous }],
      ['status'],
    );
    expect(next.filters.some((filter) => filter.field === 'status')).toBe(false);
  });

  it('drops the branch and the city implied by that branch', () => {
    const next = inheritConversationState(
      'Remove the branch restriction and change the channel to ATM, keeping everything else.',
      {
        dataset: 'transactions',
        dimensions: [],
        measures: ['transaction_value'],
        filters: [
          { field: 'channel', op: 'eq', value: 'atm' },
          { field: 'status', op: 'eq', value: 'Active' },
          { field: 'segment', op: 'eq', value: 'SME' },
        ],
      },
      [{ question: 'previous', spec: previous }],
      ['branch'],
    );
    expect(next.filters.some((filter) => filter.field === 'branch')).toBe(false);
    expect(next.filters.some((filter) => filter.field === 'city')).toBe(false);
    expect(next.filters.some((filter) => filter.field === 'status')).toBe(true);
  });

  it('honors removal wording in English, Tamil, and Hindi', () => {
    expect(removedFields('Ignore the segment and show the overall total.').has('segment')).toBe(
      true,
    );
    expect(removedFields('அனைத்து நகரங்களிலும் காட்டு, கிளையை நீக்கு.').has('branch')).toBe(true);
    expect(removedFields('शाखा हटा दो और सभी शहरों में दिखाओ।').has('branch')).toBe(true);
    expect(removedFields('स्थिति हटाओ।').has('status')).toBe(true);
  });

  it('keeps a short follow-up in an active data conversation', () => {
    const blocked = handleGracefully('Break those down by region.', [
      { question: 'Count the rejected applications.', spec: previous },
    ]);
    expect(blocked.block).toBeUndefined();
    expect(handleGracefully('and for 2025?', [{ question: 'previous', spec: previous }]).block).toBeUndefined();
    expect(handleGracefully('what about Pune?', [{ question: 'previous', spec: previous }]).block).toBeUndefined();
    expect(handleGracefully('why?', [{ question: 'previous', spec: previous }]).block).toBeUndefined();
  });

  it('does not treat ordinary Hindi or Tamil analytics as unsafe', () => {
    const hindi =
      'मुंबई में 2026 के पहले छह महीनों में कितने Corporate applications approve हुए, और उसी अवधि में कितने SME applications reject हुए?';
    const tamil = 'அனைத்து நகரங்களிலும் எத்தனை வாடிக்கையாளர்கள்?';
    for (const question of [hindi, tamil]) {
      expect(looksLikeSql(question)).toBe(false);
      expect(looksLikeWriteRequest(question)).toBe(false);
      expect(looksLikePromptInjection(question)).toBe(false);
    }
    const parsed = parseModelOutput(
      JSON.stringify({
        kind: 'unsafe',
        rationale: 'Could not fit two metrics.',
        sql: 'SELECT COUNT(*) AS approved FROM onboarding_applications',
      }),
      hindi,
    );
    expect(parsed.kind).toBe('query');
    expect(parsed.sql).toMatch(/SELECT/i);
  });
});
