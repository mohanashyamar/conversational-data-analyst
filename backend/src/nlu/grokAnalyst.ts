import type { QuerySpec } from '@cda/shared';
import { config } from '../config.js';
import { QUERY_TEMPLATES } from '../query/catalog.js';
import { validateQuerySpec } from '../query/validateSpec.js';
import {
  ALLOWED_APP_STATUSES,
  ALLOWED_BRANCHES,
  ALLOWED_CHANNELS,
  ALLOWED_CITIES,
  ALLOWED_CUSTOMER_STATUSES,
  ALLOWED_SEGMENTS,
  QuerySecurityError,
} from '../security/allowlist.js';
import { looksLikeSql } from './extract.js';
import { XaiChatCompletionsClient, type GrokClient } from './grokClient.js';
import { SUGGESTED_QUESTIONS } from './lexicon.js';
import { closestSuggestions } from './suggestions.js';
import type { Analyst, AnalystContext, Interpretation } from './types.js';

const MAX_MODEL_OUTPUT_CHARS = 8_000;

const SEGMENT_ALIASES: Record<string, (typeof ALLOWED_SEGMENTS)[number]> = {
  retail: 'Retail',
  sme: 'SME',
  corporate: 'Corporate',
};

const CITY_ALIASES: Record<string, (typeof ALLOWED_CITIES)[number]> = {
  bangalore: 'Bengaluru',
  bengaluru: 'Bengaluru',
};

export interface GrokAnalystOptions {
  client?: GrokClient;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
}

function buildSystemPrompt(context: AnalystContext): string {
  const templates = Object.values(QUERY_TEMPLATES)
    .map((template) => `- ${template.id}: ${template.label}`)
    .join('\n');

  return [
    'You convert banking analytics questions into a JSON query specification.',
    'You MUST NOT write SQL, table DDL, or any database command.',
    'Return ONLY a JSON object with this shape:',
    '{',
    '  "kind": "query" | "unsupported" | "unsafe",',
    '  "rationale": string,',
    '  "suggestions": string[],',
    '  "spec": {',
    '    "dataset": "onboarding" | "transactions" | "customers" | "branches",',
    '    "dimensions": string[],',
    '    "measures": string[],',
    '    "filters": [{"field": string, "op": "eq"|"in"|"gte"|"lte", "value": string|number|array}],',
    '    "orderBy": {"measure"?: string, "dimension"?: string, "direction": "asc"|"desc"},',
    '    "limit": number,',
    '    "timeGrain": "month"|"quarter"|"year",',
    '    "topN": number,',
    '    "sort": {"measure"?: string, "dimension"?: string, "direction": "asc"|"desc"}',
    '  } | null',
    '}',
    'timeGrain, topN, and sort are optional aliases: time grain is stored as a month/quarter/year dimension, top-N is spec.limit, and sort is spec.orderBy.',
    'Allowed dimensions: month, quarter, year, segment, branch, status, customer, channel, city, rejection_reason.',
    'Allowed measures: application_count, approved_count, rejected_count, pending_count, rejection_rate, approval_rate, transaction_count, transaction_value, avg_transaction_value, customer_count.',
    `Allowed segments: ${ALLOWED_SEGMENTS.join(', ')}.`,
    `Allowed application statuses: ${ALLOWED_APP_STATUSES.join(', ')}.`,
    `Allowed customer statuses: ${ALLOWED_CUSTOMER_STATUSES.join(', ')}.`,
    `Allowed channels: ${ALLOWED_CHANNELS.join(', ')}.`,
    `Allowed branches: ${(context.knownBranches.length > 0 ? context.knownBranches : [...ALLOWED_BRANCHES]).join(', ')}.`,
    `Allowed cities: ${(context.knownCities.length > 0 ? context.knownCities : [...ALLOWED_CITIES]).join(', ')}.`,
    'Date filters must use YYYY-MM-DD with gte/lte.',
    'If the user asks for SQL or a write, set kind to unsafe and spec to null.',
    'If the question cannot be answered from this schema, set kind to unsupported, spec to null, and include close suggestions.',
    'Example analyses:',
    templates,
  ].join('\n');
}

function extractJsonObject(raw: string): unknown {
  const trimmed = raw.trim();
  if (trimmed.length === 0) {
    throw new QuerySecurityError('Model output was empty.');
  }
  if (trimmed.length > MAX_MODEL_OUTPUT_CHARS) {
    throw new QuerySecurityError('Model output exceeded the maximum allowed size.');
  }
  if (
    looksLikeSql(trimmed) ||
    /\b(select|insert|update|delete|drop|alter)\b[\s\S]*\b(from|into|table)\b/i.test(trimmed)
  ) {
    throw new QuerySecurityError('Model output contained SQL. Only a JSON query spec is accepted.');
  }

  const fenced = trimmed.match(/```(?:json)?\s*([\s\S]*?)```/i);
  const candidate = (fenced?.[1] ?? trimmed).trim();
  const start = candidate.indexOf('{');
  const end = candidate.lastIndexOf('}');
  if (start < 0 || end <= start) {
    throw new QuerySecurityError('Model output was not valid JSON.');
  }

  try {
    return JSON.parse(candidate.slice(start, end + 1)) as unknown;
  } catch {
    throw new QuerySecurityError('Model output was not valid JSON.');
  }
}

function canonicalizeValue(field: string, value: unknown): unknown {
  if (Array.isArray(value)) {
    return value.map((item) => canonicalizeValue(field, item));
  }
  if (typeof value !== 'string') return value;
  const lowered = value.trim().toLowerCase();
  if (field === 'segment') return SEGMENT_ALIASES[lowered] ?? value;
  if (field === 'city') return CITY_ALIASES[lowered] ?? value;
  if (field === 'status') {
    if (lowered === 'active' || lowered === 'dormant' || lowered === 'closed') {
      return lowered[0]!.toUpperCase() + lowered.slice(1);
    }
    return lowered;
  }
  if (field === 'channel') return lowered;
  return value;
}

function coerceSpec(input: unknown): unknown {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return input;
  }
  const record = { ...(input as Record<string, unknown>) };
  const dimensions = Array.isArray(record.dimensions)
    ? record.dimensions.filter((item): item is string => typeof item === 'string')
    : [];

  if (typeof record.timeGrain === 'string') {
    const grain = record.timeGrain;
    if (grain === 'month' || grain === 'quarter' || grain === 'year') {
      const withoutTime = dimensions.filter(
        (dimension) => dimension !== 'month' && dimension !== 'quarter' && dimension !== 'year',
      );
      record.dimensions = [grain, ...withoutTime];
    }
  }

  if (typeof record.topN === 'number' && record.limit === undefined) {
    record.limit = record.topN;
  }
  if (record.sort !== undefined && record.orderBy === undefined) {
    record.orderBy = record.sort;
  }

  if (Array.isArray(record.filters)) {
    record.filters = record.filters.map((filter) => {
      if (typeof filter !== 'object' || filter === null) return filter;
      const item = { ...(filter as Record<string, unknown>) };
      if (typeof item.field === 'string') {
        item.value = canonicalizeValue(item.field, item.value);
      }
      return item;
    });
  }

  delete record.timeGrain;
  delete record.topN;
  delete record.sort;
  return record;
}

function asStringArray(value: unknown): string[] {
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === 'string').slice(0, 6);
}

export function parseModelInterpretation(payload: unknown, question = ''): Interpretation {
  if (typeof payload !== 'object' || payload === null) {
    throw new QuerySecurityError('Model output was not an object.');
  }
  const record = payload as Record<string, unknown>;
  const suggestions = asStringArray(record.suggestions);
  const fallbackSuggestions = suggestions.length > 0 ? suggestions : closestSuggestions(question);

  if (record.kind === 'unsupported' || record.kind === 'unsafe') {
    return {
      kind: record.kind,
      confidence: typeof record.confidence === 'number' ? record.confidence : 0.4,
      templateId: null,
      spec: null,
      rationale:
        typeof record.rationale === 'string' && record.rationale.trim() !== ''
          ? record.rationale
          : record.kind === 'unsafe'
            ? 'The model output was classified as unsafe.'
            : 'The question could not be mapped to a supported analysis.',
      suggestions: fallbackSuggestions,
    };
  }

  const specSource =
    record.kind === 'query' || record.spec !== undefined
      ? record.spec
      : record.dataset !== undefined
        ? record
        : null;

  if (specSource === null || specSource === undefined) {
    throw new QuerySecurityError('Model output used an unknown interpretation kind.');
  }

  let spec: QuerySpec;
  try {
    spec = validateQuerySpec(coerceSpec(specSource));
  } catch (error) {
    if (error instanceof QuerySecurityError) {
      throw error;
    }
    throw new QuerySecurityError('Model output included a query spec outside the allow-list.');
  }

  return {
    kind: 'query',
    confidence: typeof record.confidence === 'number' ? Math.min(0.99, record.confidence) : 0.8,
    templateId: typeof record.templateId === 'string' ? record.templateId : null,
    spec,
    rationale:
      typeof record.rationale === 'string' && record.rationale.trim() !== ''
        ? record.rationale
        : 'Mapped the question to an allow-listed query specification.',
    suggestions: [],
  };
}

export function parseModelOutput(raw: string, question = ''): Interpretation {
  return parseModelInterpretation(extractJsonObject(raw), question);
}

export class GrokAnalyst implements Analyst {
  readonly name = 'grok';
  private readonly client: GrokClient | null;
  private readonly apiKey: string;

  constructor(options: GrokAnalystOptions = {}) {
    this.apiKey = options.apiKey ?? config.xaiApiKey;
    this.client =
      options.client ??
      (this.apiKey
        ? new XaiChatCompletionsClient({
            apiKey: this.apiKey,
            baseUrl: options.baseUrl ?? config.xaiBaseUrl,
            model: options.model ?? config.xaiModel,
            timeoutMs: options.timeoutMs ?? config.xaiTimeoutMs,
          })
        : null);
  }

  async interpret(question: string, context: AnalystContext): Promise<Interpretation> {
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

    if (!this.client) {
      return {
        kind: 'unsupported',
        confidence: 0,
        templateId: null,
        spec: null,
        rationale:
          'Grok is selected but XAI_API_KEY is not set. Add a key from console.x.ai or switch AI_PROVIDER=mock.',
        suggestions: [...SUGGESTED_QUESTIONS],
      };
    }

    try {
      const raw = await this.client.complete([
        { role: 'system', content: buildSystemPrompt(context) },
        { role: 'user', content: question },
      ]);
      return parseModelOutput(raw, question);
    } catch (error) {
      const message =
        error instanceof QuerySecurityError
          ? error.message
          : 'The Grok request failed or returned an unusable response.';
      return {
        kind: error instanceof QuerySecurityError ? 'unsafe' : 'unsupported',
        confidence: 0,
        templateId: null,
        spec: null,
        rationale: message,
        suggestions: closestSuggestions(question),
      };
    }
  }
}
