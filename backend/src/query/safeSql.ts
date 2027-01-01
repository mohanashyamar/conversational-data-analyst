import { getReadOnlyDb } from '../db/connection.js';
import {
  ALLOWED_TABLES,
  MAX_AGGREGATE_LIMIT,
  QuerySecurityError,
  assertSelectOnly,
} from '../security/allowlist.js';
import type { QueryRow } from './executor.js';

const TABLE_PATTERN = /\b(?:from|join)\s+([a-z_][a-z0-9_]*)/gi;

export function validateReadOnlySql(sql: string): string {
  const trimmed = sql.trim().replace(/;+\s*$/, '');
  assertSelectOnly(trimmed);
  if (/\bunion\b|\bintersect\b|\bexcept\b/i.test(trimmed)) {
    throw new QuerySecurityError('Only a single SELECT is allowed.');
  }
  const tables = [...trimmed.matchAll(TABLE_PATTERN)].map((match) => match[1]?.toLowerCase() ?? '');
  if (tables.length === 0) {
    throw new QuerySecurityError('SQL must read from an allow-listed table.');
  }
  for (const table of tables) {
    if (!(ALLOWED_TABLES as readonly string[]).includes(table)) {
      throw new QuerySecurityError(`Table "${table}" is not allow-listed.`);
    }
  }
  if (/\blimit\b/i.test(trimmed)) {
    const limit = trimmed.match(/\blimit\s+(\d+)\b/i);
    if (!limit?.[1] || Number(limit[1]) > MAX_AGGREGATE_LIMIT) {
      throw new QuerySecurityError('SQL LIMIT must be between 1 and 500.');
    }
    return trimmed;
  }
  return `${trimmed} LIMIT ${MAX_AGGREGATE_LIMIT}`;
}

export function executeReadOnlySql(sql: string, timeoutMs = 2_000): QueryRow[] {
  const safe = validateReadOnlySql(sql);
  const db = getReadOnlyDb();
  const started = Date.now();
  const statement = db.prepare(safe);
  const rows = statement.all() as QueryRow[];
  if (Date.now() - started > timeoutMs) {
    throw new QuerySecurityError('The read-only query exceeded the time limit.');
  }
  return rows.map((row) => {
    const normalized: QueryRow = {};
    for (const [key, value] of Object.entries(row)) normalized[key] = value ?? null;
    return normalized;
  });
}
