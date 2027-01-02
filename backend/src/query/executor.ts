import { getReadOnlyDb } from '../db/connection.js';
import { QuerySecurityError, assertSelectOnly } from '../security/allowlist.js';
import type { CompiledQuery } from './builder.js';

export type QueryRow = Record<string, string | number | null>;

function normalizeRows(rows: QueryRow[]): QueryRow[] {
  return rows.map((row) => {
    const normalized: QueryRow = {};
    for (const [key, value] of Object.entries(row)) {
      normalized[key] = value ?? null;
    }
    return normalized;
  });
}

export function executeCompiledQuery(compiled: CompiledQuery): QueryRow[] {
  assertSelectOnly(compiled.sql);

  if (!Array.isArray(compiled.params)) {
    throw new QuerySecurityError('Query parameters must be a bound array.');
  }

  const db = getReadOnlyDb();
  const statement = db.prepare(compiled.sql);
  const rows = statement.all(...compiled.params) as QueryRow[];
  return normalizeRows(rows);
}

export function executeCompiledCount(compiled: CompiledQuery): number | undefined {
  if (!compiled.countSql) return undefined;
  assertSelectOnly(compiled.countSql);
  const params = compiled.countParams ?? [];
  if (!Array.isArray(params)) {
    throw new QuerySecurityError('Query parameters must be a bound array.');
  }
  const db = getReadOnlyDb();
  const row = db.prepare(compiled.countSql).get(...params) as { n?: number } | undefined;
  return typeof row?.n === 'number' ? row.n : 0;
}
