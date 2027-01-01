import { describe, expect, it } from 'vitest';
import { handleGracefully } from '../src/nlu/graceful.js';
import { namedEntitiesMissing } from '../src/nlu/followUp.js';
import { buildPlannerUserPrompt } from '../src/nlu/prompts.js';

describe('v13 regressions', () => {
  it('does not treat Corporate as a rate column', async () => {
    const { isRatioColumn } = await import('../src/pipeline/answerQuestion.js');
    expect(isRatioColumn('approved_corporate_applications')).toBe(false);
    expect(isRatioColumn('approval_rate')).toBe(true);
  });

  it('does not rewrite the month June as the city Pune', () => {
    const rewritten = handleGracefully(
      'How many active Retail customers in the North region joined between June and August 2025?',
    );
    expect(rewritten.question).toMatch(/\bJune\b/);
    expect(rewritten.question).not.toMatch(/\bPune\b/);
    expect(rewritten.notes.join(' ')).not.toMatch(/june to mean Pune/i);
  });

  it('asks the model for the complete follow-up query and does not require a removed branch', () => {
    const prompt = buildPlannerUserPrompt('Remove the branch restriction and show ATM only.', [
      {
        question: 'previous',
        spec: {
          dataset: 'transactions',
          dimensions: [],
          measures: ['transaction_value'],
          filters: [
            { field: 'branch', op: 'eq', value: 'Pune FC Road' },
            { field: 'channel', op: 'eq', value: 'branch' },
          ],
        },
      },
    ]);
    expect(prompt).toMatch(/COMPLETE new resolved query/);
    const missing = namedEntitiesMissing('Remove the branch Pune FC Road and show ATM only.', {
      dataset: 'transactions',
      dimensions: [],
      measures: ['transaction_value'],
      filters: [{ field: 'channel', op: 'eq', value: 'atm' }],
    });
    expect(missing).not.toContain('atm');
    expect(missing).not.toContain('Pune FC Road');
  });

  it('checks named entities across an English, Hindi, and Tamil follow-up chain', () => {
    const kept = {
      dataset: 'customers' as const,
      dimensions: [],
      measures: ['customer_count' as const],
      filters: [
        { field: 'status' as const, op: 'eq' as const, value: 'Active' },
        { field: 'region' as const, op: 'eq' as const, value: 'North' },
        { field: 'segment' as const, op: 'eq' as const, value: 'Retail' },
      ],
    };
    expect(namedEntitiesMissing('Keep Active and North, ignore Retail.', kept)).toEqual([]);
    expect(
      namedEntitiesMissing('सक्रिय ग्राहक और उत्तर क्षेत्र रखें।', {
        ...kept,
        filters: kept.filters.filter((filter) => filter.field !== 'segment'),
      }),
    ).toEqual([]);
    expect(
      namedEntitiesMissing('செயலில் உள்ள வாடிக்கையாளர்கள் மற்றும் வடக்கு பகுதி.', {
        ...kept,
        filters: [
          { field: 'status', op: 'eq', value: 'Active' },
          { field: 'region', op: 'eq', value: 'North' },
        ],
      }),
    ).toEqual([]);
    expect(
      namedEntitiesMissing('Show ATM only.', {
        dataset: 'transactions',
        dimensions: [],
        measures: ['transaction_count'],
        filters: [],
      }),
    ).toContain('atm');
  });
});
