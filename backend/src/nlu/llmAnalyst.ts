import { QuerySecurityError } from '../security/allowlist.js';
import { querySpecSchema } from '../query/validateSpec.js';
import type { Analyst, AnalystContext, Interpretation } from './types.js';

/**
 * Placeholder for a real LLM provider.
 *
 * A production adapter would:
 * 1. Send the question plus the allow-listed schema / template catalog.
 * 2. Require the model to return JSON matching Interpretation (template id + QuerySpec).
 * 3. Validate that JSON with zod.
 * 4. Never execute model-authored SQL.
 *
 * The mock provider is the default so the app runs with no API key.
 */
export class LlmAnalyst implements Analyst {
  readonly name = 'llm';

  async interpret(_question: string, _context: AnalystContext): Promise<Interpretation> {
    throw new QuerySecurityError(
      'The LLM provider is not configured. Set AI_PROVIDER=mock or supply a real adapter.',
    );
  }
}

export function parseModelInterpretation(payload: unknown): Interpretation {
  if (typeof payload !== 'object' || payload === null) {
    throw new QuerySecurityError('Model output was not an object.');
  }
  const record = payload as Record<string, unknown>;
  if (record.kind !== 'query' && record.kind !== 'unsupported' && record.kind !== 'unsafe') {
    throw new QuerySecurityError('Model output used an unknown interpretation kind.');
  }
  if (record.kind === 'query') {
    const spec = querySpecSchema.safeParse(record.spec);
    if (!spec.success) {
      throw new QuerySecurityError('Model output included a query spec outside the allow-list.');
    }
  }
  return payload as Interpretation;
}
