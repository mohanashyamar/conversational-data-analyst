import { logger } from '../logger.js';
import { listConfiguredModels } from './registry.js';

const missing = new Set<string>();

export function isModelMissing(provider: string, model: string): boolean {
  return missing.has(`${provider}::${model}`);
}

export async function verifyConfiguredModels(): Promise<void> {
  const groq = listConfiguredModels().filter((model) => model.provider === 'groq');
  if (groq.length === 0) return;
  const sample = groq[0];
  if (!sample) return;
  try {
    const response = await fetch(`${sample.baseUrl.replace(/\/+$/, '')}/models`, {
      headers: { Authorization: `Bearer ${sample.apiKey}` },
      signal: AbortSignal.timeout(8_000),
    });
    if (!response.ok) return;
    const payload = (await response.json()) as { data?: Array<{ id?: string }> };
    const live = new Set((payload.data ?? []).map((item) => item.id).filter(Boolean));
    for (const model of groq) {
      if (!live.has(model.model)) {
        missing.add(`${model.provider}::${model.model}`);
        logger.warn('ai_model_missing', { provider: model.provider, model: model.model });
      }
    }
  } catch (error) {
    logger.warn('ai_model_verify_failed', {
      error: error instanceof Error ? error.message : 'unknown',
    });
  }
}
