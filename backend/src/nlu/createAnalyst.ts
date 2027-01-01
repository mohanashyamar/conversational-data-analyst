import { config } from '../config.js';
import { logger } from '../logger.js';
import { createGrokAnalyst, createOpenAiCompatibleAnalyst } from './llmAnalyst.js';
import { MockAnalyst } from './mockAnalyst.js';
import type { Analyst } from './types.js';

export function createAnalyst(): Analyst {
  if (config.aiProvider === 'grok') {
    if (!config.xaiApiKey) {
      logger.warn('grok_missing_key_fallback_mock', {
        hint: 'Set XAI_API_KEY or GROK_API_KEY, or switch AI_PROVIDER=mock.',
      });
      return new MockAnalyst();
    }
    return createGrokAnalyst();
  }

  if (config.aiProvider === 'openai-compatible') {
    if (!config.llmApiKey || !config.llmBaseUrl || !config.llmModel) {
      logger.warn('openai_compatible_missing_config_fallback_mock', {
        hint: 'Set LLM_API_KEY, LLM_BASE_URL, and LLM_MODEL, or switch AI_PROVIDER=mock.',
      });
      return new MockAnalyst();
    }
    return createOpenAiCompatibleAnalyst();
  }

  if (config.aiProvider !== 'mock') {
    logger.warn('unknown_ai_provider_fallback_mock', { aiProvider: config.aiProvider });
  }
  return new MockAnalyst();
}
