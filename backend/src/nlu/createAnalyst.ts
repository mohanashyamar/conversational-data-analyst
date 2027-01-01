import { config } from '../config.js';
import { GrokAnalyst } from './grokAnalyst.js';
import { MockAnalyst } from './mockAnalyst.js';
import type { Analyst } from './types.js';

export function createAnalyst(): Analyst {
  if (config.aiProvider === 'grok') {
    return new GrokAnalyst();
  }
  return new MockAnalyst();
}
