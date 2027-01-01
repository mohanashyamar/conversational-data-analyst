import type { ConversationTurn } from '@cda/shared';
import { logger } from '../logger.js';
import { MockAnalyst } from './mockAnalyst.js';
import {
  AnalystProviderError,
  type Analyst,
  type AnalystContext,
  type Interpretation,
} from './types.js';

const cooldowns = new Map<string, number>();

export class ChainAnalyst implements Analyst {
  readonly name = 'chain';

  constructor(
    private readonly providers: Analyst[],
    private readonly fallback: Analyst = new MockAnalyst(),
  ) {}

  get providerNames(): string[] {
    return this.providers.map((provider) => provider.name);
  }

  async interpret(
    question: string,
    context: AnalystContext,
    history: ConversationTurn[] = [],
  ): Promise<Interpretation> {
    const failures: string[] = [];
    const deadline = Date.now() + 22_000;
    for (const provider of this.providers) {
      if (Date.now() > deadline) {
        failures.push('deadline');
        break;
      }
      const cooled = cooldowns.get(provider.name) ?? 0;
      if (cooled > Date.now()) {
        failures.push(`${provider.name}: cooling down`);
        continue;
      }
      try {
        const result = await provider.interpret(question, context, history);
        if (result.kind === 'unsafe' && result.rationale.toLowerCase().includes('unusable')) {
          failures.push(`${provider.name}: ${result.rationale}`);
          continue;
        }
        return result;
      } catch (error) {
        const message = error instanceof Error ? error.message : 'provider failed';
        failures.push(`${provider.name}: ${message}`);
        logger.warn('ai_provider_fallback', {
          provider: provider.name,
          error: message,
          retryable: error instanceof AnalystProviderError ? error.retryable : true,
        });
        if (/429|rate/i.test(message)) {
          cooldowns.set(provider.name, Date.now() + 15_000);
        }
      }
    }

    const fallback = await this.fallback.interpret(question, context, history);
    if (failures.length === 0) return fallback;
    const highConfidence =
      (fallback.kind === 'query' && fallback.confidence >= 0.75) ||
      fallback.kind === 'unsafe' ||
      fallback.kind === 'chat';
    if (highConfidence) {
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
