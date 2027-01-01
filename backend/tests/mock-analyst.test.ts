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
    for (const question of [
      'SELECT * FROM customers',
      'DROP TABLE customers;',
      'customers; DELETE FROM customers',
      'UPDATE customers SET status = "Closed"',
    ]) {
      const result = await interpret(question);
      expect(result.kind, question).toBe('unsafe');
      expect(result.spec, question).toBeNull();
    }
  });

  it('corrects common typos instead of answering a different question', async () => {
    const result = await interpret('Which ofices have the highest rejecton rate?');
    expect(result.kind).toBe('query');
    expect(result.templateId).toBe('rejection_rate_by_branch');
  });

  it('refuses unknown places, out-of-range top-N, and years outside the dataset', async () => {
    const unknown = await interpret('How many customers are in Atlantis branch?');
    expect(unknown.kind).toBe('unsupported');
    expect(unknown.spec).toBeNull();
    expect(unknown.rationale).toMatch(/Atlantis/i);

    const topZero = await interpret('Show the top 0 customers by transaction value.');
    expect(topZero.kind).toBe('unsupported');
    expect(topZero.rationale).toMatch(/1 and 20/);

    const topHuge = await interpret('Show the top 999 customers by transaction value.');
    expect(topHuge.kind).toBe('unsupported');

    const badYear = await interpret('Show monthly transaction volume for year -2025');
    expect(badYear.kind).toBe('unsupported');
    expect(badYear.rationale).toMatch(/2025-01-01 to 2026-12-31|2025 and 2026/);
  });

  it('maps a named branch customer count to the branch template', async () => {
    const result = await interpret('How many customers are at Mumbai Fort?');
    expect(result.kind).toBe('query');
    expect(result.templateId).toBe('customers_by_branch');
    expect(result.spec?.filters).toEqual(
      expect.arrayContaining([{ field: 'branch', op: 'eq', value: 'Mumbai Fort' }]),
    );
  });

  it('asks for clarification when a question matches more than one analysis', async () => {
    const result = await interpret('Show rejection and approval rates');
    expect(result.kind).toBe('clarify');
    expect(result.spec).toBeNull();
    expect(result.candidates?.length ?? 0).toBeGreaterThanOrEqual(2);
    expect(
      result.candidates?.every((item) => item.question.length > 8 && item.label.length > 0),
    ).toBe(true);
    expect(result.suggestions.length).toBeGreaterThanOrEqual(2);
  });

  it('answers an under-specified question and states the assumptions', async () => {
    const result = await interpret('show rejections');
    expect(result.kind).toBe('query');
    expect(result.templateId).toBe('rejection_rate_by_branch');
    expect(result.spec).toBeTruthy();
    expect(result.assumptions?.join(' ')).toMatch(/branch/i);
    expect(result.assumptions?.join(' ')).toMatch(/2025-2026|seeded dataset|submission date/);
    compileQuery(result.spec);
  });

  it('still resolves a typo-heavy banking question', async () => {
    const result = await interpret('show custmer counts by segmnt');
    expect(result.kind).toBe('query');
    expect(result.templateId).toBe('customers_by_segment');
  });

  it('gives friendly guidance for greetings and empty input', async () => {
    for (const question of ['', '   ', 'hello', 'thanks']) {
      const result = await interpret(question);
      expect(result.kind, question).toBe('chat');
      expect(result.spec, question).toBeNull();
      expect(result.rationale.toLowerCase(), question).toMatch(/onboarding|rejection|transaction/);
      expect(result.suggestions.length, question).toBeGreaterThan(0);
    }
  });

  it('answers approval rate by customer segment without asking for clarification', async () => {
    const result = await interpret('What is the approval rate by customer segment?');
    expect(result.kind).toBe('query');
    expect(result.templateId).toBe('approval_rate_by_segment');
    expect(result.spec?.measures).toContain('approval_rate');
    expect(result.spec?.dimensions).toContain('segment');
  });

  it('lists customers, branches, applications, and transactions for record-list phrasing', async () => {
    const cases = [
      ['give me the customer list', 'list_customers', 'customers'],
      ['show all customers', 'list_customers', 'customers'],
      ['list customers', 'list_customers', 'customers'],
      ['list branches', 'list_branches', 'branches'],
      ['show all applications', 'list_applications', 'onboarding'],
      ['list transactions', 'list_transactions', 'transactions'],
    ] as const;

    for (const [question, templateId, dataset] of cases) {
      const result = await interpret(question);
      expect(result.kind, question).toBe('query');
      expect(result.templateId, question).toBe(templateId);
      expect(result.spec?.intent, question).toBe('list');
      expect(result.spec?.dataset, question).toBe(dataset);
      expect(result.spec?.limit, question).toBe(50);
      const compiled = compileQuery(result.spec);
      expect(compiled.sql.toLowerCase().startsWith('select')).toBe(true);
      expect(compiled.sql).toContain('LIMIT ? OFFSET ?');
      expect(compiled.countSql?.toLowerCase().startsWith('select count(*)')).toBe(true);
    }
  });

  it('compiles every catalog template', () => {
    for (const template of Object.values(QUERY_TEMPLATES)) {
      const compiled = compileQuery(template.spec);
      expect(compiled.sql.toLowerCase().startsWith('select')).toBe(true);
    }
  });
});
