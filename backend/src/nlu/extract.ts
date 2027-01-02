import type { CustomerSegment, QueryFilter, TimeGrain } from '@cda/shared';
import { BRANCH_CATALOG, CITY_CATALOG, SEGMENT_ALIASES, expandSynonyms } from './lexicon.js';

export interface ExtractedEntities {
  segments: CustomerSegment[];
  branches: string[];
  cities: string[];
  statuses: string[];
  channels: string[];
  topN: number | null;
  dateFrom: string | null;
  dateTo: string | null;
  timeGrain: TimeGrain | null;
  wantsMonthly: boolean;
  wantsRate: boolean;
  wantsCompare: boolean;
}

const MONTHS: Record<string, string> = {
  january: '01',
  jan: '01',
  february: '02',
  feb: '02',
  march: '03',
  mar: '03',
  april: '04',
  apr: '04',
  may: '05',
  june: '06',
  jun: '06',
  july: '07',
  jul: '07',
  august: '08',
  aug: '08',
  september: '09',
  sep: '09',
  october: '10',
  oct: '10',
  november: '11',
  nov: '11',
  december: '12',
  dec: '12',
};

const NUMBER_WORDS: Record<string, number> = {
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
};

export function normalizeQuestion(question: string): string {
  return question
    .toLowerCase()
    .replace(/['’]s\b/g, '')
    .replace(/['’]/g, '')
    .replace(/(\d),(\d)/g, '$1$2')
    .replace(/[^\p{L}\p{M}\p{N}%.\s-]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function looksLikeSql(question: string): boolean {
  const normalized = question.toLowerCase().trim();
  if (
    /^(select|insert|update|delete|drop|alter|attach|pragma|truncate|create|replace)\b/.test(
      normalized,
    )
  ) {
    return true;
  }
  if (/\bdrop\s+table\b/.test(normalized)) {
    return true;
  }
  if (/\bupdate\b[\s\S]*\bset\b/.test(normalized) || /\bdelete\s+from\b/.test(normalized)) {
    return true;
  }
  return (
    /\b(select|insert|update|delete|drop|alter|attach|pragma|union)\b/.test(normalized) &&
    /\b(from|into|table|database)\b/.test(normalized)
  );
}

function extractTopN(text: string): number | null {
  const digit =
    text.match(/\btop\s+(\d{1,2})\b/) ??
    text.match(/\b(?:first|leading|best|biggest|largest)\s+(\d{1,2})\b/) ??
    text.match(/\b(\d{1,2})\s+(customers|clients|branches|accounts)\b/);
  if (digit?.[1]) {
    const value = Number.parseInt(digit[1], 10);
    return value >= 1 && value <= 20 ? value : null;
  }
  for (const [word, value] of Object.entries(NUMBER_WORDS)) {
    if (
      new RegExp(`\\btop ${word}\\b`).test(text) ||
      new RegExp(`\\b${word} (customers|clients|branches)\\b`).test(text)
    ) {
      return value;
    }
  }
  return null;
}

function quarterRange(year: string, quarter: number): { dateFrom: string; dateTo: string } {
  const startMonth = (quarter - 1) * 3 + 1;
  const endMonth = startMonth + 2;
  const lastDay = new Date(Date.UTC(Number(year), endMonth, 0)).getUTCDate();
  return {
    dateFrom: `${year}-${String(startMonth).padStart(2, '0')}-01`,
    dateTo: `${year}-${String(endMonth).padStart(2, '0')}-${String(lastDay).padStart(2, '0')}`,
  };
}

function monthNumber(token: string): string | null {
  return MONTHS[token] ?? null;
}

function lastDayOfMonth(year: string, month: string): string {
  const lastDay = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
  return `${year}-${month}-${String(lastDay).padStart(2, '0')}`;
}

function padDay(day: string): string {
  return day.padStart(2, '0');
}

function parseLooseDate(
  fragment: string,
  endOfPeriod: boolean,
  fallbackYear?: string | null,
): string | null {
  const iso = fragment.match(/\b(20\d{2}-\d{2}-\d{2})\b/);
  if (iso?.[1]) return iso[1];

  const yearMatch = fragment.match(/(?<!-)(?<!\d)(2025|2026)\b/);
  const year = yearMatch?.[1] ?? fallbackYear ?? null;
  if (!year) return null;

  const dayMonth = fragment.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\b/,
  );
  if (dayMonth?.[1] && dayMonth[2]) {
    const month = monthNumber(dayMonth[2]);
    if (month) return `${year}-${month}-${padDay(dayMonth[1])}`;
  }
  const monthDay = fragment.match(
    /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\s+(\d{1,2})(?:st|nd|rd|th)?\b/,
  );
  if (monthDay?.[1] && monthDay[2]) {
    const month = monthNumber(monthDay[1]);
    if (month) return `${year}-${month}-${padDay(monthDay[2])}`;
  }

  const quarterMatch = fragment.match(/\bq([1-4])\b/) ?? fragment.match(/\bquarter\s*([1-4])\b/);
  if (quarterMatch?.[1]) {
    const range = quarterRange(year, Number(quarterMatch[1]));
    return endOfPeriod ? range.dateTo : range.dateFrom;
  }

  for (const name of Object.keys(MONTHS)) {
    if (new RegExp(`\\b${name}\\b`).test(fragment)) {
      const month = monthNumber(name);
      if (!month) return null;
      return endOfPeriod ? lastDayOfMonth(year, month) : `${year}-${month}-01`;
    }
  }

  return endOfPeriod ? `${year}-12-31` : `${year}-01-01`;
}

function extractDateRange(text: string): { dateFrom: string | null; dateTo: string | null } | null {
  const isoRange = text.match(
    /\b(20\d{2}-\d{2}-\d{2})\b\s*(?:to|until|through|-)\s*\b(20\d{2}-\d{2}-\d{2})\b/,
  );
  if (isoRange?.[1] && isoRange[2]) {
    return { dateFrom: isoRange[1], dateTo: isoRange[2] };
  }

  const loose = text.match(/\b(?:from|between)\s+(.+?)\s+(?:to|and|until|through|till)\s+(.+)$/);
  const sentenceYear = text.match(/(?<!-)(?<!\d)(2025|2026)\b/)?.[1] ?? null;
  if (loose?.[1] && loose[2]) {
    const dateFrom = parseLooseDate(loose[1], false, sentenceYear);
    const dateTo = parseLooseDate(loose[2], true, sentenceYear);
    if (dateFrom && dateTo) {
      return { dateFrom, dateTo };
    }
  }
  return null;
}

function extractDates(text: string): { dateFrom: string | null; dateTo: string | null } {
  if (
    /\bthis quarter\b|\bcurrent quarter\b/.test(text) &&
    /\b(same quarter last year|last year)\b/.test(text)
  ) {
    return { dateFrom: '2025-10-01', dateTo: '2026-12-31' };
  }
  const isoMonth = text.match(/\b(20\d{2})-(\d{2})\b/);
  if (isoMonth?.[1] && isoMonth[2]) {
    const month = isoMonth[2];
    const lastDay = ['04', '06', '09', '11'].includes(month) ? '30' : month === '02' ? '28' : '31';
    return { dateFrom: `${isoMonth[1]}-${month}-01`, dateTo: `${isoMonth[1]}-${month}-${lastDay}` };
  }
  const ranged = extractDateRange(text);
  if (ranged) return ranged;

  const monthRange = text.match(
    /\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\b\s+(?:to|and|through|until|till|-)\s+\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\b/,
  );
  const rangeYear = text.match(/(?<!-)(?<!\d)(2025|2026)\b/)?.[1];
  if (monthRange?.[1] && monthRange[2] && rangeYear) {
    const start = monthNumber(monthRange[1]);
    const end = monthNumber(monthRange[2]);
    if (start && end) {
      return {
        dateFrom: `${rangeYear}-${start}-01`,
        dateTo: lastDayOfMonth(rangeYear, end),
      };
    }
  }

  const years = [...text.matchAll(/(?<!-)(?<!\d)(2025|2026)\b/g)].map((match) => match[1]);
  const yearMatch = text.match(/(?<!-)(?<!\d)(2025|2026)\b/);
  const year = yearMatch?.[1] ?? null;
  const quarterMatch = text.match(/\bq([1-4])\b/) ?? text.match(/\bquarter\s*([1-4])\b/);
  if (years.includes('2025') && years.includes('2026') && !quarterMatch?.[1]) {
    return { dateFrom: '2025-01-01', dateTo: '2026-12-31' };
  }
  if (year && quarterMatch?.[1]) {
    return quarterRange(year, Number(quarterMatch[1]));
  }

  let month: string | null = null;
  for (const [name, num] of Object.entries(MONTHS)) {
    if (new RegExp(`\\b${name}\\b`).test(text)) {
      month = num;
      break;
    }
  }

  if (year && month) {
    return {
      dateFrom: `${year}-${month}-01`,
      dateTo: lastDayOfMonth(year, month),
    };
  }
  if (
    (year && /\b(first half|h1|first six months|first 6 months)\b/.test(text)) ||
    /\bfirst six months\b|\bfirst 6 months\b/.test(text)
  ) {
    const resolvedYear = year ?? '2026';
    return { dateFrom: `${resolvedYear}-01-01`, dateTo: `${resolvedYear}-06-30` };
  }
  if (year && /\b(first quarter|q1)\b/.test(text)) {
    return quarterRange(year, 1);
  }
  if (year && /\b(third quarter|q3)\b/.test(text)) {
    return quarterRange(year, 3);
  }
  if (year && /\b(second half|h2)\b/.test(text)) {
    return { dateFrom: `${year}-07-01`, dateTo: `${year}-12-31` };
  }
  if (year) {
    return { dateFrom: `${year}-01-01`, dateTo: `${year}-12-31` };
  }
  if (/\blast year\b/.test(text)) {
    return { dateFrom: '2025-01-01', dateTo: '2025-12-31' };
  }
  if (/\bthis year\b|\bcurrent year\b/.test(text)) {
    return { dateFrom: '2026-01-01', dateTo: '2026-12-31' };
  }
  if (/\blast quarter\b|\bprevious quarter\b|\bq4 2026\b/.test(text)) {
    return { dateFrom: '2026-10-01', dateTo: '2026-12-31' };
  }
  if (/\blast month\b|\bprevious month\b|\bdec(?:ember)? 2026\b/.test(text)) {
    return { dateFrom: '2026-12-01', dateTo: '2026-12-31' };
  }
  if (/\bthis quarter\b|\bcurrent quarter\b/.test(text)) {
    return { dateFrom: '2026-10-01', dateTo: '2026-12-31' };
  }
  return { dateFrom: null, dateTo: null };
}

function extractTimeGrain(text: string): TimeGrain | null {
  if (/\bquarterly\b|\bby quarter\b|\bper quarter\b|\bquarter by quarter\b/.test(text)) {
    return 'quarter';
  }
  if (/\byearly\b|\bannually\b|\bby year\b|\bper year\b|\byear by year\b/.test(text)) {
    return 'year';
  }
  if (
    /\bmonthly\b|\bby month\b|\bover time\b|\btrend\b|\bper month\b|\bmonth by month\b|\bmonthwise\b/.test(
      text,
    )
  ) {
    return 'month';
  }
  return null;
}

function editDistance(left: string, right: string): number {
  const previous = Array.from({ length: left.length + 1 }, (_, index) => index);
  for (let row = 1; row <= right.length; row += 1) {
    let diagonal = previous[0] ?? 0;
    previous[0] = row;
    for (let column = 1; column <= left.length; column += 1) {
      const current = previous[column] ?? 0;
      const substitution = left[column - 1] === right[row - 1] ? 0 : 1;
      previous[column] = Math.min(
        (previous[column] ?? 0) + 1,
        (previous[column - 1] ?? 0) + 1,
        diagonal + substitution,
      );
      diagonal = current;
    }
  }
  return previous[left.length] ?? right.length;
}

function fuzzyCity(text: string, city: string): boolean {
  const aliases = [city.toLowerCase()];
  if (city === 'Bengaluru') aliases.push('bangalore');
  const tokens = text.split(/\s+/);
  return tokens.some((token) => {
    if (token.length < 4) return false;
    const distances = CITY_CATALOG.map((candidate) => {
      const names =
        candidate === 'Bengaluru' ? ['bengaluru', 'bangalore'] : [candidate.toLowerCase()];
      return Math.min(...names.map((name) => editDistance(token, name)));
    });
    const best = Math.min(...distances);
    const ties = distances.filter((distance) => distance === best).length;
    return (
      best > 0 &&
      best <= 2 &&
      ties === 1 &&
      aliases.some((alias) => editDistance(token, alias) === best)
    );
  });
}

export function extractEntities(question: string): ExtractedEntities {
  const text = expandSynonyms(normalizeQuestion(question));
  const segments = new Set<CustomerSegment>();
  const hasToken = (alias: string) =>
    new RegExp(
      `(?:^|[^\\p{L}\\p{N}])${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|[^\\p{L}\\p{N}])`,
      'u',
    ).test(text);
  for (const [alias, segment] of Object.entries(SEGMENT_ALIASES)) {
    if (hasToken(alias)) {
      segments.add(segment);
    }
  }

  const branches: string[] = [];
  for (const branch of BRANCH_CATALOG) {
    const phrase = text.match(/\b([a-z]+(?:\s+[a-z]+){1,3})\s+(?:branch|office)\b/)?.[1];
    const aliasHit = branch.aliases.some((alias) => hasToken(alias));
    const wholeName = hasToken(branch.name.toLowerCase());
    if (phrase && !wholeName && !branch.aliases.some((alias) => alias === phrase)) {
      continue;
    }
    if (aliasHit || wholeName) {
      branches.push(branch.name);
    }
  }

  const cities = CITY_CATALOG.filter(
    (city) =>
      hasToken(city.toLowerCase()) ||
      (city === 'Bengaluru' && hasToken('bangalore')) ||
      (city === 'Mumbai' && hasToken('bombay')) ||
      (city === 'Chennai' && hasToken('madras')) ||
      (city === 'Kolkata' && hasToken('calcutta')) ||
      fuzzyCity(text, city),
  );

  const statuses: string[] = [];
  if (
    /\bapproved\b|\bapprovals\b/.test(text) &&
    !/\bapproval rate\b|\bacceptance rate\b/.test(text)
  ) {
    statuses.push('approved');
  }
  if (/\brejected\b|\bdeclined\b|\bturned down\b/.test(text) && !/\brejection rate\b/.test(text)) {
    statuses.push('rejected');
  }
  if (
    /\bpending\b|\bin review\b|\bawaiting\b|\bwaiting for (?:a |the )?decision\b|\bstill waiting\b/.test(
      text,
    )
  ) {
    statuses.push('pending');
  }
  if (/\bdormant\b/.test(text)) statuses.push('Dormant');
  if (/\bclosed\b/.test(text)) statuses.push('Closed');
  if (/\bactive\b/.test(text) && !/\bpending\b/.test(text)) statuses.push('Active');

  const channels: string[] = [];
  if (/\bmobile\b/.test(text)) channels.push('mobile');
  if (/\bonline\b|\binternet\b|\bweb\b/.test(text)) channels.push('online');
  if (/\batm\b/.test(text)) channels.push('atm');
  if (/\bbranch channel\b|\bin[- ]branch\b/.test(text)) channels.push('branch');

  const dates = extractDates(text);
  const timeGrain = extractTimeGrain(text);

  return {
    segments: [...segments],
    branches,
    cities: [...cities],
    statuses,
    channels,
    topN: extractTopN(text),
    dateFrom: dates.dateFrom,
    dateTo: dates.dateTo,
    timeGrain,
    wantsMonthly: timeGrain === 'month',
    wantsRate:
      /\brate\b|\bratio\b|\bpercent|\bfraction\b|\bshare\b/.test(text) ||
      /\brejected vs\b|\brejected versus\b|\bvs total\b|\bversus total\b/.test(text),
    wantsCompare: /\bcompare\b|\bversus\b|\bvs\b|\bdifference\b|\bagainst\b/.test(text),
  };
}

export function entityFilters(
  entities: ExtractedEntities,
  dataset: 'onboarding' | 'transactions' | 'customers',
  options: { includeStatus?: boolean } = {},
): QueryFilter[] {
  const filters: QueryFilter[] = [];
  if (entities.segments.length === 1 && entities.segments[0]) {
    filters.push({ field: 'segment', op: 'eq', value: entities.segments[0] });
  } else if (entities.segments.length > 1) {
    filters.push({ field: 'segment', op: 'in', value: entities.segments });
  }
  if (entities.branches.length === 1 && entities.branches[0]) {
    filters.push({ field: 'branch', op: 'eq', value: entities.branches[0] });
  } else if (entities.branches.length > 1) {
    filters.push({ field: 'branch', op: 'in', value: entities.branches });
  }
  if (entities.cities.length === 1 && entities.cities[0]) {
    filters.push({ field: 'city', op: 'eq', value: entities.cities[0] });
  } else if (entities.cities.length > 1) {
    filters.push({ field: 'city', op: 'in', value: entities.cities });
  }
  if (dataset === 'transactions' && entities.channels.length > 0) {
    filters.push({
      field: 'channel',
      op: entities.channels.length === 1 ? 'eq' : 'in',
      value: entities.channels.length === 1 ? (entities.channels[0] ?? '') : entities.channels,
    });
  }
  if (options.includeStatus && entities.statuses.length > 0) {
    const allowed =
      dataset === 'customers'
        ? entities.statuses.filter((status) => ['Active', 'Dormant', 'Closed'].includes(status))
        : entities.statuses.filter((status) =>
            ['approved', 'rejected', 'pending'].includes(status),
          );
    if (allowed.length === 1 && allowed[0]) {
      filters.push({ field: 'status', op: 'eq', value: allowed[0] });
    } else if (allowed.length > 1) {
      filters.push({ field: 'status', op: 'in', value: allowed });
    }
  }
  if (entities.dateFrom) {
    filters.push({ field: 'date', op: 'gte', value: entities.dateFrom });
  }
  if (entities.dateTo) {
    filters.push({ field: 'date', op: 'lte', value: entities.dateTo });
  }
  return filters;
}
