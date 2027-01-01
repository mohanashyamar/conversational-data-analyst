import type { ConversationTurn } from '@cda/shared';
import { logger } from '../logger.js';
import { MockAnalyst } from './mockAnalyst.js';
import {
  AnalystProviderError,
  type Analyst,
  type AnalystContext,
  type Interpretation,
} from './types.js';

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
    for (const provider of this.providers) {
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
      }
    }

    const fallback = await this.fallback.interpret(question, context, history);
    if (failures.length === 0) return fallback;
    return {
      ...fallback,
      rationale: `${fallback.rationale} Live providers were unavailable, so the mock interpreter answered instead.`,
    };
  }
}
