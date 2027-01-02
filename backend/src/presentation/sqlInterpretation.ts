const TABLE_NOUN: Record<string, string> = {
  customers: 'customers',
  branches: 'branches',
  onboarding_applications: 'onboarding applications',
  transactions: 'transactions',
};

const COLUMN_LABEL: Record<string, string> = {
  city: 'city',
  name: 'branch',
  branch: 'branch',
  status: 'status',
  channel: 'channel',
  segment: 'segment',
  region: 'region',
  amount: 'amount',
  txn_type: 'transaction type',
  rejection_reason: 'rejection reason',
  full_name: 'customer',
  occurred_at: 'date',
  submitted_at: 'submission date',
  decided_at: 'decision date',
  onboarded_at: 'join date',
  weekday: 'weekday',
};

function cteNames(sql: string): Set<string> {
  return new Set(
    [...sql.matchAll(/(?:\bwith\b|,)\s*([a-z_][a-z0-9_]*)\s+as\s*\(/gi)].map(
      (match) => match[1]?.toLowerCase() ?? '',
    ),
  );
}

function columnLabel(raw: string): string {
  const column = raw.replace(/^[a-z_]+\./i, '').toLowerCase();
  if (/strftime/i.test(raw) || column === 'weekday') return 'weekday';
  return COLUMN_LABEL[column] ?? column.replaceAll('_', ' ');
}

function dateRanges(sql: string): string[] {
  const ranges: string[] = [];
  const pattern =
    /([a-z_]+\.)?(occurred_at|submitted_at|decided_at|onboarded_at)\s*(>=|<=|>|<)\s*'(\d{4}-\d{2}-\d{2})'/gi;
  const matches = [...sql.matchAll(pattern)];
  let open: string | null = null;
  for (const match of matches) {
    const op = match[3] ?? '';
    const value = match[4] ?? '';
    if (op === '>=' || op === '>') {
      if (open) ranges.push(`from ${open}`);
      open = value;
    } else if (open) {
      ranges.push(`from ${open} to ${value}`);
      open = null;
    } else {
      ranges.push(`through ${value}`);
    }
  }
  if (open) ranges.push(`from ${open}`);
  for (const match of sql.matchAll(
    /([a-z_]+\.)?(occurred_at|submitted_at|decided_at|onboarded_at)\s+between\s+'(\d{4}-\d{2}-\d{2})'\s+and\s+'(\d{4}-\d{2}-\d{2})'/gi,
  )) {
    ranges.push(`from ${match[3]} to ${match[4]}`);
  }
  return ranges;
}

function equalityFilters(sql: string): string[] {
  const filters: string[] = [];
  for (const match of sql.matchAll(/([a-z_]+\.)?([a-z_]+)\s*=\s*'([^']+)'/gi)) {
    const column = match[2]?.toLowerCase() ?? '';
    if (column.endsWith('_at') || column === 'id') continue;
    filters.push(`${columnLabel(column)} is ${match[3]}`);
  }
  for (const match of sql.matchAll(/([a-z_]+\.)?([a-z_]+)\s+in\s*\(([^)]+)\)/gi)) {
    const column = match[2]?.toLowerCase() ?? '';
    const values = [...(match[3] ?? '').matchAll(/'([^']+)'/g)].map((item) => item[1]);
    if (values.length === 0) continue;
    filters.push(`${columnLabel(column)} is one of ${values.join(' and ')}`);
  }
  for (const match of sql.matchAll(/([a-z_]+\.)?amount\s*(<=|>=|<|>)\s*(\d+(?:\.\d+)?)/gi)) {
    const op = match[2] ?? '';
    const relation = op === '<' || op === '<=' ? 'at most' : 'at least';
    filters.push(`amount ${relation} ${match[3]}`);
  }
  return [...new Set(filters)];
}

function groupingText(sql: string): string | null {
  const grouping = sql.match(
    /\bgroup by\s+([\s\S]+?)(?:\bhaving\b|\border by\b|\blimit\b|$)/i,
  )?.[1];
  if (!grouping) return null;
  const labels = grouping
    .split(',')
    .map((part) => columnLabel(part.trim()))
    .filter((label) => label && !/count|sum|avg|select/i.test(label));
  const unique = [...new Set(labels)];
  return unique.length > 0 ? `grouped by ${unique.join(' and ')}` : null;
}

function rankingText(sql: string): string | null {
  const order = sql.match(/\border by\s+([\s\S]+?)(?:\blimit\b|$)/i)?.[1];
  const limit = sql.match(/\blimit\s+(\d+)/i)?.[1];
  if (!order && !limit) return null;
  const direction = /\bdesc\b/i.test(order ?? '')
    ? 'from highest to lowest'
    : /\basc\b/i.test(order ?? '')
      ? 'from lowest to highest'
      : null;
  const bits = [
    direction ? `ranked ${direction}` : null,
    limit ? `showing up to ${limit}` : null,
  ].filter(Boolean);
  return bits.length > 0 ? bits.join(', ') : null;
}

function havingText(sql: string): string | null {
  const having = sql.match(/\bhaving\b([\s\S]+?)(?:\border by\b|\blimit\b|$)/i)?.[1];
  if (!having) return null;
  const count = having.match(/count\s*\([^)]*\)\s*(>=|>|<=|<|=)\s*(\d+)/i);
  if (!count?.[1] || !count[2]) return 'keeping only groups that meet the requested threshold';
  const relation =
    count[1] === '>=' || count[1] === '>'
      ? 'at least'
      : count[1] === '<=' || count[1] === '<'
        ? 'at most'
        : 'exactly';
  const amount = count[1] === '>' ? String(Number(count[2]) + 1) : count[2];
  return `keeping only groups with ${relation} ${amount}`;
}

export function sqlInterpretation(sql: string): string {
  const ctes = cteNames(sql);
  const tables = [...sql.matchAll(/\b(?:from|join)\s+([a-z_][a-z0-9_]*)/gi)]
    .map((match) => match[1]?.toLowerCase() ?? '')
    .filter((table) => table && !ctes.has(table));
  const subjects = [...new Set(tables.map((table) => TABLE_NOUN[table] ?? 'records'))];
  const measures = [...sql.matchAll(/\b(count|sum|avg|min|max)\s*\(/gi)].map((match) => {
    const fn = match[1]?.toLowerCase();
    if (fn === 'count') return 'a count';
    if (fn === 'sum') return 'a total';
    if (fn === 'avg') return 'an average';
    if (fn === 'min') return 'a minimum';
    return 'a maximum';
  });
  const bits = [
    measures.length > 0 ? [...new Set(measures)].join(' and ') : 'the requested figures',
    subjects.length > 0 ? `for ${subjects.join(' and ')}` : null,
    ...equalityFilters(sql),
    ...dateRanges(sql),
    groupingText(sql),
    havingText(sql),
    rankingText(sql),
  ].filter(Boolean);
  return `Interpreted as: ${bits.join(', ')}`;
}
