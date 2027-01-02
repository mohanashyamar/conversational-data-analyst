import type { AiProviderId, ConversationTurn, QuerySpec } from '@cda/shared';
import { config } from '../config.js';
import { logger } from '../logger.js';
import { validateQuerySpec } from '../query/validateSpec.js';
import { recordAttempt } from './ledger.js';
import { DEFAULT_LIST_COLUMNS, QuerySecurityError } from '../security/allowlist.js';
import { capabilitySuggestions, metaGuidance } from './clarify.js';
import { looksLikeSql } from './extract.js';
import { containsPlaceholder, normalizeCompletionText } from './normalizeCompletion.js';
import { looksLikePromptInjection, looksLikeWriteRequest, questionGuardMessage } from './guards.js';
import { OpenAiCompatibleClient, type ChatClient } from './openaiClient.js';
import {
  buildPlannerSystemPrompt,
  buildPlannerUserPrompt,
  buildRepairUserPrompt,
  buildSelfCheckPrompt,
} from './prompts.js';
import { validateReadOnlySql } from '../query/safeSql.js';
import { parseDeclaredOutputs } from '../presentation/units.js';
import { closestSuggestions } from './suggestions.js';
import {
  AnalystProviderError,
  ModelOutputError,
  type Analyst,
  type AnalystContext,
  type Interpretation,
} from './types.js';

const MAX_MODEL_OUTPUT_CHARS = 8_000;

const SEGMENT_ALIASES: Record<string, 'Retail' | 'SME' | 'Corporate'> = {
  retail: 'Retail',
  sme: 'SME',
  corporate: 'Corporate',
};

const CITY_ALIASES: Record<string, 'Bengaluru'> = {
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
  maxTokens?: number;
  fallbackModels?: string[];
  extraHeaders?: Record<string, string>;
  fallback?: Analyst | null;
  providerId?: AiProviderId;
  providerLabel?: string;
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
  const trimmed = normalizeCompletionText(raw);
  if (trimmed.length === 0) {
    throw new QuerySecurityError('Model output was empty.');
  }
  if (trimmed.length > MAX_MODEL_OUTPUT_CHARS) {
    throw new QuerySecurityError('Model output exceeded the maximum allowed size.');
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

function asStringList(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.filter((item): item is string => typeof item === 'string');
  }
  if (typeof value === 'string' && value.trim() !== '') {
    return value
      .split(/[,\s]+/)
      .map((item) => item.trim())
      .filter(Boolean);
  }
  return [];
}

function coerceNumber(value: unknown): unknown {
  if (typeof value === 'number') return value;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) {
    return Number(value);
  }
  return value;
}

function coerceSpec(input: unknown): unknown {
  if (typeof input !== 'object' || input === null || Array.isArray(input)) {
    return input;
  }
  const record = { ...(input as Record<string, unknown>) };
  if (typeof record.dataset === 'string') {
    const dataset = record.dataset.trim().toLowerCase();
    if (dataset === 'applications' || dataset === 'onboarding_applications') {
      record.dataset = 'onboarding';
    } else {
      record.dataset = dataset;
    }
  }
  if (record.groupBy !== undefined && record.dimensions === undefined) {
    record.dimensions = record.groupBy;
  }
  if (record.metrics !== undefined && record.measures === undefined) {
    record.measures = record.metrics;
  }
  record.dimensions = asStringList(record.dimensions);
  record.measures = asStringList(record.measures);
  if (record.filters === undefined || record.filters === null) record.filters = [];
  else if (!Array.isArray(record.filters)) {
    throw new QuerySecurityError('Model output included malformed filters.');
  }
  if (record.dateField === null || record.dateField === '') delete record.dateField;
  if (record.orderBy === null) delete record.orderBy;
  if (record.limit === null) delete record.limit;
  if (record.offset === null) delete record.offset;
  if (record.shareOf === null || record.shareOf === undefined) delete record.shareOf;
  else if (Array.isArray(record.shareOf)) record.shareOf = { filters: record.shareOf };
  else if (
    typeof record.shareOf === 'object' &&
    record.shareOf !== null &&
    !Array.isArray((record.shareOf as { filters?: unknown }).filters)
  ) {
    delete record.shareOf;
  }
  if (
    typeof record.orderBy === 'object' &&
    record.orderBy !== null &&
    !(record.orderBy as { measure?: unknown }).measure &&
    !(record.orderBy as { dimension?: unknown }).dimension &&
    !(record.orderBy as { column?: unknown }).column
  ) {
    delete record.orderBy;
  }
  if (typeof record.limit === 'number' && record.limit > 500) record.limit = 500;
  if (typeof record.limit !== 'undefined') record.limit = coerceNumber(record.limit);
  if (typeof record.offset !== 'undefined') record.offset = coerceNumber(record.offset);
  if (typeof record.topN !== 'undefined') record.topN = coerceNumber(record.topN);

  if (typeof record.dateField === 'string') {
    const dateField = record.dateField.trim().toLowerCase();
    record.dateField = /decid|decision|approv|disburs/.test(dateField)
      ? 'decided'
      : /submit|application/.test(dateField)
        ? 'submitted'
        : dateField;
  }
  if (typeof record.dateFrom === 'string' || typeof record.dateTo === 'string') {
    const filters = Array.isArray(record.filters) ? [...record.filters] : [];
    if (typeof record.dateFrom === 'string') {
      filters.push({ field: 'date', op: 'gte', value: record.dateFrom });
    }
    if (typeof record.dateTo === 'string') {
      filters.push({ field: 'date', op: 'lte', value: record.dateTo });
    }
    record.filters = filters;
  }

  if (record.intent === 'list') {
    record.intent = 'list';
    record.dimensions = [];
    record.measures = [];
    if (
      (!Array.isArray(record.columns) || record.columns.length === 0) &&
      typeof record.dataset === 'string' &&
      record.dataset in DEFAULT_LIST_COLUMNS
    ) {
      record.columns = [
        ...DEFAULT_LIST_COLUMNS[record.dataset as keyof typeof DEFAULT_LIST_COLUMNS],
      ];
    }
  } else if (
    Array.isArray(record.measures) &&
    record.measures.length === 0 &&
    typeof record.dataset === 'string'
  ) {
    if (record.dataset === 'onboarding') record.measures = ['application_count'];
    if (record.dataset === 'transactions') record.measures = ['transaction_value'];
    if (record.dataset === 'customers' || record.dataset === 'branches') {
      record.measures = ['customer_count'];
    }
  }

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
        const field = item.field.trim().toLowerCase();
        item.field =
          field === 'name' || field === 'customer_name' || field === 'full_name'
            ? 'customer'
            : field;
        item.value = canonicalizeValue(String(item.field), item.value);
      }
      if (typeof item.operator === 'string' && typeof item.op !== 'string') {
        item.op = item.operator;
      }
      if (typeof item.field === 'string') {
        const field = item.field.trim().toLowerCase();
        if (
          [
            'occurred_at',
            'submitted_at',
            'decided_at',
            'onboarded_at',
            'occurred',
            'submitted',
            'decided',
            'onboarded',
          ].includes(field)
        ) {
          item.field = 'date';
        }
      }
      if (typeof item.op === 'string') {
        const op = item.op.trim().toLowerCase();
        item.op =
          op === '=' || op === '==' || op === 'equals'
            ? 'eq'
            : op === '>='
              ? 'gte'
              : op === '<='
                ? 'lte'
                : op === '>'
                  ? 'gt'
                  : op === '<'
                    ? 'lt'
                    : op;
      }
      return item;
    });
  }

  if (typeof record.orderBy === 'object' && record.orderBy !== null) {
    const order = { ...(record.orderBy as Record<string, unknown>) };
    if (typeof order.direction === 'string') {
      order.direction = order.direction.toLowerCase() === 'asc' ? 'asc' : 'desc';
    }
    record.orderBy = order;
  }

  delete record.timeGrain;
  delete record.topN;
  delete record.sort;
  delete record.groupBy;
  delete record.metrics;
  delete record.dateFrom;
  delete record.dateTo;
  return record;
}

export function sanitizePlannerText(value: unknown, fallback: string): string {
  if (typeof value !== 'string' || value.trim() === '') return fallback;
  const text = value
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
    .replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, '')
    .trim();
  if (text === '') return fallback;
  if (
    /^(the user asked|the user wants|the user is asking|the user requested|the user's query|user asks|user wants|i need to|let me|we need to|the question is)/i.test(
      text,
    ) ||
    /\bspec vocabulary\b|\btyped spec\b|\bin the schema\b/i.test(text) ||
    /\b(chain of thought|reasoning:|wait, let me|let me re-check|let me check)\b/i.test(text)
  ) {
    return fallback;
  }
  if (containsPlaceholder(text)) return fallback;
  if (/\blowest highest\b/i.test(text)) return fallback;
  return text;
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
        rationale: sanitizePlannerText(
          record.rationale,
          'The question was ambiguous, but the model did not return enough concrete alternatives.',
        ),
        suggestions: fallbackSuggestions,
      };
    }
    return {
      kind: 'clarify',
      confidence: typeof record.confidence === 'number' ? record.confidence : 0.45,
      templateId: null,
      spec: null,
      rationale: sanitizePlannerText(
        record.rationale,
        'That question could match more than one analysis. Pick the interpretation you meant.',
      ),
      suggestions: candidates.map((candidate) => candidate.question),
      candidates,
    };
  }

  if (record.kind === 'chat') {
    return {
      kind: 'chat',
      confidence: typeof record.confidence === 'number' ? record.confidence : 0.7,
      templateId: null,
      spec: null,
      rationale: sanitizePlannerText(
        typeof record.answer === 'string' ? record.answer : record.rationale,
        'I can answer questions about this banking dataset. Try a suggested question.',
      ),
      suggestions: fallbackSuggestions,
    };
  }

  if (record.kind === 'unsupported' || record.kind === 'unsafe') {
    const questionIsUnsafe =
      looksLikeSql(question) ||
      looksLikeWriteRequest(question) ||
      looksLikePromptInjection(question);
    if (record.kind === 'unsafe' && !questionIsUnsafe && (record.spec || record.sql)) {
      record.kind = 'query';
    } else {
      return {
        kind: record.kind === 'unsafe' && !questionIsUnsafe ? 'unsupported' : record.kind,
        confidence: typeof record.confidence === 'number' ? record.confidence : 0.4,
        templateId: null,
        spec: null,
        rationale: sanitizePlannerText(
          record.rationale,
          'I could not map that question to this dataset.',
        ),
        suggestions: fallbackSuggestions,
      };
    }
  }

  const specSource =
    record.kind === 'query' || record.spec !== undefined
      ? record.spec
      : record.dataset !== undefined
        ? record
        : null;

  const rationaleSource =
    typeof record.answer === 'string' && record.answer.trim() !== ''
      ? record.answer
      : record.rationale;

  const sqlText = typeof record.sql === 'string' ? record.sql.trim() : '';
  if (sqlText && (specSource === null || specSource === undefined)) {
    const sql = validateReadOnlySql(sqlText);
    return {
      kind: 'query',
      confidence: typeof record.confidence === 'number' ? Math.min(0.99, record.confidence) : 0.8,
      templateId: null,
      spec: null,
      sql,
      rationale: sanitizePlannerText(
        rationaleSource,
        'Mapped the question to a validated read-only SELECT.',
      ),
      suggestions: [],
    };
  }

  if (specSource === null || specSource === undefined) {
    throw new QuerySecurityError('Model output used an unknown interpretation kind.');
  }

  let spec: QuerySpec;
  try {
    spec = validateQuerySpec(coerceSpec(specSource));
  } catch (error) {
    if (sqlText) {
      const sql = validateReadOnlySql(sqlText);
      return {
        kind: 'query',
        confidence: typeof record.confidence === 'number' ? Math.min(0.99, record.confidence) : 0.8,
        templateId: null,
        spec: null,
        sql,
        rationale: sanitizePlannerText(
          rationaleSource,
          'Mapped the question to a validated read-only SELECT.',
        ),
        suggestions: [],
      };
    }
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
    rationale: sanitizePlannerText(
      rationaleSource,
      'Mapped the question to an allow-listed query specification.',
    ),
    suggestions: [],
  };
  if (assumptions.length > 0) interpretation.assumptions = assumptions;
  if (Array.isArray(record.removed)) {
    interpretation.removed = record.removed.filter(
      (item): item is string => typeof item === 'string',
    );
  }
  if (typeof record.language === 'string') interpretation.language = record.language;
  if (
    record.resultShape === 'scalar' ||
    record.resultShape === 'ranking' ||
    record.resultShape === 'grouped' ||
    record.resultShape === 'comparison' ||
    record.resultShape === 'list'
  ) {
    interpretation.resultShape = record.resultShape;
  }
  const outputs = parseDeclaredOutputs(record.outputs);
  if (outputs.length > 0) interpretation.outputs = outputs;
  if (typeof record.shareRequested === 'boolean')
    interpretation.shareRequested = record.shareRequested;
  return interpretation;
}

function attachPlanMetadata(interpretation: Interpretation, raw: string): Interpretation {
  try {
    const payload = extractJsonObject(raw);
    if (typeof payload !== 'object' || payload === null) return interpretation;
    const record = payload as Record<string, unknown>;
    if (typeof record.language === 'string') interpretation.language = record.language;
    if (
      record.resultShape === 'scalar' ||
      record.resultShape === 'ranking' ||
      record.resultShape === 'grouped' ||
      record.resultShape === 'comparison' ||
      record.resultShape === 'list'
    ) {
      interpretation.resultShape = record.resultShape;
    }
    const outputs = parseDeclaredOutputs(record.outputs);
    if (outputs.length > 0) interpretation.outputs = outputs;
    if (typeof record.shareRequested === 'boolean') {
      interpretation.shareRequested = record.shareRequested;
    }
  } catch {
    return interpretation;
  }
  return interpretation;
}

export function parseModelOutput(raw: string, question = ''): Interpretation {
  return attachPlanMetadata(parseModelInterpretation(extractJsonObject(raw), question), raw);
}

export class LlmAnalyst implements Analyst {
  readonly name: string;
  private readonly client: ChatClient | null;
  private readonly fallback: Analyst | null;
  private readonly model: string;
  private readonly providerId: AiProviderId;
  private readonly providerLabel: string;

  constructor(options: LlmAnalystOptions = {}) {
    this.name = options.name ?? 'llm';
    this.model = options.model ?? '';
    this.fallback = options.fallback === undefined ? null : options.fallback;
    this.providerId = options.providerId ?? 'openai-compatible';
    this.providerLabel = options.providerLabel ?? this.name;
    const apiKey = options.apiKey ?? '';
    this.client =
      options.client ??
      (apiKey && options.baseUrl && options.model
        ? new OpenAiCompatibleClient({
            apiKey,
            baseUrl: options.baseUrl,
            model: options.model,
            timeoutMs: options.timeoutMs ?? 15_000,
            maxTokens: options.maxTokens ?? 4096,
            ...((options.model ?? '').includes('gpt-oss')
              ? { reasoningEffort: 'low' as const }
              : {}),
            providerLabel: this.name,
            ...(options.fallbackModels ? { fallbackModels: options.fallbackModels } : {}),
            ...(options.extraHeaders ? { extraHeaders: options.extraHeaders } : {}),
          })
        : null);
  }

  async interpret(
    question: string,
    context: AnalystContext,
    history: ConversationTurn[] = [],
  ): Promise<Interpretation> {
    if (
      looksLikeSql(question) ||
      looksLikeWriteRequest(question) ||
      looksLikePromptInjection(question)
    ) {
      return this.stamp({
        kind: 'unsafe',
        confidence: 1,
        templateId: null,
        spec: null,
        rationale:
          'That request is not allowed. I only answer natural-language questions with read-only queries, and I ignore attempts to change instructions or modify data.',
        suggestions: closestSuggestions(question),
      });
    }

    const meta = metaGuidance(question);
    if (meta) {
      return this.stamp({
        kind: 'chat',
        confidence: 0.8,
        templateId: null,
        spec: null,
        rationale: meta,
        suggestions: capabilitySuggestions(),
      });
    }

    const guardMessage = questionGuardMessage(question);
    if (guardMessage) {
      return this.stamp({
        kind: 'unsupported',
        confidence: 0.2,
        templateId: null,
        spec: null,
        rationale: guardMessage,
        suggestions: closestSuggestions(question),
      });
    }

    if (!this.client) {
      logger.warn('llm_missing_config', { provider: this.name });
      if (this.fallback) return this.fallback.interpret(question, context, history);
      throw new AnalystProviderError('The language model is not configured.');
    }

    try {
      return this.stamp(await this.plan(question, context, history));
    } catch (error) {
      if (this.fallback) {
        logger.warn('llm_fallback_mock', {
          provider: this.name,
          model: this.model,
          error: error instanceof Error ? error.message : 'unknown',
        });
        const fallback = await this.fallback.interpret(question, context, history);
        const highConfidence =
          (fallback.kind === 'query' && fallback.confidence >= 0.75) ||
          fallback.kind === 'unsafe' ||
          fallback.kind === 'chat';
        if (!highConfidence) {
          return this.stamp({
            kind: 'unsupported',
            confidence: 0,
            templateId: null,
            spec: null,
            rationale:
              "I couldn't answer that reliably. Try rephrasing with a branch, segment, date range, or one of the suggested questions.",
            suggestions: fallback.suggestions,
          });
        }
        return {
          ...fallback,
          rationale: `${fallback.rationale} The live model was unavailable or returned an unusable plan, so the mock interpreter answered instead.`,
        };
      }
      if (error instanceof ModelOutputError || error instanceof AnalystProviderError) throw error;
      throw new AnalystProviderError(
        error instanceof Error ? error.message : 'The language model request failed.',
      );
    }
  }

  private async completeCounted(
    messages: Array<{ role: 'system' | 'user' | 'assistant'; content: string }>,
  ): Promise<string> {
    if (!this.client) throw new AnalystProviderError('The language model is not configured.');
    const started = Date.now();
    const text = await this.client.complete(messages);
    recordAttempt(this.name, this.model, { ok: true, latencyMs: Date.now() - started });
    return text;
  }

  private stamp(interpretation: Interpretation): Interpretation {
    return {
      ...interpretation,
      provider: this.providerId,
      providerLabel: this.providerLabel,
    };
  }

  private async plan(
    question: string,
    context: AnalystContext,
    history: ConversationTurn[],
  ): Promise<Interpretation> {
    if (!this.client) {
      throw new AnalystProviderError('The language model is not configured.');
    }
    const system = buildPlannerSystemPrompt(context);
    const first = await this.completeCounted([
      { role: 'system', content: system },
      { role: 'user', content: buildPlannerUserPrompt(question, history) },
    ]);
    try {
      const parsed = parseModelOutput(first, question);
      if (parsed.kind !== 'query' || parsed.spec || parsed.sql) return parsed;
      throw new QuerySecurityError('The plan did not include a query or a read-only SELECT.');
    } catch (error) {
      const validationError = error instanceof Error ? error.message : 'Invalid model output.';
      logger.warn('llm_spec_repair', { provider: this.name, error: validationError });
      const repaired = await this.completeCounted([
        { role: 'system', content: system },
        {
          role: 'user',
          content: buildRepairUserPrompt(question, first, validationError, history),
        },
      ]);
      try {
        return parseModelOutput(repaired, question);
      } catch (repairError) {
        throw new ModelOutputError(
          repairError instanceof Error
            ? repairError.message
            : 'The language model returned an unusable query plan.',
        );
      }
    }
  }

  async review(
    question: string,
    plan: string,
    rows: Array<Record<string, string | number | null>>,
  ): Promise<Interpretation | null> {
    if (!this.client) return null;
    const raw = await this.completeCounted([
      { role: 'system', content: buildPlannerSystemPrompt({ knownBranches: [], knownCities: [] }) },
      { role: 'user', content: buildSelfCheckPrompt(question, plan, rows.slice(0, 8)) },
    ]);
    const parsed = JSON.parse(raw.includes('{') ? raw.slice(raw.indexOf('{')) : raw) as {
      ok?: boolean;
      spec?: unknown;
      sql?: unknown;
      reason?: string;
    };
    if (parsed.ok !== false) return null;
    return parseModelInterpretation(
      {
        kind: 'query',
        rationale: parsed.reason ?? 'Repaired the plan after the result check.',
        spec: parsed.spec ?? null,
        sql: parsed.sql ?? null,
      },
      question,
    );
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
