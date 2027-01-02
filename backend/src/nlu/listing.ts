import type { DatasetId, QuerySpec } from '@cda/shared';
import { QUERY_TEMPLATES } from '../query/catalog.js';
import { entityFilters, extractEntities, normalizeQuestion } from './extract.js';
import { expandSynonyms } from './lexicon.js';

const LIST_VERBS =
  /\b(list|listing|roster|directory|dump|display|give me|show me|show all|show the|all the)\b/;
const LIST_NOUNS: Array<{ dataset: DatasetId; pattern: RegExp; templateId: string }> = [
  {
    dataset: 'customers',
    pattern: /\b(customers?|clients?|accounts?)\b/,
    templateId: 'list_customers',
  },
  {
    dataset: 'branches',
    pattern: /\b(branch|branches|branch list|offices?)\b/,
    templateId: 'list_branches',
  },
  {
    dataset: 'onboarding',
    pattern: /\b(applications?|onboarding applications?)\b/,
    templateId: 'list_applications',
  },
  {
    dataset: 'transactions',
    pattern: /\b(transactions?|payments?)\b/,
    templateId: 'list_transactions',
  },
];

const AGGREGATE_BLOCK =
  /\b(how many|count|counts|number of|top|highest|rate|ratio|average|avg|trend|monthly|quarterly|yearly|by segment|by branch|by month|by status|by city|by channel|compare|versus|vs|kpi|volume|value|spend)\b/;

export interface ListMatch {
  dataset: DatasetId;
  templateId: string;
  spec: QuerySpec;
}

export function detectListRequest(question: string): ListMatch | null {
  const text = expandSynonyms(normalizeQuestion(question));
  if (text.length < 4) return null;
  if (AGGREGATE_BLOCK.test(text) && !/\b(list|listing|show all|all the)\b/.test(text)) {
    return null;
  }

  const wantsList =
    LIST_VERBS.test(text) ||
    /\b(customer|client|branch|application|transaction) list\b/.test(text) ||
    /\blist of\b/.test(text) ||
    /\bshow all\b/.test(text) ||
    /^(customers|branches|applications|transactions)$/.test(text);

  if (!wantsList) return null;

  const match = LIST_NOUNS.find((item) => item.pattern.test(text));
  if (!match) return null;

  const template = QUERY_TEMPLATES[match.templateId];
  if (!template) return null;

  const spec: QuerySpec = {
    ...template.spec,
    dimensions: [...template.spec.dimensions],
    measures: [...template.spec.measures],
    filters: [...template.spec.filters],
  };
  if (template.spec.columns) {
    spec.columns = [...template.spec.columns];
  }

  if (match.dataset !== 'branches') {
    const extra = entityFilters(extractEntities(question), match.dataset, {
      includeStatus: true,
    });
    spec.filters = extra;
  } else {
    const entities = extractEntities(question);
    const filters = [];
    if (entities.cities.length === 1 && entities.cities[0]) {
      filters.push({ field: 'city' as const, op: 'eq' as const, value: entities.cities[0] });
    }
    if (entities.branches.length === 1 && entities.branches[0]) {
      filters.push({ field: 'branch' as const, op: 'eq' as const, value: entities.branches[0] });
    }
    spec.filters = filters;
  }

  const offsetMatch = text.match(/\b(?:next|offset)\s+(\d{1,4})\b/);
  if (offsetMatch?.[1]) {
    spec.offset = Number.parseInt(offsetMatch[1], 10);
  } else if (/\bnext page\b|\bnext 50\b/.test(text)) {
    spec.offset = 50;
  }

  return { dataset: match.dataset, templateId: match.templateId, spec };
}
