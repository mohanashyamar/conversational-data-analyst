import { config } from '../config.js';
import { LlmAnalyst } from './llmAnalyst.js';
import { MockAnalyst } from './mockAnalyst.js';
import type { Analyst } from './types.js';

export function createAnalyst(): Analyst {
  if (config.aiProvider === 'llm') {
    return new LlmAnalyst();
  }
  return new MockAnalyst();
}
