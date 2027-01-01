import type { MeasureId, QueryFilter, QuerySpec } from '@cda/shared';
import { extractEntities, normalizeQuestion } from './extract.js';
import { expandSynonyms } from './lexicon.js';

function textOf(question: string): string {
  return expandSynonyms(normalizeQuestion(question));
}

export function namedDateField(question: string): 'submitted' | 'decided' | null {
  const text = textOf(question);
  const decided =
    /\bdecid(?:e|ed|ing)?\b|\bdecision\b|\bapproval date\b|\bapproved date\b|\bdate of approval\b|\bdisburs/.test(
      text,
    );
  const submitted =
    /\bsubmit(?:ted|sion)?\b|\bapplication date\b|\bapplied\b|\bdate of application\b/.test(text);
  if (decided && !submitted) return 'decided';
  if (submitted && !decided) return 'submitted';
  return null;
}

export function alignDateField(question: string, spec: QuerySpec): QuerySpec {
  if (spec.dataset !== 'onboarding') return spec;
  const named = namedDateField(question);
  if (!named) return spec;
  return { ...spec, dateField: named };
}

export function dateFieldNote(question: string, spec: QuerySpec): string | null {
  if (spec.dataset !== 'onboarding') return null;
  const named = namedDateField(question);
  if (spec.dateField === 'decided' || named === 'decided') {
    return 'Dates use the decision date.';
  }
  if (
    spec.filters.some((filter) => filter.field === 'date') ||
    spec.dimensions.some(
      (dimension) => dimension === 'month' || dimension === 'quarter' || dimension === 'year',
    )
  ) {
    return 'Dates use the submission date.';
  }
  return null;
}

export function alignRateIntent(question: string, spec: QuerySpec): QuerySpec {
  const text = textOf(question);
  if (spec.dataset !== 'onboarding' || spec.intent === 'list') return spec;
  const wantsPercent = /\bpercent(?:age)?\b|\brate\b|\bshare\b/.test(text);
  if (!wantsPercent) return spec;
  const rejected = /\breject/.test(text);
  const approved = /\bapprov/.test(text);
  if (rejected === approved) return spec;
  const measure: MeasureId = rejected ? 'rejection_rate' : 'approval_rate';
  const filters = spec.filters.filter((filter) => filter.field !== 'status');
  const measures = spec.measures.includes(measure)
    ? spec.measures
    : [measure, ...spec.measures.filter((item) => item !== 'application_count')];
  return { ...spec, measures, filters };
}

function shareFilters(question: string, spec: QuerySpec): QueryFilter[] {
  const text = textOf(question);
  const entities = extractEntities(question);
  const ofAll = text.match(/\b(?:percentage|percent|share) of all ([a-z ]+?)(?: customers?)?\b/);
  if (ofAll?.[1]) {
    const phrase = ofAll[1];
    const city = entities.cities.find((item) => phrase.includes(item.toLowerCase()));
    if (city) return [{ field: 'city', op: 'eq', value: city }];
    const region = phrase.match(/\b(north|south|east|west)\b/)?.[1];
    if (region) {
      return [{ field: 'region', op: 'eq', value: region[0]!.toUpperCase() + region.slice(1) }];
    }
  }
  return spec.filters.filter((filter) => filter.field !== 'status');
}

export function alignShareIntent(question: string, spec: QuerySpec): QuerySpec {
  const text = textOf(question);
  if (!/\bpercent(?:age)?\b|\bshare\b/.test(text)) return spec;
  if (spec.dataset === 'onboarding' && /\breject|\bapprov/.test(text)) return spec;
  if (spec.shareOf) return spec;
  return { ...spec, shareOf: { filters: shareFilters(question, spec) } };
}

export function alignPlan(question: string, spec: QuerySpec): QuerySpec {
  return alignShareIntent(question, alignRateIntent(question, alignDateField(question, spec)));
}
