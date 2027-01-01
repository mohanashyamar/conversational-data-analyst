import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

dotenv.config({ path: path.resolve(backendRoot, '../.env') });
dotenv.config({ path: path.resolve(backendRoot, '.env') });

export const DEFAULT_GROK_MODEL = 'grok-4-latest';
export const DEFAULT_GROQ_MODEL = 'openai/gpt-oss-120b';
export const DEFAULT_GROQ_BASE_URL = 'https://api.groq.com/openai/v1';
export const DEFAULT_XAI_BASE_URL = 'https://api.x.ai/v1';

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
  xaiTimeoutMs: readInt('XAI_TIMEOUT_MS', 20_000),
  llmApiKey: resolveLlmApiKey(),
  llmBaseUrl: readFirstEnv(['LLM_BASE_URL'], DEFAULT_GROQ_BASE_URL),
  llmModel: readFirstEnv(['LLM_MODEL'], DEFAULT_GROQ_MODEL),
  llmTimeoutMs: readInt('LLM_TIMEOUT_MS', 20_000),
  maxQuestionLength: readInt('MAX_QUESTION_LENGTH', 500),
  queryCacheTtlMs: readInt('QUERY_CACHE_TTL_MS', 30_000),
  queryCacheMaxEntries: readInt('QUERY_CACHE_MAX_ENTRIES', 100),
  backendRoot,
} as const;
