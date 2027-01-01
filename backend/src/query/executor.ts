import { getReadOnlyDb } from '../db/connection.js';
import { QuerySecurityError, assertSelectOnly } from '../security/allowlist.js';
import type { CompiledQuery } from './builder.js';

export type QueryRow = Record<string, string | number | null>;

export function executeCompiledQuery(compiled: CompiledQuery): QueryRow[] {
  assertSelectOnly(compiled.sql);

  if (!Array.isArray(compiled.params)) {
    throw new QuerySecurityError('Query parameters must be a bound array.');
  }

  const db = getReadOnlyDb();
  const statement = db.prepare(compiled.sql);
  const rows = statement.all(...compiled.params) as QueryRow[];
  return rows.map((row) => {
    const normalized: QueryRow = {};
    for (const [key, value] of Object.entries(row)) {
      normalized[key] = value ?? null;
    }
    return normalized;
  });
}
