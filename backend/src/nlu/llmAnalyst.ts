import type { QuerySpec } from '@cda/shared';
import { config } from '../config.js';
import { logger } from '../logger.js';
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
import { capabilitySuggestions, metaGuidance } from './clarify.js';
import { looksLikeSql } from './extract.js';
import { questionGuardMessage } from './guards.js';
import { MockAnalyst } from './mockAnalyst.js';
import { LlmRequestError, OpenAiCompatibleClient, type ChatClient } from './openaiClient.js';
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

export interface LlmAnalystOptions {
  name?: string;
  client?: ChatClient;
  apiKey?: string;
  baseUrl?: string;
  model?: string;
  timeoutMs?: number;
  fallback?: Analyst;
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
    '  "kind": "query" | "clarify" | "unsupported" | "unsafe",',
    '  "rationale": string,',
    '  "suggestions": string[],',
    '  "assumptions": string[],',
    '  "candidates": [{"question": string, "label": string, "templateId": string}],',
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
    'If the question is ambiguous or could reasonably mean two or more analyses, do NOT guess. Set kind to clarify, spec to null, and return 2 or 3 candidates. Each candidate.question must be a concrete, ready-to-run natural-language question, and candidate.label must name the analysis.',
    'If the question is under-specified but clearly one analysis, set kind to query, fill the spec with sensible defaults, and list those defaults in assumptions. Examples: no grouping -> group by branch for rejection questions; no date range -> all available dates 2025-2026; no top-N -> top 5.',
    'If the question cannot be answered from this schema, set kind to unsupported, spec to null, and include close suggestions.',
    'Never return SQL inside rationale, suggestions, assumptions, or candidate questions.',
    'Example analyses:',
    templates,
  ].join('\n');
}

function extractBalancedObject(text: string): string | null {
  const start = text.indexOf('{');
  if (start < 0) return null;
  let depth = 0;
  let inString = false;
  let escaped = false;
  for (let index = start; index < text.length; index += 1) {
    const char = text[index];
    if (inString) {
      if (escaped) {
        escaped = false;
      } else if (char === '\\') {
        escaped = true;
      } else if (char === '"') {
        inString = false;
      }
      continue;
    }
    if (char === '"') {
      inString = true;
      continue;
    }
    if (char === '{') depth += 1;
    if (char === '}') {
      depth -= 1;
      if (depth === 0) {
        return text.slice(start, index + 1);
      }
    }
  }
  return null;
}

export function extractJsonObject(raw: string): unknown {
  const trimmed = raw.replace(/^\uFEFF/, '').trim();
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
  const objectText = extractBalancedObject(candidate);
  if (!objectText) {
    throw new QuerySecurityError('Model output was not valid JSON.');
  }

  try {
    return JSON.parse(objectText) as unknown;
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

function parseCandidates(
  value: unknown,
): Array<{ question: string; label: string; templateId?: string }> {
  if (!Array.isArray(value)) return [];
  const candidates: Array<{ question: string; label: string; templateId?: string }> = [];
  for (const item of value.slice(0, 3)) {
    if (typeof item === 'string') {
      const question = item.trim();
      if (question.length >= 4 && question.length <= 200 && !looksLikeSql(question)) {
        candidates.push({ question, label: question });
      }
      continue;
    }
    if (typeof item !== 'object' || item === null) continue;
    const record = item as Record<string, unknown>;
    const question = typeof record.question === 'string' ? record.question.trim() : '';
    const label =
      typeof record.label === 'string' && record.label.trim() !== ''
        ? record.label.trim()
        : question;
    if (
      question.length < 4 ||
      question.length > 200 ||
      looksLikeSql(question) ||
      looksLikeSql(label)
    ) {
      continue;
    }
    const candidate: { question: string; label: string; templateId?: string } = { question, label };
    if (typeof record.templateId === 'string' && record.templateId.trim() !== '') {
      candidate.templateId = record.templateId.trim();
    }
    candidates.push(candidate);
  }
  return candidates;
}

export function parseModelInterpretation(payload: unknown, question = ''): Interpretation {
  if (typeof payload !== 'object' || payload === null) {
    throw new QuerySecurityError('Model output was not an object.');
  }
  const record = payload as Record<string, unknown>;
  const suggestions = asStringArray(record.suggestions);
  const fallbackSuggestions = suggestions.length > 0 ? suggestions : closestSuggestions(question);

  if (record.kind === 'clarify' || record.kind === 'needs_clarification') {
    const rawCandidates = Array.isArray(record.candidates)
      ? record.candidates
      : Array.isArray(record.suggestions)
        ? record.suggestions
        : [];
    const candidateHasSql = rawCandidates.some((item) => {
      if (typeof item === 'string') return looksLikeSql(item);
      if (typeof item !== 'object' || item === null) return false;
      const question = (item as Record<string, unknown>).question;
      const label = (item as Record<string, unknown>).label;
      return (
        (typeof question === 'string' && looksLikeSql(question)) ||
        (typeof label === 'string' && looksLikeSql(label))
      );
    });
    if (candidateHasSql) {
      throw new QuerySecurityError('Model clarification candidates contained SQL.');
    }
    const candidates = parseCandidates(record.candidates ?? record.suggestions);
    if (candidates.length < 2) {
      return {
        kind: 'unsupported',
        confidence: typeof record.confidence === 'number' ? record.confidence : 0.4,
        templateId: null,
        spec: null,
        rationale:
          typeof record.rationale === 'string' && record.rationale.trim() !== ''
            ? record.rationale
            : 'The question was ambiguous, but the model did not return enough concrete alternatives.',
        suggestions: fallbackSuggestions,
      };
    }
    return {
      kind: 'clarify',
      confidence: typeof record.confidence === 'number' ? record.confidence : 0.45,
      templateId: null,
      spec: null,
      rationale:
        typeof record.rationale === 'string' && record.rationale.trim() !== ''
          ? record.rationale
          : 'That question could match more than one analysis. Pick the interpretation you meant.',
      suggestions: candidates.map((candidate) => candidate.question),
      candidates,
    };
  }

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

  const assumptions = asStringArray(record.assumptions).filter((item) => !looksLikeSql(item));
  const interpretation: Interpretation = {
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
  if (assumptions.length > 0) interpretation.assumptions = assumptions;
  return interpretation;
}

export function parseModelOutput(raw: string, question = ''): Interpretation {
  return parseModelInterpretation(extractJsonObject(raw), question);
}

export class LlmAnalyst implements Analyst {
  readonly name: string;
  private readonly client: ChatClient | null;
  private readonly fallback: Analyst;
  private readonly model: string;

  constructor(options: LlmAnalystOptions = {}) {
    this.name = options.name ?? 'llm';
    this.model = options.model ?? '';
    this.fallback = options.fallback ?? new MockAnalyst();
    const apiKey = options.apiKey ?? '';
    this.client =
      options.client ??
      (apiKey && options.baseUrl && options.model
        ? new OpenAiCompatibleClient({
            apiKey,
            baseUrl: options.baseUrl,
            model: options.model,
            timeoutMs: options.timeoutMs ?? 20_000,
            providerLabel: this.name,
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

    const meta = metaGuidance(question);
    if (meta) {
      return {
        kind: 'unsupported',
        confidence: 0,
        templateId: null,
        spec: null,
        rationale: meta,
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

    if (!this.client) {
      logger.warn('llm_missing_config', { provider: this.name });
      return this.fallback.interpret(question, context);
    }

    try {
      const raw = await this.client.complete([
        { role: 'system', content: buildSystemPrompt(context) },
        { role: 'user', content: question },
      ]);
      return parseModelOutput(raw, question);
    } catch (error) {
      if (error instanceof LlmRequestError && error.kind === 'model') {
        logger.warn('llm_invalid_model_fallback_mock', {
          provider: this.name,
          model: this.model,
          error: error.message,
        });
        const fallback = await this.fallback.interpret(question, context);
        return {
          ...fallback,
          rationale: `${fallback.rationale} The configured model was rejected, so the mock interpreter answered instead.`,
        };
      }

      const message =
        error instanceof QuerySecurityError
          ? error.message
          : error instanceof LlmRequestError
            ? error.message
            : 'The language model request failed or returned an unusable response.';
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

export function createGrokAnalyst(): LlmAnalyst {
  return new LlmAnalyst({
    name: 'grok',
    apiKey: config.xaiApiKey,
    baseUrl: config.xaiBaseUrl,
    model: config.xaiModel,
    timeoutMs: config.xaiTimeoutMs,
  });
}

export function createOpenAiCompatibleAnalyst(): LlmAnalyst {
  return new LlmAnalyst({
    name: 'openai-compatible',
    apiKey: config.llmApiKey,
    baseUrl: config.llmBaseUrl,
    model: config.llmModel,
    timeoutMs: config.llmTimeoutMs,
  });
}
