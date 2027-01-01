import type { CustomerSegment, QueryFilter } from '@cda/shared';
import { BRANCH_CATALOG, CITY_CATALOG, SEGMENT_ALIASES } from './lexicon.js';

export interface ExtractedEntities {
  segments: CustomerSegment[];
  branches: string[];
  cities: string[];
  statuses: string[];
  channels: string[];
  topN: number | null;
  dateFrom: string | null;
  dateTo: string | null;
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

export function normalizeQuestion(question: string): string {
  return question
    .toLowerCase()
    .replace(/['’]/g, '')
    .replace(/[^a-z0-9%.\s-]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function looksLikeSql(question: string): boolean {
  const normalized = question.toLowerCase();
  return (
    /\b(select|insert|update|delete|drop|alter|attach|pragma|union)\b/.test(normalized) &&
    /\b(from|into|table|database)\b/.test(normalized)
  );
}

function extractTopN(text: string): number | null {
  const digit =
    text.match(/\btop\s+(\d{1,2})\b/) ?? text.match(/\b(\d{1,2})\s+(customers|branches)\b/);
  if (digit?.[1]) {
    const value = Number.parseInt(digit[1], 10);
    return value >= 1 && value <= 20 ? value : null;
  }
  if (/\btop five\b|\bfive customers\b|\btop 5\b/.test(text)) return 5;
  if (/\btop ten\b|\bten customers\b|\btop 10\b/.test(text)) return 10;
  if (/\btop three\b|\bthree customers\b/.test(text)) return 3;
  return null;
}

function extractDates(text: string): { dateFrom: string | null; dateTo: string | null } {
  const yearMatch = text.match(/\b(2025|2026)\b/);
  const year = yearMatch?.[1] ?? null;
  let month: string | null = null;
  for (const [name, num] of Object.entries(MONTHS)) {
    if (new RegExp(`\\b${name}\\b`).test(text)) {
      month = num;
      break;
    }
  }

  if (year && month) {
    const lastDay = new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate();
    return {
      dateFrom: `${year}-${month}-01`,
      dateTo: `${year}-${month}-${String(lastDay).padStart(2, '0')}`,
    };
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
  return { dateFrom: null, dateTo: null };
}

export function extractEntities(question: string): ExtractedEntities {
  const text = normalizeQuestion(question);
  const segments = new Set<CustomerSegment>();
  for (const [alias, segment] of Object.entries(SEGMENT_ALIASES)) {
    if (text.includes(alias)) {
      segments.add(segment);
    }
  }

  const branches: string[] = [];
  for (const branch of BRANCH_CATALOG) {
    if (branch.aliases.some((alias) => text.includes(alias))) {
      branches.push(branch.name);
    }
  }

  const cities = CITY_CATALOG.filter((city) => text.includes(city.toLowerCase()));

  const statuses: string[] = [];
  if (/\bapproved?\b|\bapproval\b/.test(text)) statuses.push('approved');
  if (/\breject/.test(text)) statuses.push('rejected');
  if (/\bpending\b|\bin review\b|\bawaiting\b/.test(text)) statuses.push('pending');

  const channels: string[] = [];
  if (/\bmobile\b/.test(text)) channels.push('mobile');
  if (/\bonline\b|\binternet\b/.test(text)) channels.push('online');
  if (/\batm\b/.test(text)) channels.push('atm');
  if (/\bbranch channel\b|\bin[- ]branch\b/.test(text)) channels.push('branch');

  const dates = extractDates(text);

  return {
    segments: [...segments],
    branches,
    cities: [...cities],
    statuses,
    channels,
    topN: extractTopN(text),
    dateFrom: dates.dateFrom,
    dateTo: dates.dateTo,
    wantsMonthly:
      /\bmonthly\b|\bby month\b|\bover time\b|\btrend\b|\bper month\b|\bmonth by month\b/.test(
        text,
      ),
    wantsRate: /\brate\b|\bratio\b|\bpercent/.test(text),
    wantsCompare: /\bcompare\b|\bversus\b|\bvs\b|\bdifference\b/.test(text),
  };
}

export function entityFilters(
  entities: ExtractedEntities,
  dataset: 'onboarding' | 'transactions' | 'customers',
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
  if (dataset !== 'customers' && entities.channels.length > 0 && dataset === 'transactions') {
    filters.push({
      field: 'channel',
      op: entities.channels.length === 1 ? 'eq' : 'in',
      value: entities.channels.length === 1 ? (entities.channels[0] ?? '') : entities.channels,
    });
  }
  if (entities.dateFrom) {
    filters.push({ field: 'date', op: 'gte', value: entities.dateFrom });
  }
  if (entities.dateTo) {
    filters.push({ field: 'date', op: 'lte', value: entities.dateTo });
  }
  return filters;
}
