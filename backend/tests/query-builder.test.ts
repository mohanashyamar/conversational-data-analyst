import { describe, expect, it } from 'vitest';
import { compileQuery } from '../src/query/builder.js';
import { QuerySecurityError } from '../src/security/allowlist.js';
import { QUERY_TEMPLATES } from '../src/query/catalog.js';

describe('query builder allow-list', () => {
  it('compiles a valid monthly onboarding template with bound parameters only', () => {
    const compiled = compileQuery(QUERY_TEMPLATES.monthly_onboarding_by_segment?.spec);
    expect(compiled.sql.toLowerCase().startsWith('select')).toBe(true);
    expect(compiled.sql).toContain('onboarding_applications');
    expect(compiled.sql).not.toMatch(/;/);
    expect(compiled.tables).toContain('onboarding_applications');
  });

  it('rejects a dataset outside the allow-list', () => {
    expect(() =>
      compileQuery({
        dataset: 'payroll',
        dimensions: [],
        measures: ['application_count'],
        filters: [],
      }),
    ).toThrow(QuerySecurityError);
  });

  it('rejects a measure that is not allowed on the chosen dataset', () => {
    expect(() =>
      compileQuery({
        dataset: 'customers',
        dimensions: ['segment'],
        measures: ['transaction_value'],
        filters: [],
      }),
    ).toThrow(/not allowed/);
  });

  it('rejects a filter value outside the segment allow-list', () => {
    expect(() =>
      compileQuery({
        dataset: 'onboarding',
        dimensions: ['segment'],
        measures: ['application_count'],
        filters: [{ field: 'segment', op: 'eq', value: 'Retail; DROP TABLE customers' }],
      }),
    ).toThrow(QuerySecurityError);
  });

  it('compiles quarter and year grains with bound parameters only', () => {
    const compiled = compileQuery({
      dataset: 'transactions',
      dimensions: ['quarter'],
      measures: ['transaction_value'],
      filters: [{ field: 'date', op: 'gte', value: '2025-01-01' }],
      orderBy: { dimension: 'quarter', direction: 'asc' },
    });
    expect(compiled.sql).toContain("|| '-Q' ||");
    expect(compiled.sql).not.toContain('2025-01-01');
    expect(compiled.params).toEqual(['2025-01-01']);
  });

  it('rejects a branch name outside the allow-list', () => {
    expect(() =>
      compileQuery({
        dataset: 'onboarding',
        dimensions: ['branch'],
        measures: ['application_count'],
        filters: [{ field: 'branch', op: 'eq', value: 'Unknown Branch' }],
      }),
    ).toThrow(QuerySecurityError);
  });

  it('compiles a parameterized customer list with a count query', () => {
    const compiled = compileQuery({
      dataset: 'customers',
      intent: 'list',
      dimensions: [],
      measures: [],
      columns: ['customer_number', 'full_name', 'segment', 'status'],
      filters: [{ field: 'segment', op: 'eq', value: 'Retail' }],
      limit: 50,
      offset: 0,
    });
    expect(compiled.sql.toLowerCase().startsWith('select')).toBe(true);
    expect(compiled.sql).toContain('LIMIT ? OFFSET ?');
    expect(compiled.sql).not.toContain('Retail');
    expect(compiled.params).toEqual(['Retail', 50, 0]);
    expect(compiled.countSql).toContain('COUNT(*)');
    expect(compiled.countParams).toEqual(['Retail']);
  });

  it('parameterizes branch filters instead of interpolating names', () => {
    const compiled = compileQuery({
      dataset: 'onboarding',
      dimensions: ['branch'],
      measures: ['application_count'],
      filters: [{ field: 'branch', op: 'eq', value: 'Mumbai Fort' }],
    });
    expect(compiled.sql).toContain('IN (?)');
    expect(compiled.sql).not.toContain('Mumbai Fort');
    expect(compiled.params).toEqual(['Mumbai Fort']);
  });
});
