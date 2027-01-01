import type { QueryFilter, QuerySpec } from '@cda/shared';
import { QUERY_TEMPLATES } from '../query/catalog.js';
import { extractEntities, entityFilters, looksLikeSql, normalizeQuestion } from './extract.js';
import { SUGGESTED_QUESTIONS } from './lexicon.js';
import type { Analyst, AnalystContext, Interpretation } from './types.js';

interface IntentRule {
  templateId: keyof typeof QUERY_TEMPLATES;
  score: (text: string) => number;
}

function hasAny(text: string, terms: string[]): boolean {
  return terms.some((term) => text.includes(term));
}

const RULES: IntentRule[] = [
  {
    templateId: 'top_customers_by_transaction_value',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['customer', 'client'])) score += 0.35;
      if (hasAny(text, ['transaction', 'payment', 'spend', 'value', 'volume'])) score += 0.3;
      if (hasAny(text, ['top', 'highest', 'largest', 'leading', 'biggest'])) score += 0.3;
      if (hasAny(text, ['five', '5', 'ten', '10'])) score += 0.1;
      return score;
    },
  },
  {
    templateId: 'rejection_rate_by_branch',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['reject', 'decline', 'denial'])) score += 0.4;
      if (hasAny(text, ['branch', 'branches', 'location', 'office'])) score += 0.35;
      if (hasAny(text, ['rate', 'ratio', 'percent', 'highest'])) score += 0.2;
      return score;
    },
  },
  {
    templateId: 'compare_retail_sme_onboarding',
    score: (text) => {
      let score = 0;
      const retail = hasAny(text, ['retail', 'individual', 'personal']);
      const sme = hasAny(text, ['sme', 'small business', 'msme']);
      if (retail && sme) score += 0.55;
      if (hasAny(text, ['onboard', 'application', 'account opening'])) score += 0.25;
      if (hasAny(text, ['compare', 'versus', 'vs', 'volume'])) score += 0.2;
      return score;
    },
  },
  {
    templateId: 'monthly_onboarding_by_segment',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['onboard', 'application', 'account opening'])) score += 0.35;
      if (hasAny(text, ['segment', 'retail', 'sme', 'corporate'])) score += 0.25;
      if (hasAny(text, ['monthly', 'by month', 'over time', 'trend'])) score += 0.3;
      if (text.includes('segment')) score += 0.1;
      return score;
    },
  },
  {
    templateId: 'approval_rate_by_segment',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['approval', 'approve', 'acceptance'])) score += 0.4;
      if (hasAny(text, ['rate', 'ratio', 'percent'])) score += 0.2;
      if (hasAny(text, ['segment', 'retail', 'sme', 'corporate'])) score += 0.25;
      return score;
    },
  },
  {
    templateId: 'monthly_transaction_volume',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['transaction', 'payment', 'spend'])) score += 0.4;
      if (hasAny(text, ['monthly', 'by month', 'over time', 'trend', 'volume'])) score += 0.35;
      if (hasAny(text, ['customer', 'top'])) score -= 0.3;
      return score;
    },
  },
  {
    templateId: 'customers_by_segment',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['customer', 'client'])) score += 0.35;
      if (hasAny(text, ['segment', 'retail', 'sme', 'corporate'])) score += 0.3;
      if (hasAny(text, ['how many', 'count', 'number of'])) score += 0.25;
      if (hasAny(text, ['transaction', 'onboard', 'application'])) score -= 0.25;
      return score;
    },
  },
  {
    templateId: 'pending_by_branch',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['pending', 'in review', 'awaiting'])) score += 0.5;
      if (hasAny(text, ['branch', 'branches'])) score += 0.3;
      if (hasAny(text, ['application', 'onboard'])) score += 0.15;
      return score;
    },
  },
  {
    templateId: 'onboarding_by_branch',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['onboard', 'application'])) score += 0.35;
      if (hasAny(text, ['branch', 'branches'])) score += 0.35;
      if (hasAny(text, ['reject', 'pending', 'monthly'])) score -= 0.2;
      return score;
    },
  },
  {
    templateId: 'transaction_value_by_segment',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['transaction', 'payment', 'spend'])) score += 0.35;
      if (hasAny(text, ['segment', 'retail', 'sme', 'corporate'])) score += 0.35;
      if (hasAny(text, ['value', 'volume', 'amount'])) score += 0.15;
      return score;
    },
  },
  {
    templateId: 'rejection_reasons',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['reason', 'why'])) score += 0.4;
      if (hasAny(text, ['reject', 'decline'])) score += 0.4;
      return score;
    },
  },
  {
    templateId: 'monthly_onboarding_trend',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['onboard', 'application'])) score += 0.35;
      if (hasAny(text, ['monthly', 'trend', 'over time'])) score += 0.35;
      if (text.includes('segment')) score -= 0.25;
      return score;
    },
  },
  {
    templateId: 'channel_mix',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['channel', 'mobile', 'atm', 'online'])) score += 0.5;
      if (hasAny(text, ['transaction', 'payment'])) score += 0.3;
      return score;
    },
  },
  {
    templateId: 'overall_onboarding_kpis',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['overall', 'summary', 'kpi', 'snapshot', 'how are we doing']))
        score += 0.45;
      if (hasAny(text, ['onboard', 'application', 'approval'])) score += 0.25;
      return score;
    },
  },
  {
    templateId: 'customers_by_branch',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['customer', 'client'])) score += 0.35;
      if (hasAny(text, ['branch', 'branches'])) score += 0.35;
      if (hasAny(text, ['how many', 'count', 'number'])) score += 0.15;
      if (hasAny(text, ['transaction', 'reject'])) score -= 0.2;
      return score;
    },
  },
];

function mergeFilters(base: QueryFilter[], extra: QueryFilter[]): QueryFilter[] {
  const fields = new Set(extra.map((filter) => filter.field));
  return [...base.filter((filter) => !fields.has(filter.field)), ...extra];
}

function applyEntities(templateId: string, spec: QuerySpec, question: string): QuerySpec {
  const entities = extractEntities(question);
  const dataset =
    spec.dataset === 'branches'
      ? 'customers'
      : spec.dataset === 'onboarding' ||
          spec.dataset === 'transactions' ||
          spec.dataset === 'customers'
        ? spec.dataset
        : 'onboarding';
  const extra = entityFilters(entities, dataset);
  const next: QuerySpec = {
    ...spec,
    filters: mergeFilters(spec.filters, extra),
    dimensions: [...spec.dimensions],
    measures: [...spec.measures],
  };

  if (templateId === 'top_customers_by_transaction_value' && entities.topN) {
    next.limit = entities.topN;
  }

  if (entities.wantsMonthly && !next.dimensions.includes('month') && next.dataset !== 'branches') {
    if (next.dimensions.length < 3) {
      next.dimensions = ['month', ...next.dimensions];
    }
  }

  return next;
}

export class MockAnalyst implements Analyst {
  readonly name = 'mock';

  async interpret(question: string, _context: AnalystContext): Promise<Interpretation> {
    if (looksLikeSql(question)) {
      return {
        kind: 'unsafe',
        confidence: 1,
        templateId: null,
        spec: null,
        rationale: 'The question looks like raw SQL. Only natural-language questions are accepted.',
        suggestions: SUGGESTED_QUESTIONS,
      };
    }

    const text = normalizeQuestion(question);
    if (text.length < 4) {
      return {
        kind: 'unsupported',
        confidence: 0,
        templateId: null,
        spec: null,
        rationale: 'The question is too short to interpret.',
        suggestions: SUGGESTED_QUESTIONS,
      };
    }

    const ranked = RULES.map((rule) => ({ rule, score: rule.score(text) })).sort(
      (a, b) => b.score - a.score,
    );
    const best = ranked[0];
    if (!best || best.score < 0.55) {
      return {
        kind: 'unsupported',
        confidence: best?.score ?? 0,
        templateId: null,
        spec: null,
        rationale:
          'I could not map that question to a supported banking analysis with enough confidence.',
        suggestions: SUGGESTED_QUESTIONS,
      };
    }

    const template = QUERY_TEMPLATES[best.rule.templateId];
    if (!template) {
      return {
        kind: 'unsupported',
        confidence: 0,
        templateId: null,
        spec: null,
        rationale: 'The matched analysis template is unavailable.',
        suggestions: SUGGESTED_QUESTIONS,
      };
    }

    const spec = applyEntities(template.id, template.spec, question);
    return {
      kind: 'query',
      confidence: Math.min(0.99, Number(best.score.toFixed(2))),
      templateId: template.id,
      spec,
      rationale: `Mapped the question to “${template.label}”.`,
      suggestions: [],
    };
  }
}
