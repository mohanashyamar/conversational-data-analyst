export interface ModelLimits {
  rpm: number;
  rpd: number;
  tpm: number;
}

export interface RegisteredModel {
  provider: string;
  model: string;
  label: string;
  baseUrl: string;
  apiKey: string;
  limits: ModelLimits;
  extraHeaders?: Record<string, string>;
  jsonSchema: boolean;
}

interface ProviderDefinition {
  id: string;
  label: string;
  keyEnv: string[];
  baseUrl: string | (() => string);
  models: string[];
  limits: ModelLimits;
  jsonSchema: boolean;
  extraHeaders?: () => Record<string, string>;
  enabled?: () => boolean;
}

const conservative: ModelLimits = { rpm: 10, rpd: 100, tpm: 20_000 };

const DEFINITIONS: ProviderDefinition[] = [
  {
    id: 'groq',
    label: 'Groq',
    keyEnv: ['GROQ_API_KEY', 'LLM_API_KEY'],
    baseUrl: 'https://api.groq.com/openai/v1',
    models: [
      'openai/gpt-oss-120b',
      'openai/gpt-oss-20b',
      'llama-3.3-70b-versatile',
      'qwen/qwen3-32b',
      'meta-llama/llama-4-scout-17b-16e-instruct',
      'moonshotai/kimi-k2-instruct',
    ],
    limits: { rpm: 30, rpd: 100, tpm: 8_000 },
    jsonSchema: true,
  },
  {
    id: 'openrouter',
    label: 'OpenRouter',
    keyEnv: ['OPENROUTER_API_KEY'],
    baseUrl: 'https://openrouter.ai/api/v1',
    models: [
      'google/gemma-4-31b-it:free',
      'openrouter/free',
      'z-ai/glm-5.3:free',
      'nvidia/nemotron-3-ultra-550b-a55b:free',
    ],
    limits: { rpm: 20, rpd: 50, tpm: 20_000 },
    jsonSchema: false,
    extraHeaders: () => ({
      'HTTP-Referer': process.env.OPENROUTER_HTTP_REFERER ?? 'http://localhost:5173',
      'X-Title': process.env.OPENROUTER_APP_TITLE ?? 'Conversational Data Analyst',
    }),
  },
  {
    id: 'cerebras',
    label: 'Cerebras',
    keyEnv: ['CEREBRAS_API_KEY'],
    baseUrl: 'https://api.cerebras.ai/v1',
    models: ['gpt-oss-120b', 'llama-3.3-70b'],
    limits: { rpm: 5, rpd: 100, tpm: 30_000 },
    jsonSchema: false,
  },
  {
    id: 'gemini',
    label: 'Gemini',
    keyEnv: ['GEMINI_API_KEY', 'GOOGLE_API_KEY'],
    baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai/',
    models: ['gemini-3.8-flash', 'gemini-2.5-flash'],
    limits: { rpm: 10, rpd: 250, tpm: 250_000 },
    jsonSchema: false,
  },
  {
    id: 'mistral',
    label: 'Mistral',
    keyEnv: ['MISTRAL_API_KEY'],
    baseUrl: 'https://api.mistral.ai/v1',
    models: ['mistral-small-latest'],
    limits: conservative,
    jsonSchema: false,
  },
  {
    id: 'github',
    label: 'GitHub Models',
    keyEnv: ['GITHUB_MODELS_TOKEN'],
    baseUrl: 'https://models.github.ai/inference',
    models: ['openai/gpt-4.1-mini'],
    limits: { rpm: 10, rpd: 50, tpm: 20_000 },
    jsonSchema: false,
  },
  {
    id: 'cloudflare',
    label: 'Cloudflare Workers AI',
    keyEnv: ['CF_API_TOKEN'],
    baseUrl: () =>
      `https://api.cloudflare.com/client/v4/accounts/${process.env.CF_ACCOUNT_ID ?? ''}/ai/v1`,
    models: ['@cf/google/gemma-4-26b-a4b-it', '@cf/meta/llama-3.3-70b-instruct-fp8-fast'],
    limits: { rpm: 20, rpd: 200, tpm: 20_000 },
    jsonSchema: false,
    enabled: () => Boolean(process.env.CF_ACCOUNT_ID && process.env.CF_API_TOKEN),
  },
  {
    id: 'nvidia',
    label: 'NVIDIA NIM',
    keyEnv: ['NVIDIA_API_KEY'],
    baseUrl: 'https://integrate.api.nvidia.com/v1',
    models: ['google/gemma-3-12b-it', 'meta/llama-3.3-70b-instruct'],
    limits: { rpm: 20, rpd: 200, tpm: 40_000 },
    jsonSchema: false,
  },
  {
    id: 'sambanova',
    label: 'SambaNova',
    keyEnv: ['SAMBANOVA_API_KEY'],
    baseUrl: 'https://api.sambanova.ai/v1',
    models: ['gpt-oss-120b', 'gemma-4-31B-it'],
    limits: { rpm: 20, rpd: 20, tpm: 20_000 },
    jsonSchema: false,
  },
  {
    id: 'grok',
    label: 'xAI',
    keyEnv: ['XAI_API_KEY', 'GROK_API_KEY'],
    baseUrl: 'https://api.x.ai/v1',
    models: ['grok-4.7'],
    limits: conservative,
    jsonSchema: false,
  },
];

function firstEnv(names: string[]): string {
  for (const name of names) {
    const value = process.env[name];
    if (value) return value;
  }
  return '';
}

function overrideModels(provider: string, fallback: string[]): string[] {
  const raw = process.env[`${provider.toUpperCase()}_MODELS`];
  if (!raw) return fallback;
  const models = raw
    .split(',')
    .map((item) => item.trim())
    .filter(Boolean);
  return models.length > 0 ? models : fallback;
}

export function listConfiguredModels(): RegisteredModel[] {
  const models: RegisteredModel[] = [];
  for (const definition of DEFINITIONS) {
    if (definition.enabled && !definition.enabled()) continue;
    const apiKey = firstEnv(definition.keyEnv);
    if (!apiKey) continue;
    const baseUrl =
      typeof definition.baseUrl === 'function' ? definition.baseUrl() : definition.baseUrl;
    if (!baseUrl || baseUrl.includes('accounts//')) continue;
    for (const model of overrideModels(definition.id, definition.models)) {
      models.push({
        provider: definition.id,
        model,
        label: `${definition.label} · ${model}`,
        baseUrl,
        apiKey,
        limits: definition.limits,
        jsonSchema: definition.jsonSchema,
        ...(definition.extraHeaders ? { extraHeaders: definition.extraHeaders() } : {}),
      });
    }
  }
  return models;
}

export function providerCatalog(): Array<{
  id: string;
  label: string;
  keyEnv: string[];
  models: string[];
  limits: ModelLimits;
}> {
  return DEFINITIONS.map((definition) => ({
    id: definition.id,
    label: definition.label,
    keyEnv: definition.keyEnv,
    models: definition.models,
    limits: definition.limits,
  }));
}
