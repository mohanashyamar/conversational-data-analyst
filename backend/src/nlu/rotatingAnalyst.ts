import type { ConversationTurn } from '@cda/shared';
import { logger } from '../logger.js';
import { recordAttempt } from './ledger.js';
import { LlmAnalyst } from './llmAnalyst.js';
import { MockAnalyst } from './mockAnalyst.js';
import type { RegisteredModel } from './registry.js';
import { selectModels } from './rotation.js';
import {
  AnalystProviderError,
  ModelOutputError,
  type Analyst,
  type AnalystContext,
  type Interpretation,
} from './types.js';

const ATTEMPT_TIMEOUT_MS = 8_000;
const MAX_LIVE_ATTEMPTS = 4;
const DEADLINE_MS = 25_000;

function analystFor(model: RegisteredModel, deadline: number): LlmAnalyst {
  return new LlmAnalyst({
    name: model.provider,
    providerId: 'openai-compatible',
    providerLabel: model.label,
    apiKey: model.apiKey,
    baseUrl: model.baseUrl,
    model: model.model,
    timeoutMs: Math.min(ATTEMPT_TIMEOUT_MS, Math.max(1_000, deadline - Date.now())),
    maxTokens: model.provider === 'groq' ? 800 : 2048,
    fallback: null,
    ...(model.extraHeaders ? { extraHeaders: model.extraHeaders } : {}),
  });
}

function isTransportFailure(message: string): boolean {
  return /429|503|502|500|504|timeout|timed out|network|unavailable|high demand|rate/i.test(
    message,
  );
}

async function jitter(): Promise<void> {
  const wait = 200 + Math.floor(Math.random() * 400);
  await new Promise((resolve) => setTimeout(resolve, wait));
}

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
    let sawModelResponse = false;

    for (const model of chosen) {
      if (Date.now() > deadline) break;
      const started = Date.now();
      const analyst = analystFor(model, deadline);
      try {
        const result = await analyst.interpret(question, context, history);
        return { ...result, providerLabel: model.label };
      } catch (error) {
        const message = error instanceof Error ? error.message : 'provider failed';
        failures.push(`${model.label}: ${message}`);
        const outputFailure = error instanceof ModelOutputError || !isTransportFailure(message);
        if (outputFailure) {
          sawModelResponse = true;
        } else {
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
                  : 2_000,
          });
          if (
            /503|timeout|timed out|unavailable|high demand/i.test(message) &&
            Date.now() < deadline
          ) {
            await jitter();
          }
        }
        logger.warn('ai_provider_rotate', {
          provider: model.provider,
          model: model.model,
          error: message,
        });
      }
    }

    logger.warn('ai_providers_busy', { failures, sawModelResponse });
    return {
      kind: 'unsupported',
      confidence: 0,
      templateId: null,
      spec: null,
      rationale: sawModelResponse
        ? "I couldn't run a query for that question. Please rephrase it."
        : 'AI providers are busy, please retry in a few seconds.',
      suggestions: [],
      provider: 'mock',
      providerLabel: sawModelResponse ? 'Planner' : 'Unavailable',
    };
  }

  async review(
    question: string,
    plan: string,
    rows: Array<Record<string, string | number | null>>,
  ): Promise<Interpretation | null> {
    const model = selectModels(this.models, 1)[0];
    if (!model) return null;
    const started = Date.now();
    const analyst = analystFor(model, Date.now() + ATTEMPT_TIMEOUT_MS);
    try {
      return await analyst.review(question, plan, rows);
    } catch (error) {
      const message = error instanceof Error ? error.message : 'review failed';
      recordAttempt(model.provider, model.model, {
        ok: !isTransportFailure(message),
        latencyMs: Date.now() - started,
        ...(isTransportFailure(message) ? { error: message, cooldownMs: 2_000 } : {}),
      });
      return null;
    }
  }
}

export function rotationFailure(message: string): AnalystProviderError {
  return new AnalystProviderError(message);
}
