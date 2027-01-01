import { getReadOnlyDb } from '../db/connection.js';
import {
  ALLOWED_COLUMNS,
  ALLOWED_TABLES,
  MAX_AGGREGATE_LIMIT,
  QuerySecurityError,
  assertSelectOnly,
} from '../security/allowlist.js';
import type { QueryRow } from './executor.js';

const TABLE_PATTERN = /\b(?:from|join)\s+([a-z_][a-z0-9_]*)/gi;
const CTE_PATTERN = /\b(?:with|,)\s+([a-z_][a-z0-9_]*)\s+as\s*\(/gi;

const SQL_WORDS = new Set(
  `
  select with as from join inner left right outer on where group by order having limit offset
  and or not in is null distinct count sum avg min max round cast case when then else end
  asc desc between like exists union all over partition row_number rank
  strftime julianday date datetime substr coalesce nullif abs ifnull
  integer real text true false
  `
    .trim()
    .split(/\s+/),
);

function allowedIdentifiers(): Set<string> {
  const names = new Set<string>(ALLOWED_TABLES);
  for (const columns of Object.values(ALLOWED_COLUMNS)) {
    for (const column of columns) names.add(column);
  }
  return names;
}

export function validateReadOnlySql(sql: string): string {
  const trimmed = sql.trim().replace(/;+\s*$/, '');
  assertSelectOnly(trimmed);
  const ctes = new Set(
    [...trimmed.matchAll(CTE_PATTERN)].map((match) => match[1]?.toLowerCase() ?? ''),
  );
  const tables = [...trimmed.matchAll(TABLE_PATTERN)].map((match) => match[1]?.toLowerCase() ?? '');
  if (tables.length === 0) {
    throw new QuerySecurityError('SQL must read from an allow-listed table.');
  }
  for (const table of tables) {
    if (!(ALLOWED_TABLES as readonly string[]).includes(table) && !ctes.has(table)) {
      throw new QuerySecurityError(`Table "${table}" is not allow-listed.`);
    }
  }

  const allowed = allowedIdentifiers();
  const aliases = new Set(
    [...trimmed.matchAll(/\bas\s+([a-z_][a-z0-9_]*)/gi)].map(
      (match) => match[1]?.toLowerCase() ?? '',
    ),
  );
  const withoutStrings = trimmed.replace(/'([^']|'')*'/g, "''");
  for (const token of withoutStrings.toLowerCase().match(/[a-z_][a-z0-9_]*/g) ?? []) {
    if (SQL_WORDS.has(token) || allowed.has(token) || aliases.has(token) || ctes.has(token))
      continue;
    if (/^[a-z]$/.test(token)) continue;
    throw new QuerySecurityError(`Column or name "${token}" is not allow-listed.`);
  }

  if (/\blimit\b/i.test(trimmed)) {
    const limit = trimmed.match(/\blimit\s+(\d+)\b/i);
    if (!limit?.[1] || Number(limit[1]) < 1 || Number(limit[1]) > MAX_AGGREGATE_LIMIT) {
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
