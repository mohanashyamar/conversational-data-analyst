import { describe, expect, it } from 'vitest';
import { MockAnalyst } from '../src/nlu/mockAnalyst.js';
import { compileQuery } from '../src/query/builder.js';
import { QUERY_TEMPLATES } from '../src/query/catalog.js';

const analyst = new MockAnalyst();
const context = { knownBranches: [], knownCities: [] };

async function interpret(question: string) {
  return analyst.interpret(question, context);
}

describe('mock analyst phrasing', () => {
  it('keeps the four assignment questions mapped', async () => {
    const cases = [
      [
        'Show monthly onboarding applications by customer segment.',
        'monthly_onboarding_by_segment',
      ],
      ['Which branches have the highest rejection rate?', 'rejection_rate_by_branch'],
      ['Compare retail and SME onboarding volumes.', 'compare_retail_sme_onboarding'],
      ['Show the top five customers by transaction value.', 'top_customers_by_transaction_value'],
    ] as const;

    for (const [question, templateId] of cases) {
      const result = await interpret(question);
      expect(result.kind, question).toBe('query');
      expect(result.templateId, question).toBe(templateId);
      expect(result.spec).toBeTruthy();
      compileQuery(result.spec);
    }
  });

  it('maps rejection-rate synonyms and rejected-versus-total phrasing', async () => {
    const branch = await interpret('Which offices decline the most applications as a percent?');
    expect(branch.templateId).toBe('rejection_rate_by_branch');

    const overall = await interpret('How many were rejected vs total?');
    expect(overall.kind).toBe('query');
    expect(overall.templateId).toBe('overall_rejection_rate');
    expect(overall.spec?.measures).toContain('rejection_rate');
  });

  it('maps top-customer synonyms and varying N', async () => {
    const result = await interpret('Who are the biggest clients by spend?');
    expect(result.templateId).toBe('top_customers_by_transaction_value');
    expect(result.spec?.limit).toBe(5);

    const topTen = await interpret('Show the top 10 customers by transaction value.');
    expect(topTen.spec?.limit).toBe(10);
    const compiled = compileQuery(topTen.spec);
    expect(compiled.params).toContain(10);
  });

  it('maps retail vs SME and compare-segments phrasing', async () => {
    const named = await interpret('Retail vs SME account openings');
    expect(named.templateId).toBe('compare_retail_sme_onboarding');

    const generic = await interpret('Compare onboarding volumes by segment');
    expect(generic.kind).toBe('query');
    expect(generic.spec?.dimensions).toContain('segment');
    expect(generic.spec?.dataset).toBe('onboarding');
  });

  it('applies month, quarter, and year groupings', async () => {
    const monthly = await interpret('Show transaction volume by month');
    expect(monthly.spec?.dimensions).toContain('month');

    const quarterly = await interpret('Show quarterly transaction volume');
    expect(quarterly.templateId).toBe('quarterly_transaction_volume');
    expect(quarterly.spec?.dimensions).toContain('quarter');
    const compiled = compileQuery(quarterly.spec);
    expect(compiled.sql).toContain("|| '-Q' ||");

    const yearly = await interpret('Show yearly onboarding volume');
    expect(yearly.templateId).toBe('yearly_onboarding_volume');
    expect(yearly.spec?.dimensions).toContain('year');
  });

  it('applies date-range, branch, and segment filters', async () => {
    const ranged = await interpret(
      'Show monthly transaction volume from January 2025 to March 2025',
    );
    expect(ranged.kind).toBe('query');
    expect(ranged.spec?.filters).toEqual(
      expect.arrayContaining([
        { field: 'date', op: 'gte', value: '2025-01-01' },
        { field: 'date', op: 'lte', value: '2025-03-31' },
      ]),
    );

    const filtered = await interpret(
      'What is the approval rate for SME applications at Mumbai Fort in Q1 2026?',
    );
    expect(filtered.kind).toBe('query');
    expect(filtered.spec?.filters).toEqual(
      expect.arrayContaining([
        { field: 'segment', op: 'eq', value: 'SME' },
        { field: 'branch', op: 'eq', value: 'Mumbai Fort' },
        { field: 'date', op: 'gte', value: '2026-01-01' },
        { field: 'date', op: 'lte', value: '2026-03-31' },
      ]),
    );
  });

  it('answers the additional catalog questions with a compilable spec', async () => {
    const questions = [
      'What is the average transaction value by segment?',
      'Which branches have the highest approval rate?',
      'Show customer counts by status.',
      'Show transaction value by city.',
      'Break down onboarding applications by status.',
      'Which are the top branches by transaction value?',
      'Show the monthly rejection rate.',
    ];

    for (const question of questions) {
      const result = await interpret(question);
      expect(result.kind, question).toBe('query');
      expect(result.spec, question).toBeTruthy();
      const compiled = compileQuery(result.spec);
      expect(compiled.sql.toLowerCase().startsWith('select')).toBe(true);
    }
  });

  it('suggests the closest supported question on low confidence', async () => {
    const result = await interpret('purple rejection bananas');
    expect(result.kind).toBe('unsupported');
    expect(result.suggestions.length).toBeGreaterThan(0);
    expect(result.rationale.toLowerCase()).toMatch(/closest|supported/);
    expect(result.rationale).not.toMatch(/\.\./);
    expect(result.suggestions.join(' ').toLowerCase()).toMatch(/reject/);

    const unrelated = await interpret('What is the weather today?');
    expect(unrelated.kind).toBe('unsupported');
    expect(unrelated.rationale).not.toMatch(/\.\./);
    expect(unrelated.rationale).toMatch(/Closest supported analysis: .+\.$/);
  });

  it('still blocks raw SQL', async () => {
    const result = await interpret('SELECT * FROM customers');
    expect(result.kind).toBe('unsafe');
    expect(result.spec).toBeNull();
  });

  it('compiles every catalog template', () => {
    for (const template of Object.values(QUERY_TEMPLATES)) {
      const compiled = compileQuery(template.spec);
      expect(compiled.sql.toLowerCase().startsWith('select')).toBe(true);
    }
  });
});
