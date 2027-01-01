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

export const config = {
  port: readInt('PORT', 4000),
  nodeEnv: process.env.NODE_ENV ?? 'development',
  corsOrigin: process.env.CORS_ORIGIN ?? 'http://localhost:5173',
  logLevel: process.env.LOG_LEVEL ?? 'info',
  databasePath: path.resolve(backendRoot, process.env.DATABASE_PATH ?? './data/banking.db'),
  schemaPath: path.resolve(backendRoot, 'src/db/schema.sql'),
  aiProvider: process.env.AI_PROVIDER ?? 'mock',
  maxQuestionLength: readInt('MAX_QUESTION_LENGTH', 500),
  queryCacheTtlMs: readInt('QUERY_CACHE_TTL_MS', 30_000),
  queryCacheMaxEntries: readInt('QUERY_CACHE_MAX_ENTRIES', 100),
  backendRoot,
} as const;
