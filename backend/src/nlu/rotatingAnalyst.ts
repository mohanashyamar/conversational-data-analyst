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
        recordAttempt(model.provider, model.model, {
          ok: false,
          latencyMs: Date.now() - started,
          error: message,
          cooldownMs: paymentRequired
            ? 24 * 60 * 60 * 1000
            : dailyCap
              ? 6 * 60 * 60 * 1000
              : /429|rate/i.test(message)
                ? 30_000
                : 15_000,
        });
        logger.warn('ai_provider_rotate', {
          provider: model.provider,
          model: model.model,
          error: message,
        });
      }
    }

    const fallback = await this.fallback.interpret(question, context, history);
    if (failures.length === 0) return fallback;
    if (
      (fallback.kind === 'query' && fallback.confidence >= 0.75) ||
      fallback.kind === 'unsafe' ||
      fallback.kind === 'chat'
    ) {
      return {
        ...fallback,
        rationale: `${fallback.rationale} Live providers were unavailable, so the mock interpreter answered instead.`,
      };
    }
    return {
      kind: 'unsupported',
      confidence: 0,
      templateId: null,
      spec: null,
      rationale:
        "I couldn't answer that reliably. Try rephrasing with a branch, segment, date range, or one of the suggested questions.",
      suggestions: fallback.suggestions,
      provider: 'mock',
      providerLabel: 'Mock analyst',
    };
  }
}

export function rotationFailure(message: string): AnalystProviderError {
  return new AnalystProviderError(message);
}
