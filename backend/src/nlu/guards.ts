import { BRANCH_CATALOG, CITY_CATALOG } from './lexicon.js';
import { normalizeQuestion } from './extract.js';

const PLACE_STOP = new Set([
  'the',
  'a',
  'an',
  'this',
  'that',
  'which',
  'what',
  'who',
  'whom',
  'whose',
  'how',
  'why',
  'where',
  'when',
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

function uniquelyCloseToKnownPlace(token: string): boolean {
  const candidates = [
    ...CITY_CATALOG.map((city) => city.toLowerCase()),
    'bangalore',
    'bombay',
    'madras',
    'calcutta',
    ...BRANCH_CATALOG.flatMap((branch) => [branch.name.toLowerCase(), ...branch.aliases]),
  ];
  const maxDistance = token.length >= 7 ? 2 : 1;
  let best = maxDistance + 1;
  let ties = 0;
  for (const candidate of candidates) {
    if (Math.abs(candidate.length - token.length) > maxDistance) continue;
    const distance = editDistance(token, candidate);
    if (distance < best) {
      best = distance;
      ties = 1;
    } else if (distance === best) {
      ties += 1;
    }
  }
  return best <= maxDistance && ties === 1;
}

export function findUnknownPlace(question: string): string | null {
  const text = normalizeQuestion(question);
  const known = knownPlaceTokens();

  const namedBranch = text.match(
    /\b(?:at|in|for)\s+([a-z][a-z0-9-]+(?:\s+[a-z][a-z0-9-]+){1,3})\s+(?:branch|office|location)\b/,
  );
  if (namedBranch?.[1]) {
    const phrase = namedBranch[1];
    const tokens = phrase.split(/\s+/);
    const questionWord = tokens.every((token) => PLACE_STOP.has(token) || token.length <= 2);
    const knownPhrase =
      known.has(phrase) ||
      tokens.every((token) => known.has(token) || PLACE_STOP.has(token)) ||
      BRANCH_CATALOG.some(
        (branch) =>
          branch.name.toLowerCase() === phrase ||
          (branch.aliases as readonly string[]).includes(phrase),
      );
    if (!questionWord && !knownPhrase && tokens.length >= 2) {
      return phrase;
    }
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
      if (uniquelyCloseToKnownPlace(candidate)) continue;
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
    return `I do not have a place named “${unknownPlace}”. Available cities are Mumbai, Delhi, Bengaluru, Hyderabad, Chennai, Pune, Kolkata, Ahmedabad, and Jaipur.`;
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
