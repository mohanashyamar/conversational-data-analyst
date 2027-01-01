import type { QueryFilter, QuerySpec, TimeGrain } from '@cda/shared';
import { QUERY_TEMPLATES } from '../query/catalog.js';
import { entityFilters, extractEntities, looksLikeSql, normalizeQuestion } from './extract.js';
import { questionGuardMessage } from './guards.js';
import { expandSynonyms } from './lexicon.js';
import { closestSuggestions } from './suggestions.js';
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
      if (hasAny(text, ['branch', 'branches'])) score -= 0.25;
      return score;
    },
  },
  {
    templateId: 'top_branches_by_transaction_value',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['branch', 'branches'])) score += 0.4;
      if (hasAny(text, ['transaction', 'value', 'volume', 'spend'])) score += 0.3;
      if (hasAny(text, ['top', 'highest', 'largest'])) score += 0.25;
      return score;
    },
  },
  {
    templateId: 'rejection_rate_by_branch',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['reject', 'decline', 'denial'])) score += 0.4;
      if (hasAny(text, ['branch', 'branches', 'location', 'office'])) score += 0.35;
      if (hasAny(text, ['rate', 'ratio', 'percent', 'highest', 'vs total', 'versus total']))
        score += 0.2;
      return score;
    },
  },
  {
    templateId: 'rejection_rate_by_segment',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['reject', 'decline'])) score += 0.4;
      if (hasAny(text, ['segment', 'retail', 'sme', 'corporate'])) score += 0.3;
      if (hasAny(text, ['rate', 'ratio', 'percent', 'vs total'])) score += 0.2;
      if (hasAny(text, ['branch'])) score -= 0.2;
      return score;
    },
  },
  {
    templateId: 'monthly_rejection_rate',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['reject'])) score += 0.35;
      if (hasAny(text, ['rate', 'ratio'])) score += 0.25;
      if (hasAny(text, ['monthly', 'by month', 'trend', 'over time'])) score += 0.3;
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
      if (text.includes('compare segments') || text.includes('compare segment')) score += 0.15;
      return score;
    },
  },
  {
    templateId: 'onboarding_by_segment',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['onboard', 'application'])) score += 0.3;
      if (hasAny(text, ['segment', 'retail', 'sme', 'corporate'])) score += 0.3;
      if (hasAny(text, ['compare', 'vs', 'breakdown', 'each segment', 'by segment'])) score += 0.2;
      if (
        hasAny(text, ['monthly', 'by month', 'trend', 'quarterly', 'yearly', 'reject', 'approval'])
      )
        score -= 0.3;
      if (hasAny(text, ['retail']) && hasAny(text, ['sme'])) score -= 0.2;
      return score;
    },
  },
  {
    templateId: 'overall_rejection_rate',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['reject'])) score += 0.4;
      if (hasAny(text, ['rate', 'ratio', 'percent', 'vs total', 'versus total'])) score += 0.3;
      if (hasAny(text, ['how many', 'overall', 'total'])) score += 0.15;
      if (hasAny(text, ['branch', 'segment', 'monthly', 'by month', 'reason'])) score -= 0.35;
      return score;
    },
  },
  {
    templateId: 'monthly_onboarding_by_segment',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['onboard', 'application', 'account opening'])) score += 0.35;
      if (hasAny(text, ['segment', 'retail', 'sme', 'corporate'])) score += 0.25;
      if (hasAny(text, ['monthly', 'by month', 'over time', 'trend', 'quarterly', 'yearly']))
        score += 0.3;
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
      if (hasAny(text, ['branch'])) score -= 0.2;
      return score;
    },
  },
  {
    templateId: 'approval_rate_by_branch',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['approval', 'approve', 'acceptance'])) score += 0.4;
      if (hasAny(text, ['rate', 'ratio', 'percent'])) score += 0.2;
      if (hasAny(text, ['branch', 'branches'])) score += 0.3;
      return score;
    },
  },
  {
    templateId: 'quarterly_transaction_volume',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['transaction', 'payment', 'spend'])) score += 0.4;
      if (hasAny(text, ['quarterly', 'by quarter', 'per quarter'])) score += 0.45;
      return score;
    },
  },
  {
    templateId: 'yearly_onboarding_volume',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['onboard', 'application'])) score += 0.35;
      if (hasAny(text, ['yearly', 'by year', 'annual', 'per year'])) score += 0.45;
      return score;
    },
  },
  {
    templateId: 'monthly_transaction_volume',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['transaction', 'payment', 'spend'])) score += 0.4;
      if (hasAny(text, ['monthly', 'by month', 'over time', 'trend', 'volume'])) score += 0.35;
      if (hasAny(text, ['customer', 'top', 'quarterly', 'average', 'avg', 'branch'])) score -= 0.3;
      return score;
    },
  },
  {
    templateId: 'avg_transaction_by_segment',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['average', 'avg', 'mean'])) score += 0.45;
      if (hasAny(text, ['transaction', 'payment', 'spend'])) score += 0.3;
      if (hasAny(text, ['segment', 'retail', 'sme', 'corporate'])) score += 0.2;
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
      if (hasAny(text, ['transaction', 'onboard', 'application', 'status'])) score -= 0.25;
      return score;
    },
  },
  {
    templateId: 'customers_by_status',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['customer', 'client'])) score += 0.35;
      if (hasAny(text, ['status', 'active', 'dormant', 'closed'])) score += 0.4;
      if (hasAny(text, ['how many', 'count', 'breakdown'])) score += 0.15;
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
      if (hasAny(text, ['reject', 'pending', 'monthly', 'approval'])) score -= 0.2;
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
      if (hasAny(text, ['average', 'avg'])) score -= 0.3;
      return score;
    },
  },
  {
    templateId: 'transaction_value_by_city',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['transaction', 'payment', 'spend', 'value'])) score += 0.35;
      if (hasAny(text, ['city', 'cities', 'mumbai', 'delhi', 'bengaluru', 'bangalore']))
        score += 0.35;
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
    templateId: 'applications_by_status',
    score: (text) => {
      let score = 0;
      if (hasAny(text, ['application', 'onboard'])) score += 0.3;
      if (hasAny(text, ['status', 'approved', 'rejected', 'pending', 'breakdown'])) score += 0.35;
      if (hasAny(text, ['rate'])) score -= 0.25;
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
      if (extractEntities(text).branches.length > 0) score += 0.3;
      if (hasAny(text, ['transaction', 'reject'])) score -= 0.2;
      return score;
    },
  },
];

function mergeFilters(base: QueryFilter[], extra: QueryFilter[]): QueryFilter[] {
  const fields = new Set(extra.map((filter) => filter.field));
  return [...base.filter((filter) => !fields.has(filter.field)), ...extra];
}

function applyTimeGrain(spec: QuerySpec, grain: TimeGrain | null): void {
  if (!grain || spec.dataset === 'branches') return;
  const withoutTime = spec.dimensions.filter(
    (dimension) => dimension !== 'month' && dimension !== 'quarter' && dimension !== 'year',
  );
  if (withoutTime.length < 3) {
    spec.dimensions = [grain, ...withoutTime];
  }
}

function applyEntities(templateId: string, spec: QuerySpec, question: string): QuerySpec {
  const entities = extractEntities(question);
  const dataset =
    spec.dataset === 'onboarding' || spec.dataset === 'transactions' || spec.dataset === 'customers'
      ? spec.dataset
      : 'customers';
  const includeStatus =
    !entities.wantsRate &&
    (templateId === 'applications_by_status' ||
      templateId === 'customers_by_status' ||
      entities.statuses.length === 1);
  const extra = entityFilters(entities, dataset, {
    includeStatus:
      includeStatus &&
      templateId !== 'applications_by_status' &&
      templateId !== 'customers_by_status',
  });
  const next: QuerySpec = {
    ...spec,
    filters: mergeFilters(spec.filters, extra),
    dimensions: [...spec.dimensions],
    measures: [...spec.measures],
  };

  if (
    (templateId === 'top_customers_by_transaction_value' ||
      templateId === 'top_branches_by_transaction_value') &&
    entities.topN
  ) {
    next.limit = entities.topN;
  }

  if (entities.timeGrain) {
    applyTimeGrain(next, entities.timeGrain);
  } else if (entities.wantsMonthly) {
    applyTimeGrain(next, 'month');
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
        suggestions: closestSuggestions(question),
      };
    }

    const text = expandSynonyms(normalizeQuestion(question));
    if (text.length < 4) {
      return {
        kind: 'unsupported',
        confidence: 0,
        templateId: null,
        spec: null,
        rationale: 'The question is too short to interpret.',
        suggestions: closestSuggestions(question),
      };
    }

    const guardMessage = questionGuardMessage(question);
    if (guardMessage) {
      return {
        kind: 'unsupported',
        confidence: 0.2,
        templateId: null,
        spec: null,
        rationale: guardMessage,
        suggestions: closestSuggestions(question),
      };
    }

    const ranked = RULES.map((rule) => ({ rule, score: rule.score(text) })).sort(
      (a, b) => b.score - a.score,
    );
    const best = ranked[0];
    if (!best || best.score < 0.55) {
      const suggestions = closestSuggestions(text);
      const closest = (suggestions[0] ?? 'see the suggestions').replace(/[.?!]+$/, '');
      return {
        kind: 'unsupported',
        confidence: best?.score ?? 0,
        templateId: null,
        spec: null,
        rationale: `I could not map that question with enough confidence. Closest supported analysis: ${closest}.`,
        suggestions,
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
        suggestions: closestSuggestions(question),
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
