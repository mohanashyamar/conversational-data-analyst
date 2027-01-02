import type { AiProviderId } from '@cda/shared';
import { config, type ConfiguredProvider } from '../config.js';
import { logger } from '../logger.js';
import { ChainAnalyst } from './chainAnalyst.js';
import { listConfiguredModels } from './registry.js';
import { RotatingAnalyst } from './rotatingAnalyst.js';
import { isQualified } from './qualification.js';
import { LlmAnalyst } from './llmAnalyst.js';
import { MockAnalyst } from './mockAnalyst.js';
import type { Analyst } from './types.js';

interface ProviderRuntime {
  id: AiProviderId;
  label: string;
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  maxTokens: number;
  fallbackModels?: string[];
  extraHeaders?: Record<string, string>;
}

function runtimeFor(provider: ConfiguredProvider): ProviderRuntime | null {
  if (provider === 'mock') return null;
  if (provider === 'groq' || provider === 'openai-compatible') {
    return {
      id: provider === 'groq' ? 'groq' : 'openai-compatible',
      label: provider === 'groq' ? 'Groq' : 'OpenAI-compatible',
      apiKey: config.llmApiKey,
      baseUrl:
        provider === 'groq'
          ? config.llmBaseUrl || 'https://api.groq.com/openai/v1'
          : config.llmBaseUrl,
      model: config.llmModel,
      timeoutMs: config.llmTimeoutMs,
      maxTokens: provider === 'groq' ? Math.min(config.llmMaxTokens, 1000) : config.llmMaxTokens,
    };
  }
  if (provider === 'gemini') {
    return {
      id: 'gemini',
      label: 'Gemini',
      apiKey: config.geminiApiKey,
      baseUrl: config.geminiBaseUrl,
      model: config.geminiModel,
      timeoutMs: config.geminiTimeoutMs,
      maxTokens: config.llmMaxTokens,
    };
  }
  if (provider === 'openrouter') {
    return {
      id: 'openrouter',
      label: 'OpenRouter',
      apiKey: config.openrouterApiKey,
      baseUrl: config.openrouterBaseUrl,
      model: config.openrouterModel,
      timeoutMs: config.openrouterTimeoutMs,
      maxTokens: config.llmMaxTokens,
      fallbackModels: config.openrouterFallbackModels,
      extraHeaders: {
        'HTTP-Referer': config.openrouterHttpReferer,
        'X-Title': config.openrouterAppTitle,
        'X-OpenRouter-Title': config.openrouterAppTitle,
      },
    };
  }
  return {
    id: 'grok',
    label: 'Grok',
    apiKey: config.xaiApiKey,
    baseUrl: config.xaiBaseUrl,
    model: config.xaiModel,
    timeoutMs: config.xaiTimeoutMs,
    maxTokens: config.llmMaxTokens,
  };
}

export function createAnalystFromProviders(
  providers: ConfiguredProvider[],
  factory: (runtime: ProviderRuntime) => Analyst = (runtime) =>
    new LlmAnalyst({
      name: runtime.id,
      providerId: runtime.id,
      providerLabel: runtime.label,
      apiKey: runtime.apiKey,
      baseUrl: runtime.baseUrl,
      model: runtime.model,
      timeoutMs: runtime.timeoutMs,
      maxTokens: runtime.maxTokens,
      fallback: null,
      ...(runtime.fallbackModels ? { fallbackModels: runtime.fallbackModels } : {}),
      ...(runtime.extraHeaders ? { extraHeaders: runtime.extraHeaders } : {}),
    }),
): Analyst {
  const live: Analyst[] = [];
  for (const provider of providers) {
    if (provider === 'mock') continue;
    const runtime = runtimeFor(provider);
    if (!runtime) continue;
    if (!runtime.apiKey || !runtime.baseUrl || !runtime.model) {
      logger.warn('ai_provider_skipped_missing_config', { provider });
      continue;
    }
    live.push(factory(runtime));
  }

  if (live.length === 0) {
    if (providers.some((provider) => provider !== 'mock')) {
      logger.warn('ai_providers_missing_keys_fallback_mock', {
        hint: 'Set the matching API key for each provider in AI_PROVIDERS, or use AI_PROVIDER=mock.',
      });
    }
    return new MockAnalyst();
  }

  return new ChainAnalyst(live, new MockAnalyst());
}

export function createAnalyst(): Analyst {
  if (process.env.STRICT_EVAL === 'fail') {
    return {
      name: 'failing-llm',
      async interpret() {
        return {
          kind: 'unsupported',
          confidence: 0,
          templateId: null,
          spec: null,
          rationale: 'The live model was not called.',
          suggestions: [],
          provider: 'mock',
          providerLabel: 'Deferred',
        };
      },
    };
  }
  if (process.env.STRICT_EVAL === 'stub') {
    return {
      name: 'stub-llm',
      async interpret(question) {
        const { stubInterpretation } = await import('../eval/stubAnalyst.js');
        return stubInterpretation(question);
      },
    };
  }
  const models = listConfiguredModels().filter((model) => isQualified(model.provider, model.model));
  if (models.length > 0) return new RotatingAnalyst(models);
  return createAnalystFromProviders(config.aiProviders);
}

export function configuredProviderNames(): string[] {
  return config.aiProviders;
}

export function availableProviderNames(): string[] {
  const available: string[] = [];
  for (const provider of config.aiProviders) {
    if (provider === 'mock') {
      available.push('mock');
      continue;
    }
    if ((provider === 'groq' || provider === 'openai-compatible') && config.llmApiKey) {
      available.push(provider);
    } else if (provider === 'gemini' && config.geminiApiKey) {
      available.push(provider);
    } else if (provider === 'openrouter' && config.openrouterApiKey) {
      available.push(provider);
    } else if (provider === 'grok' && config.xaiApiKey) {
      available.push(provider);
    }
  }
  return available.length > 0 ? available : ['mock'];
}
