import path from 'node:path';
import { fileURLToPath } from 'node:url';
import dotenv from 'dotenv';

const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

dotenv.config({ path: path.resolve(backendRoot, '../.env') });
dotenv.config({ path: path.resolve(backendRoot, '.env') });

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

export const config = {
  port: readInt('PORT', 4000),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
  logLevel: process.env.LOG_LEVEL ?? 'info',
  databasePath: path.resolve(backendRoot, process.env.DATABASE_PATH ?? './data/banking.db'),
  schemaPath: path.resolve(backendRoot, 'src/db/schema.sql'),
  aiProvider: process.env.AI_PROVIDER ?? 'mock',
  xaiApiKey: resolveXaiApiKey(),
  xaiBaseUrl: readFirstEnv(['XAI_BASE_URL'], 'https://api.x.ai/v1'),
  xaiModel: readFirstEnv(['XAI_MODEL'], 'grok-4.7'),
  xaiTimeoutMs: readInt('XAI_TIMEOUT_MS', 20_000),
  maxQuestionLength: readInt('MAX_QUESTION_LENGTH', 500),
  queryCacheTtlMs: readInt('QUERY_CACHE_TTL_MS', 30_000),
  queryCacheMaxEntries: readInt('QUERY_CACHE_MAX_ENTRIES', 100),
  backendRoot,
} as const;
