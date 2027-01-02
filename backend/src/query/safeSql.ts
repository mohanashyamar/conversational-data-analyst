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
const CTE_PATTERN = /(?:\bwith\b|,)\s*([a-z_][a-z0-9_]*)\s+as\s*\(/gi;
const TABLE_ALIAS_PATTERN = /\b(?:from|join)\s+[a-z_][a-z0-9_]*(?:\s+as)?\s+([a-z_][a-z0-9_]*)/gi;

const SQL_WORDS = new Set(
  `
  select with as from join inner left right outer cross on where group by order having limit offset
  and or not in is null distinct count sum avg min max round cast case when then else end
  asc desc between like glob exists union all over partition row_number rank dense_rank
  strftime julianday date datetime time substr substring coalesce nullif abs ifnull
  lower upper length trim ltrim rtrim replace instr printf typeof iif if
  filter collate nocase binary rtrim ltrim nulls first last
  integer real text true false current_date current_time current_timestamp
  rows range unbounded preceding following exclude groups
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

function readQuoted(sql: string, start: number): { value: string; end: number } {
  const quote = sql[start];
  let value = '';
  let index = start + 1;
  while (index < sql.length) {
    if (sql[index] === quote) {
      if (sql[index + 1] === quote) {
        value += quote;
        index += 2;
        continue;
      }
      return { value, end: index };
    }
    value += sql[index];
    index += 1;
  }
  return { value, end: sql.length - 1 };
}

function normalizeQuotedSql(sql: string, allowed: Set<string>): string {
  let output = '';
  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index];
    if (char !== "'" && char !== '"') {
      output += char;
      continue;
    }
    const quoted = readQuoted(sql, index);
    const token = quoted.value.toLowerCase();
    if (char === '"' && /^[a-z_][a-z0-9_]*$/.test(token) && allowed.has(token)) {
      output += quoted.value;
    } else {
      output += `'${quoted.value.replace(/'/g, "''")}'`;
    }
    index = quoted.end;
  }
  return output;
}

function stripQuoted(sql: string): string {
  let text = '';
  for (let index = 0; index < sql.length; index += 1) {
    const char = sql[index];
    if (char !== "'" && char !== '"') {
      text += char;
      continue;
    }
    const quoted = readQuoted(sql, index);
    text += " '' ";
    index = quoted.end;
  }
  return text;
}

export function validateReadOnlySql(sql: string): string {
  const incoming = sql.trim().replace(/;+\s*$/, '');
  assertSelectOnly(incoming);
  const allowed = allowedIdentifiers();
  const trimmed = normalizeQuotedSql(incoming, allowed);
  assertSelectOnly(trimmed);
  const text = stripQuoted(trimmed);
  const ctes = new Set(
    [...text.matchAll(CTE_PATTERN)].map((match) => match[1]?.toLowerCase() ?? ''),
  );
  const tables = [...text.matchAll(TABLE_PATTERN)].map((match) => match[1]?.toLowerCase() ?? '');
  if (tables.length === 0) {
    throw new QuerySecurityError('SQL must read from an allow-listed table.');
  }
  for (const table of tables) {
    if (!(ALLOWED_TABLES as readonly string[]).includes(table) && !ctes.has(table)) {
      throw new QuerySecurityError(`Table "${table}" is not allow-listed.`);
    }
  }

  const aliases = new Set(
    [...text.matchAll(/\bas\s+([a-z_][a-z0-9_]*)/gi)].map((match) => match[1]?.toLowerCase() ?? ''),
  );
  for (const match of text.matchAll(TABLE_ALIAS_PATTERN)) {
    const alias = match[1]?.toLowerCase() ?? '';
    if (alias && !SQL_WORDS.has(alias)) aliases.add(alias);
  }
  for (const token of text.toLowerCase().match(/[a-z_][a-z0-9_]*/g) ?? []) {
    if (SQL_WORDS.has(token) || allowed.has(token) || aliases.has(token) || ctes.has(token)) {
      continue;
    }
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
  let rows: QueryRow[];
  try {
    rows = db.prepare(safe).all() as QueryRow[];
  } catch (error) {
    throw new QuerySecurityError(
      error instanceof Error ? error.message : 'The read-only query could not be executed.',
    );
  }
  if (Date.now() - started > timeoutMs) {
    throw new QuerySecurityError('The read-only query exceeded the time limit.');
  }
  return rows.map((row) => {
    const normalized: QueryRow = {};
    for (const [key, value] of Object.entries(row)) normalized[key] = value ?? null;
    return normalized;
  });
}
