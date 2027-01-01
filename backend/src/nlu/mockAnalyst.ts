import type { QueryFilter, QuerySpec, TimeGrain } from '@cda/shared';
import { QUERY_TEMPLATES } from '../query/catalog.js';
import { entityFilters, extractEntities, looksLikeSql, normalizeQuestion } from './extract.js';
import {
  CLOSE_MARGIN,
  CONFIDENT_SCORE,
  MODERATE_SCORE,
  buildAssumptions,
  buildFollowUps,
  candidateFor,
  capabilitySuggestions,
  friendlyUnsupported,
  isMostlySupportedVocabulary,
  looksLikeBankingQuestion,
  metaGuidance,
  mixedIntentCandidates,
  rateOnlyCandidates,
  underspecifiedDefault,
} from './clarify.js';
import { questionGuardMessage } from './guards.js';
import { expandSynonyms } from './lexicon.js';
import { detectListRequest } from './listing.js';
import { applyFollowUp, matchSpecialQuestion } from './specials.js';
import { closestSuggestions } from './suggestions.js';
import type { Analyst, AnalystContext, Interpretation } from './types.js';
import type { ConversationTurn } from '@cda/shared';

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

  async interpret(
    question: string,
    _context: AnalystContext,
    history: ConversationTurn[] = [],
  ): Promise<Interpretation> {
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

    const meta = metaGuidance(question);
    if (meta) {
      return {
        kind: 'chat',
        confidence: 0,
        templateId: null,
        spec: null,
        rationale: meta,
        suggestions: capabilitySuggestions(),
        provider: 'mock',
        providerLabel: 'Mock analyst',
      };
    }

    const guardMessageEarly = questionGuardMessage(question);
    if (guardMessageEarly) {
      return {
        kind: 'unsupported',
        confidence: 0.2,
        templateId: null,
        spec: null,
        rationale: guardMessageEarly,
        suggestions: closestSuggestions(question),
      };
    }

    const structuredFollowUp = applyFollowUp(question, history);
    if (structuredFollowUp) {
      return {
        kind: 'query',
        confidence: structuredFollowUp.confidence,
        templateId: structuredFollowUp.templateId,
        spec: structuredFollowUp.spec,
        rationale: structuredFollowUp.rationale,
        suggestions: [],
        provider: 'mock',
        providerLabel: 'Mock analyst',
      };
    }

    const followUp = resolveFollowUp(question, history);
    const effectiveQuestion = followUp ?? question;

    const special = matchSpecialQuestion(effectiveQuestion);
    if (special) {
      return {
        kind: 'query',
        confidence: special.confidence,
        templateId: special.templateId,
        spec: special.spec,
        rationale: special.rationale,
        suggestions: [],
        provider: 'mock',
        providerLabel: 'Mock analyst',
      };
    }

    const listMatch = detectListRequest(effectiveQuestion);
    if (listMatch) {
      return {
        kind: 'query',
        confidence: 0.9,
        templateId: listMatch.templateId,
        spec: listMatch.spec,
        rationale: `Mapped the question to a limited ${listMatch.dataset} record list.`,
        suggestions: [
          listMatch.dataset === 'customers'
            ? 'How many customers are in each segment?'
            : 'Show monthly onboarding applications by customer segment.',
        ],
        assumptions: [
          `Showing up to ${listMatch.spec.limit ?? 50} rows`,
          listMatch.spec.offset ? `Starting at row ${listMatch.spec.offset + 1}` : 'First page',
        ],
        followUps:
          listMatch.dataset === 'branches'
            ? ['How many customers are in each branch?']
            : ['Show the next 50 rows.'],
        provider: 'mock',
        providerLabel: 'Mock analyst',
      };
    }

    const text = expandSynonyms(normalizeQuestion(effectiveQuestion));
    if (text.length < 4) {
      return {
        kind: 'unsupported',
        confidence: 0,
        templateId: null,
        spec: null,
        rationale:
          'That question is too short to interpret. I can answer questions about onboarding, rejection and approval rates, branches, customer segments, and transaction value.',
        suggestions: capabilitySuggestions(),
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
    const runnerUp = ranked[1];
    const defaultTemplateId = underspecifiedDefault(text);
    const closeRace =
      Boolean(best && runnerUp) &&
      best!.score >= MODERATE_SCORE &&
      runnerUp!.score >= MODERATE_SCORE &&
      best!.score - runnerUp!.score <= CLOSE_MARGIN;
    const moderate =
      Boolean(best) && best!.score >= MODERATE_SCORE && best!.score < CONFIDENT_SCORE;

    const answerWith = (
      templateId: string,
      confidence: number,
      usedDefault: boolean,
    ): Interpretation => {
      const template = QUERY_TEMPLATES[templateId];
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
      const spec = applyEntities(template.id, template.spec, effectiveQuestion);
      const assumptions = buildAssumptions(question, template.id, spec, usedDefault);
      const followUps = buildFollowUps(question, template.id, spec);
      return {
        kind: 'query',
        confidence: Math.min(0.99, Number(confidence.toFixed(2))),
        templateId: template.id,
        spec,
        rationale: usedDefault
          ? `Mapped the under-specified question to “${template.label}” and stated the defaults used.`
          : `Mapped the question to “${template.label}”.`,
        suggestions: followUps,
        assumptions,
        followUps,
        provider: 'mock',
        providerLabel: 'Mock analyst',
      };
    };

    const supportedWording = isMostlySupportedVocabulary(text);
    const mixed = mixedIntentCandidates(text);
    const rateOnly = rateOnlyCandidates(text);

    const clarifyWith = (templateIds: string[], confidence: number): Interpretation => {
      const candidates = templateIds.slice(0, 3).map((templateId) => candidateFor(templateId));
      return {
        kind: 'clarify',
        confidence: Number(confidence.toFixed(2)),
        templateId: null,
        spec: null,
        rationale:
          'That question could match more than one analysis. Pick the interpretation you meant.',
        suggestions: candidates.map((item) => item.question),
        candidates,
      };
    };

    if (supportedWording && mixed && mixed.length >= 2) {
      return clarifyWith(mixed, Math.max(best?.score ?? 0.45, 0.45));
    }
    if (supportedWording && rateOnly) {
      return clarifyWith(rateOnly, Math.max(best?.score ?? 0.4, 0.4));
    }

    if (
      defaultTemplateId &&
      supportedWording &&
      (best?.score ?? 0) >= MODERATE_SCORE &&
      (moderate || closeRace || (best?.score ?? 0) < CONFIDENT_SCORE)
    ) {
      return answerWith(defaultTemplateId, Math.max(best?.score ?? 0.55, 0.62), true);
    }

    if (
      best &&
      supportedWording &&
      looksLikeBankingQuestion(text) &&
      (moderate || (closeRace && best.score >= CONFIDENT_SCORE))
    ) {
      const candidates = ranked
        .filter((item) => item.score >= MODERATE_SCORE && best.score - item.score <= 0.15)
        .slice(0, 3)
        .map((item) => candidateFor(item.rule.templateId));
      if (candidates.length >= 2) {
        return {
          kind: 'clarify',
          confidence: Number(best.score.toFixed(2)),
          templateId: null,
          spec: null,
          rationale:
            'That question could match more than one analysis. Pick the interpretation you meant.',
          suggestions: candidates.map((item) => item.question),
          candidates,
        };
      }
    }

    if (!best || best.score < CONFIDENT_SCORE) {
      const suggestions = closestSuggestions(text);
      const closest = suggestions[0] ?? 'see the suggestions';
      return {
        kind: 'unsupported',
        confidence: best?.score ?? 0,
        templateId: null,
        spec: null,
        rationale: friendlyUnsupported(text, closest),
        suggestions,
      };
    }

    return answerWith(best.rule.templateId, best.score, false);
  }
}

function resolveFollowUp(question: string, history: ConversationTurn[]): string | null {
  if (history.length === 0) return null;
  const previous = history[history.length - 1];
  if (!previous) return null;
  const text = normalizeQuestion(question);
  if (text.length > 48) return null;
  if (
    /^(and |also |now |what about |same for |last quarter|this year|last year|by segment|by branch|next page|next 50|why)/.test(
      text,
    ) ||
    /^(retail|sme|corporate) only$/.test(text) ||
    /\band for (sme|retail|corporate) only\b/.test(text)
  ) {
    return `${previous.question} ${question}`;
  }
  return null;
}
