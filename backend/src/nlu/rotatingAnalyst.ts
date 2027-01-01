import type { ConversationTurn } from '@cda/shared';
import { logger } from '../logger.js';
import { recordAttempt } from './ledger.js';
import { LlmAnalyst } from './llmAnalyst.js';
import { MockAnalyst } from './mockAnalyst.js';
import type { RegisteredModel } from './registry.js';
import { selectModels } from './rotation.js';
import {
  AnalystProviderError,
  type Analyst,
  type AnalystContext,
  type Interpretation,
} from './types.js';

const ATTEMPT_TIMEOUT_MS = 8_000;
const MAX_LIVE_ATTEMPTS = 3;
const DEADLINE_MS = 22_000;

export class RotatingAnalyst implements Analyst {
  readonly name = 'rotation';

  constructor(
    private readonly models: RegisteredModel[],
    private readonly fallback: Analyst = new MockAnalyst(),
  ) {}

  async interpret(
    question: string,
    context: AnalystContext,
    history: ConversationTurn[] = [],
  ): Promise<Interpretation> {
    const deadline = Date.now() + DEADLINE_MS;
    const chosen = selectModels(this.models, MAX_LIVE_ATTEMPTS);
    const failures: string[] = [];

    for (const model of chosen) {
      if (Date.now() > deadline) break;
      const started = Date.now();
      const analyst = new LlmAnalyst({
        name: model.provider,
        providerId: 'openai-compatible',
        providerLabel: model.label,
        apiKey: model.apiKey,
        baseUrl: model.baseUrl,
        model: model.model,
        timeoutMs: Math.min(ATTEMPT_TIMEOUT_MS, Math.max(1_000, deadline - Date.now())),
        fallback: null,
        ...(model.extraHeaders ? { extraHeaders: model.extraHeaders } : {}),
      });
      try {
        const result = await analyst.interpret(question, context, history);
        recordAttempt(model.provider, model.model, {
          ok: true,
          latencyMs: Date.now() - started,
        });
        return { ...result, providerLabel: model.label };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'provider failed';
        failures.push(`${model.label}: ${message}`);
        const paymentRequired = /\b402\b/.test(message);
        const dailyCap = /429/.test(message) && /day|daily|rpd|quota/i.test(message);
        const retryAfter = message.match(/retry-after=(\d+(?:\.\d+)?)/i);
        const retryMs = retryAfter?.[1] ? Number(retryAfter[1]) * 1000 : 0;
        recordAttempt(model.provider, model.model, {
          ok: false,
          latencyMs: Date.now() - started,
          error: message,
          cooldownMs: paymentRequired
            ? 24 * 60 * 60 * 1000
            : dailyCap
              ? 6 * 60 * 60 * 1000
              : /429|rate/i.test(message)
                ? Math.max(30_000, retryMs)
                : 15_000,
        });
        logger.warn('ai_provider_rotate', {
          provider: model.provider,
          model: model.model,
          error: message,
        });
      }
    }

    logger.warn('ai_providers_busy', { failures });
    return {
      kind: 'unsupported',
      confidence: 0,
      templateId: null,
      spec: null,
      rationale: 'AI providers are busy, please retry in a few seconds.',
      suggestions: [],
      provider: 'mock',
      providerLabel: 'Unavailable',
    };
  }

  async review(
    question: string,
    plan: string,
    rows: Array<Record<string, string | number | null>>,
  ): Promise<Interpretation | null> {
    const model = selectModels(this.models, 1)[0];
    if (!model) return null;
    const analyst = new LlmAnalyst({
      name: model.provider,
      providerId: 'openai-compatible',
      providerLabel: model.label,
      apiKey: model.apiKey,
      baseUrl: model.baseUrl,
      model: model.model,
      timeoutMs: ATTEMPT_TIMEOUT_MS,
      fallback: null,
      ...(model.extraHeaders ? { extraHeaders: model.extraHeaders } : {}),
    });
    try {
      return await analyst.review(question, plan, rows);
    } catch {
      return null;
    }
  }
}

export function rotationFailure(message: string): AnalystProviderError {
  return new AnalystProviderError(message);
}
