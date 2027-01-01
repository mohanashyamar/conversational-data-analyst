import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

dotenv.config({ path: path.resolve(backendRoot, '../.env') });
dotenv.config({ path: path.resolve(backendRoot, '.env') });

export const DEFAULT_GROK_MODEL = 'grok-4.7';
export const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b';
export const DEFAULT_GROQ_BASE_URL = 'https://api.groq.com/openai/v1';
export const DEFAULT_XAI_BASE_URL = 'https://api.x.ai/v1';
export const DEFAULT_GEMINI_MODEL = 'gemini-3.8-flash';
export const DEFAULT_GEMINI_BASE_URL = 'https://generativelanguage.googleapis.com/v1beta/openai/';
export const DEFAULT_OPENROUTER_MODEL = 'google/gemma-4-31b-it:free';
export const DEFAULT_OPENROUTER_BASE_URL = 'https://openrouter.ai/api/v1';
export const DEFAULT_OPENROUTER_FALLBACK_MODELS = [
  'openrouter/free',
  'z-ai/glm-5.3:free',
  'nvidia/nemotron-3-ultra-550b-a55b:free',
] as const;
export const DEFAULT_OPENROUTER_HTTP_REFERER = 'http://localhost:5173';
export const DEFAULT_OPENROUTER_APP_TITLE = 'Conversational Data Analyst';
export const DEFAULT_LLM_MAX_TOKENS = 4096;

export const KNOWN_AI_PROVIDERS = [
  'mock',
  'groq',
  'gemini',
  'openrouter',
  'grok',
  'openai-compatible',
] as const;

export type ConfiguredProvider = (typeof KNOWN_AI_PROVIDERS)[number];

function readInt(name: string, fallback: number): number {
  const raw = process.env[name];
  if (raw === undefined || raw === '') {
    return fallback;
  }
  const parsed = Number.parseInt(raw, 10);
  return Number.isFinite(parsed) ? parsed : fallback;
}

function readFirstEnv(names: string[], fallback = ''): string {
  for (const name of names) {
    const value = process.env[name];
    if (value !== undefined && value !== '') {
      return value;
    }
  }
  return fallback;
}

export function resolveXaiApiKey(env: NodeJS.ProcessEnv = process.env): string {
  return env.XAI_API_KEY || env.GROK_API_KEY || '';
}

export function resolveLlmApiKey(env: NodeJS.ProcessEnv = process.env): string {
  return env.LLM_API_KEY || env.GROQ_API_KEY || '';
}

export function resolveGeminiApiKey(env: NodeJS.ProcessEnv = process.env): string {
  return env.GEMINI_API_KEY || env.GOOGLE_API_KEY || '';
}

export function resolveOpenRouterApiKey(env: NodeJS.ProcessEnv = process.env): string {
  return env.OPENROUTER_API_KEY || '';
}

export function parseModelList(raw: string | undefined, fallback: readonly string[]): string[] {
  if (!raw || raw.trim() === '') return [...fallback];
  const models = raw
    .split(',')
    .map((item) => item.trim())
    .filter((item) => item.length > 0);
  return models.length > 0 ? models : [...fallback];
}

export function parseProviderList(raw: string | undefined): ConfiguredProvider[] {
  if (!raw || raw.trim() === '') return [];
  const seen = new Set<ConfiguredProvider>();
  const providers: ConfiguredProvider[] = [];
  for (const part of raw.split(',')) {
    const value = part.trim().toLowerCase();
    if ((KNOWN_AI_PROVIDERS as readonly string[]).includes(value)) {
      const provider = value as ConfiguredProvider;
      if (!seen.has(provider)) {
        seen.add(provider);
        providers.push(provider);
      }
    }
  }
  return providers;
}

export function resolveConfiguredProviders(
  env: NodeJS.ProcessEnv = process.env,
): ConfiguredProvider[] {
  const listed = parseProviderList(env.AI_PROVIDERS);
  if (listed.length > 0) return listed;
  const single = (env.AI_PROVIDER ?? 'mock').trim().toLowerCase();
  if ((KNOWN_AI_PROVIDERS as readonly string[]).includes(single)) {
    return [single as ConfiguredProvider];
  }
  return ['mock'];
}

export const config = {
  port: readInt('PORT', 4000),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
  logLevel: process.env.LOG_LEVEL ?? 'info',
  databasePath: path.resolve(backendRoot, process.env.DATABASE_PATH ?? './data/banking.db'),
  schemaPath: path.resolve(backendRoot, 'src/db/schema.sql'),
  aiProvider: process.env.AI_PROVIDER ?? 'mock',
  xaiApiKey: resolveXaiApiKey(),
  xaiBaseUrl: readFirstEnv(['XAI_BASE_URL'], DEFAULT_XAI_BASE_URL),
  xaiModel: readFirstEnv(['XAI_MODEL'], DEFAULT_GROK_MODEL),
  xaiTimeoutMs: readInt('XAI_TIMEOUT_MS', 15_000),
  llmApiKey: resolveLlmApiKey(),
  llmBaseUrl: readFirstEnv(['LLM_BASE_URL'], DEFAULT_GROQ_BASE_URL),
  llmModel: readFirstEnv(['LLM_MODEL'], DEFAULT_GROQ_MODEL),
  llmTimeoutMs: readInt('LLM_TIMEOUT_MS', 15_000),
  geminiApiKey: resolveGeminiApiKey(),
  geminiBaseUrl: readFirstEnv(['GEMINI_BASE_URL'], DEFAULT_GEMINI_BASE_URL),
  geminiModel: readFirstEnv(['GEMINI_MODEL'], DEFAULT_GEMINI_MODEL),
  geminiTimeoutMs: readInt('GEMINI_TIMEOUT_MS', 15_000),
  openrouterApiKey: resolveOpenRouterApiKey(),
  openrouterBaseUrl: readFirstEnv(['OPENROUTER_BASE_URL'], DEFAULT_OPENROUTER_BASE_URL),
  openrouterModel: readFirstEnv(['OPENROUTER_MODEL'], DEFAULT_OPENROUTER_MODEL),
  openrouterFallbackModels: parseModelList(
    process.env.OPENROUTER_FALLBACK_MODELS,
    DEFAULT_OPENROUTER_FALLBACK_MODELS,
  ),
  openrouterHttpReferer: readFirstEnv(['OPENROUTER_HTTP_REFERER'], DEFAULT_OPENROUTER_HTTP_REFERER),
  openrouterAppTitle: readFirstEnv(['OPENROUTER_APP_TITLE'], DEFAULT_OPENROUTER_APP_TITLE),
  openrouterTimeoutMs: readInt('OPENROUTER_TIMEOUT_MS', 15_000),
  llmMaxTokens: readInt('LLM_MAX_TOKENS', DEFAULT_LLM_MAX_TOKENS),
  aiProviders: resolveConfiguredProviders(),
  maxQuestionLength: readInt('MAX_QUESTION_LENGTH', 500),
  queryCacheTtlMs: readInt('QUERY_CACHE_TTL_MS', 300_000),
  queryCacheMaxEntries: readInt('QUERY_CACHE_MAX_ENTRIES', 100),
  perIpAskLimit: readInt('PER_IP_ASK_LIMIT', process.env.VITEST ? 1000 : 20),
  globalAskLimit: readInt('GLOBAL_ASK_LIMIT', process.env.VITEST ? 5000 : 60),
  maxConcurrentAsks: readInt('MAX_CONCURRENT_ASKS', 4),
  dailyTokenBudget: readInt('DAILY_TOKEN_BUDGET', 200_000),
  answerDeadlineMs: readInt('ANSWER_DEADLINE_MS', 22_000),
  accessCode: process.env.ACCESS_CODE ?? '',
  commitSha: process.env.COMMIT_SHA ?? process.env.GIT_SHA ?? 'dev',
  backendRoot,
} as const;
