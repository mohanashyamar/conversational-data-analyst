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
          const retryMatch = message.match(/retry-after=(\d+(?:\.\d+)?)/i);
          const retryMs = retryMatch?.[1] ? Number(retryMatch[1]) * 1000 : 1_000;
          const remaining = deadline - Date.now() - 1_000;
          if (remaining > 0) {
            await new Promise((resolve) =>
              setTimeout(resolve, Math.min(retryMs, remaining, 8_000)),
            );
            try {
              return await provider.interpret(question, context, history);
            } catch (retryError) {
              const retryMessage =
                retryError instanceof Error ? retryError.message : 'provider failed';
              failures.push(`${provider.name} retry: ${retryMessage}`);
            }
          }
          cooldowns.set(provider.name, Date.now() + 15_000);
        }
      }
    }

    if (failures.length === 0) {
      return this.fallback.interpret(question, context, history);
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
}
