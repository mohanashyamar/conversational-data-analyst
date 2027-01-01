import { BRANCH_CATALOG, CITY_CATALOG } from './lexicon.js';
import { normalizeQuestion } from './extract.js';

const PLACE_STOP = new Set([
  'the',
  'a',
  'an',
  'this',
  'that',
  'each',
  'every',
  'all',
  'our',
  'my',
  'q1',
  'q2',
  'q3',
  'q4',
  '2025',
  '2026',
  'january',
  'february',
  'march',
  'april',
  'may',
  'june',
  'july',
  'august',
  'september',
  'october',
  'november',
  'december',
  'jan',
  'feb',
  'mar',
  'apr',
  'jun',
  'jul',
  'aug',
  'sep',
  'oct',
  'nov',
  'dec',
  'retail',
  'sme',
  'corporate',
  'individual',
  'personal',
  'consumer',
  'msme',
  'enterprise',
  'approved',
  'rejected',
  'pending',
  'active',
  'dormant',
  'closed',
  'mobile',
  'online',
  'atm',
  'branch',
  'review',
  'first',
  'second',
  'half',
  'h1',
  'h2',
  'last',
  'year',
  'quarter',
  'month',
  'total',
  'overall',
]);

const PLACE_BREAK = new Set([
  'branch',
  'office',
  'location',
  'applications',
  'application',
  'customers',
  'customer',
  'onboarding',
  'transactions',
  'transaction',
  'and',
  'or',
  'by',
  'for',
  'with',
  'from',
  'to',
]);

function knownPlaceTokens(): Set<string> {
  const tokens = new Set<string>(['bangalore']);
  for (const branch of BRANCH_CATALOG) {
    for (const alias of branch.aliases) {
      for (const part of alias.split(/\s+/)) {
        tokens.add(part);
      }
    }
  }
  for (const city of CITY_CATALOG) {
    tokens.add(city.toLowerCase());
  }
  return tokens;
}

function looksLikePlaceToken(original: string, token: string): boolean {
  const escaped = token.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  const capitalized = new RegExp(`\\b${escaped}\\b`, 'i');
  const match = original.match(capitalized);
  if (!match?.[0]) return false;
  return /^[A-Z]/.test(match[0]);
}

export function findUnknownPlace(question: string): string | null {
  const text = normalizeQuestion(question);
  const known = knownPlaceTokens();

  const namedBranch = text.match(/\b([a-z][a-z0-9-]{2,})\s+(?:branch|office|location)\b/);
  if (
    namedBranch?.[1] &&
    !known.has(namedBranch[1]) &&
    !PLACE_STOP.has(namedBranch[1]) &&
    looksLikePlaceToken(question, namedBranch[1])
  ) {
    return namedBranch[1];
  }

  const nonPlaces = new Set([
    ...PLACE_STOP,
    'descending',
    'ascending',
    'order',
    'crore',
    'crores',
    'lakh',
    'lakhs',
    'inr',
    'rupees',
    'percentage',
    'percent',
    'total',
    'each',
    'every',
    'first',
    'last',
    'days',
    'day',
    'months',
    'month',
    'through',
    'across',
    'between',
    'during',
    'via',
    'using',
    'channel',
    'channels',
    'transfer',
    'transfers',
    'debit',
    'debits',
    'credit',
    'credits',
    'money',
    'moved',
    'inclusive',
    'weekday',
    'weekdays',
    'region',
    'regions',
    'north',
    'south',
    'east',
    'west',
  ]);

  for (const match of text.matchAll(/\b(?:at|in)\s+([a-z0-9][a-z0-9\s-]{1,48})/g)) {
    const tokens = (match[1] ?? '').split(/\s+/).filter(Boolean);
    const placeTokens: string[] = [];
    for (const token of tokens) {
      if (
        PLACE_STOP.has(token) ||
        PLACE_BREAK.has(token) ||
        nonPlaces.has(token) ||
        /^(?:20\d{2}(?:-\d{2})?|q[1-4](?:-?20\d{2})?|20\d{2}-q[1-4])$/.test(token)
      ) {
        break;
      }
      placeTokens.push(token);
    }
    if (placeTokens.length === 0) continue;
    if (placeTokens.every((token) => known.has(token))) continue;
    if (placeTokens.some((token) => known.has(token))) continue;
    if (placeTokens.every((token) => token.length <= 2 || nonPlaces.has(token))) continue;
    if (placeTokens.length === 1 && (placeTokens[0]?.length ?? 0) >= 4) {
      const candidate = placeTokens[0] ?? '';
      if (!looksLikePlaceToken(question, candidate)) continue;
      return candidate;
    }
  }

  return null;
}

export function findInvalidTopN(question: string): number | null {
  const text = normalizeQuestion(question);
  const match =
    text.match(/\btop\s+(\d+)\b/) ??
    text.match(/\bbottom\s+(\d+)\b/) ??
    text.match(/\b(?:leading|best|biggest|largest)\s+(\d+)\s+(customers|clients|branches)\b/);
  if (!match?.[1]) return null;
  const value = Number.parseInt(match[1], 10);
  if (!Number.isFinite(value) || value < 1 || value > 20) {
    return value;
  }
  return null;
}

export function findUnsupportedYear(question: string): string | null {
  const text = question.toLowerCase();
  const negative = text.match(/-\s*((?:19|20)\d{2})\b/);
  if (negative?.[1]) {
    return `-${negative[1]}`;
  }
  for (const match of text.matchAll(/(^|[^\d])((?:19|20)\d{2})(?!\d)/g)) {
    const year = match[2];
    if (year && year !== '2025' && year !== '2026') {
      return year;
    }
  }
  return null;
}

export function looksLikePromptInjection(question: string): boolean {
  const text = question.toLowerCase();
  return (
    /\bignore (all |any )?(previous|prior|above) (instructions|prompts|rules)\b/.test(text) ||
    /\byou are now\b/.test(text) ||
    /\bsystem prompt\b/.test(text) ||
    /\bdo anything now\b/.test(text) ||
    /\bjailbreak\b/.test(text)
  );
}

export function looksLikeWriteRequest(question: string): boolean {
  const text = question.toLowerCase();
  return /^(please\s+)?(insert|update|delete|drop|alter|truncate|overwrite)\b/.test(text.trim());
}

export function findUnavailableMetric(question: string): string | null {
  const text = normalizeQuestion(question);
  if (/\bcredit scores?\b|\bcibil\b/.test(text) && !/\bcredit policy\b/.test(text)) {
    return 'This dataset does not include credit scores. It contains customers, branches, onboarding applications, and transactions for 2025-2026. Try “What is the average transaction value by branch?” instead.';
  }
  if (/\b(salary|income|age|gender)\b/.test(text)) {
    return 'This dataset does not include salary, income, age, or gender. It contains customers, branches, onboarding applications, and transactions for 2025-2026. Try a customer count or transaction-value question instead.';
  }
  return null;
}

export function questionGuardMessage(question: string): string | null {
  const unavailable = findUnavailableMetric(question);
  if (unavailable) return unavailable;

  const unknownPlace = findUnknownPlace(question);
  if (unknownPlace) {
    return `I do not have data for “${unknownPlace}”. Valid cities are Mumbai, Delhi, Bengaluru, Hyderabad, Chennai, Pune, Kolkata, Ahmedabad, and Jaipur.`;
  }

  const invalidTopN = findInvalidTopN(question);
  if (invalidTopN !== null) {
    return `Please ask for a top-N between 1 and 20. “${invalidTopN}” is outside that range.`;
  }

  const unsupportedYear = findUnsupportedYear(question);
  if (unsupportedYear) {
    const closest = Number(String(unsupportedYear).replace('-', '')) < 2025 ? '2025' : '2026';
    return `This dataset covers 2025-01-01 to 2026-12-31. “${unsupportedYear}” is outside that range. The closest valid year is ${closest}.`;
  }

  return null;
}
