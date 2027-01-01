import { BRANCH_CATALOG, CITY_CATALOG } from './lexicon.js';
import { expandSynonyms } from './lexicon.js';
import { normalizeQuestion } from './extract.js';
import { capabilitySuggestions } from './clarify.js';
import { hasDataIntent } from './conversation.js';

export interface GracefulBlock {
  status: 'unsupported' | 'clarify' | 'chat';
  message: string;
  suggestions: string[];
  interpretedAs: string;
}

export interface GracefulResult {
  question: string;
  notes: string[];
  block?: GracefulBlock;
}

const CITY_ALIASES: Record<string, string> = {
  mumbai: 'Mumbai',
  bombay: 'Mumbai',
  delhi: 'Delhi',
  bengaluru: 'Bengaluru',
  bangalore: 'Bengaluru',
  hyderabad: 'Hyderabad',
  chennai: 'Chennai',
  madras: 'Chennai',
  pune: 'Pune',
  kolkata: 'Kolkata',
  calcutta: 'Kolkata',
  ahmedabad: 'Ahmedabad',
  jaipur: 'Jaipur',
};

const VALID_CITIES = CITY_CATALOG.join(', ');
const VALID_BRANCHES = BRANCH_CATALOG.map((branch) => branch.name).join(', ');

function editDistance(left: string, right: string): number {
  const previous = Array.from({ length: left.length + 1 }, (_, index) => index);
  for (let column = 1; column <= right.length; column += 1) {
    let diagonal = previous[0] ?? 0;
    previous[0] = column;
    for (let row = 1; row <= left.length; row += 1) {
      const current = previous[row] ?? 0;
      const substitution = left[row - 1] === right[column - 1] ? 0 : 1;
      previous[row] = Math.min(
        (previous[row] ?? 0) + 1,
        (previous[row - 1] ?? 0) + 1,
        diagonal + substitution,
      );
      diagonal = current;
    }
  }
  return previous[left.length] ?? right.length;
}

const PROTECTED_TOKENS = new Set([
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
  'sunday',
  'monday',
  'tuesday',
  'wednesday',
  'thursday',
  'friday',
  'saturday',
  'active',
  'dormant',
  'closed',
  'pending',
  'approved',
  'rejected',
  'retail',
  'corporate',
  'count',
  'value',
  'amount',
  'average',
  'total',
  'share',
  'percent',
  'customers',
  'customer',
  'transactions',
  'applications',
  'between',
  'region',
  'branch',
  'status',
  'segment',
  'first',
  'second',
  'third',
  'last',
  'next',
  'quarter',
  'year',
  'month',
  'week',
  'show',
  'list',
  'with',
  'from',
  'that',
  'this',
  'those',
  'have',
  'were',
  'what',
  'which',
  'when',
  'where',
  'highest',
  'lowest',
  'three',
  'across',
  'their',
  'there',
  'about',
  'after',
  'before',
  'during',
]);

function closestUnique(
  token: string,
  candidates: Array<{ alias: string; canonical: string }>,
): { canonical: string; alias: string } | null {
  const maxDistance = 2;
  let best: { canonical: string; alias: string } | null = null;
  let bestDistance = maxDistance + 1;
  let ties = 0;
  for (const candidate of candidates) {
    if (Math.abs(candidate.alias.length - token.length) > maxDistance) continue;
    const distance = editDistance(token, candidate.alias);
    if (distance === 0) return candidate;
    if (distance < bestDistance) {
      best = candidate;
      bestDistance = distance;
      ties = 1;
    } else if (distance === bestDistance) {
      ties += 1;
    }
  }
  if (!best || bestDistance > maxDistance || ties !== 1) return null;
  return best;
}

function cityCandidates(): Array<{ alias: string; canonical: string }> {
  return Object.entries(CITY_ALIASES).map(([alias, canonical]) => ({ alias, canonical }));
}

function branchCandidates(): Array<{ alias: string; canonical: string }> {
  const items: Array<{ alias: string; canonical: string }> = [];
  for (const branch of BRANCH_CATALOG) {
    items.push({ alias: branch.name.toLowerCase(), canonical: branch.name });
    for (const alias of branch.aliases) items.push({ alias, canonical: branch.name });
  }
  return items;
}

function replaceToken(question: string, from: string, to: string): string {
  const pattern = new RegExp(`\\b${from.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\b`, 'ig');
  return question.replace(pattern, to);
}

function lastDay(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

function invalidCalendarDate(question: string): string | null {
  const text = normalizeQuestion(question);
  const named = text.match(
    /\b(\d{1,2})(?:st|nd|rd|th)?\s+(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\s+(2025|2026)\b|\b(january|february|march|april|may|june|july|august|september|october|november|december|jan|feb|mar|apr|jun|jul|aug|sep|oct|nov|dec)\s+(\d{1,2})(?:st|nd|rd|th)?,?\s+(2025|2026)\b/,
  );
  const months: Record<string, number> = {
    january: 1,
    jan: 1,
    february: 2,
    feb: 2,
    march: 3,
    mar: 3,
    april: 4,
    apr: 4,
    may: 5,
    june: 6,
    jun: 6,
    july: 7,
    jul: 7,
    august: 8,
    aug: 8,
    september: 9,
    sep: 9,
    october: 10,
    oct: 10,
    november: 11,
    nov: 11,
    december: 12,
    dec: 12,
  };
  if (named) {
    const day = Number(named[1] ?? named[5]);
    const monthName = named[2] ?? named[4] ?? '';
    const year = Number(named[3] ?? named[6]);
    const month = months[monthName];
    if (month && (day < 1 || day > lastDay(year, month))) {
      return `${monthName} ${day}, ${year}`;
    }
  }
  const iso = question.match(/\b(2025|2026)-(\d{2})-(\d{2})\b/);
  if (iso?.[1] && iso[2] && iso[3]) {
    const year = Number(iso[1]);
    const month = Number(iso[2]);
    const day = Number(iso[3]);
    if (month < 1 || month > 12 || day < 1 || day > lastDay(year, month)) {
      return iso[0];
    }
  }
  return null;
}

function outOfRangeYear(question: string): string | null {
  for (const match of question.matchAll(/(^|[^\d])((?:19|20)\d{2})(?!\d)/g)) {
    const year = match[2];
    if (year && year !== '2025' && year !== '2026') return year;
  }
  return null;
}

function rewriteEntities(question: string): { question: string; notes: string[] } {
  const notes: string[] = [];
  let next = question;
  const tokens = normalizeQuestion(question).split(/\s+/).filter(Boolean);
  const cities = cityCandidates();
  const branches = branchCandidates();
  const known = new Set([
    ...cities.map((item) => item.alias),
    ...branches.map((item) => item.alias),
    'north',
    'south',
    'east',
    'west',
  ]);

  const normalized = normalizeQuestion(question);
  const partOfExactEntity = (token: string) =>
    [...known].some(
      (alias) =>
        alias.split(/\s+/).includes(token) &&
        new RegExp(`(?:^|\\s)${alias.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:$|\\s)`).test(
          normalized,
        ),
    );

  for (const token of tokens) {
    if (
      token.length < 4 ||
      known.has(token) ||
      partOfExactEntity(token) ||
      PROTECTED_TOKENS.has(token) ||
      /^\d+$/.test(token)
    ) {
      continue;
    }
    const city = closestUnique(token, cities);
    if (city && city.alias !== token) {
      next = replaceToken(next, token, city.canonical);
      notes.push(`I took ${token} to mean ${city.canonical}.`);
      continue;
    }
    const branch = closestUnique(token, branches);
    if (branch && branch.alias !== token && token.length >= 5) {
      next = replaceToken(next, token, branch.canonical);
      notes.push(`I took ${token} to mean ${branch.canonical}.`);
    }
  }

  const branchPhrase = next.match(/\b([A-Z][a-z]+(?:\s+[A-Z][a-z]+){0,3})\s+(?:branch|office)\b/);
  if (branchPhrase?.[1]) {
    const phrase = branchPhrase[1];
    const knownBranch = BRANCH_CATALOG.some(
      (branch) =>
        branch.name.toLowerCase() === phrase.toLowerCase() ||
        (branch.aliases as readonly string[]).includes(phrase.toLowerCase()),
    );
    if (!knownBranch) {
      const close = closestUnique(phrase.toLowerCase(), branches);
      if (close) {
        next = next.replace(phrase, close.canonical);
        notes.push(`I took ${phrase} to mean ${close.canonical}.`);
      }
    }
  }

  return { question: next, notes };
}

function unknownNamedPlace(question: string): string | null {
  const match = question.match(/\b(?:in|at)\s+([A-Z][a-z]+(?:\s+[A-Z][a-z]+)?)\b/);
  if (!match?.[1]) return null;
  const place = match[1];
  const lower = place.toLowerCase();
  if (CITY_ALIASES[lower]) return null;
  if (CITY_CATALOG.some((city) => city.toLowerCase() === lower)) return null;
  if (BRANCH_CATALOG.some((branch) => branch.name.toLowerCase().startsWith(lower))) return null;
  if (
    BRANCH_CATALOG.some(
      (branch) =>
        branch.name.toLowerCase() === lower ||
        (branch.aliases as readonly string[]).includes(lower),
    )
  ) {
    return null;
  }
  if (
    [
      'North',
      'South',
      'East',
      'West',
      'Retail',
      'Sme',
      'January',
      'February',
      'March',
      'April',
      'May',
      'June',
      'July',
      'August',
      'September',
      'October',
      'November',
      'December',
      'Sunday',
      'Monday',
      'Tuesday',
      'Wednesday',
      'Thursday',
      'Friday',
      'Saturday',
    ].includes(place)
  ) {
    return null;
  }
  const closeCity = closestUnique(lower, cityCandidates());
  const closeBranch = closestUnique(lower, branchCandidates());
  if (closeCity || closeBranch) return null;
  return place;
}

export function interpretLine(parts: {
  dataset?: string;
  measures?: string[];
  filters?: string[];
  dateField?: string;
  period?: string;
  notes?: string[];
  blocked?: string;
}): string {
  if (parts.blocked) return `Interpreted as: ${parts.blocked}`;
  const bits = [
    parts.dataset,
    parts.measures?.length ? `measure ${parts.measures.join(', ')}` : null,
    parts.dateField ? `date column ${parts.dateField}` : null,
    parts.period ? `period ${parts.period}` : null,
    parts.filters?.length ? `filters ${parts.filters.join('; ')}` : 'no extra filters',
    ...(parts.notes ?? []),
  ].filter(Boolean);
  return `Interpreted as: ${bits.join(' · ')}`;
}

export function handleGracefully(
  question: string,
  history: Array<{ question: string; spec?: unknown }> = [],
): GracefulResult {
  const rewritten = rewriteEntities(question);
  const effective = rewritten.question;
  const text = expandSynonyms(normalizeQuestion(effective));
  const notes = [...new Set(rewritten.notes)];
  if (/\bbig ones\b|\blarge ones\b|\bbig transactions\b/.test(text)) {
    notes.push('I took big ones to mean the largest transactions by amount.');
  }

  if (/\bdoing badly\b|\bdoing poorly\b|\bperforming badly\b|\bunderperforming\b/.test(text)) {
    return {
      question: effective,
      notes,
      block: {
        status: 'clarify',
        message: 'Which measure should I use to judge the branches?',
        suggestions: [
          'Which branches have the highest rejection rate?',
          'Which branches have the most pending applications?',
          'Which branches have the lowest transaction value?',
        ],
        interpretedAs: interpretLine({ blocked: 'the performance measure was not named' }),
      },
    };
  }

  const unavailable =
    /\bcredit scores?\b|\bcibil\b/.test(text) && !/\bcredit policy\b/.test(text)
      ? 'credit score'
      : /\bloan balance\b/.test(text)
        ? 'loan balance'
        : /\b(salary|income|age|gender)\b/.test(text)
          ? (text.match(/\b(salary|income|age|gender)\b/)?.[1] ?? 'that field')
          : null;
  if (unavailable) {
    return {
      question: effective,
      notes,
      block: {
        status: 'unsupported',
        message: `This dataset does not include ${unavailable}. It contains customers, branches, onboarding applications, and transactions for 2025-01-01 to 2026-12-31. Try “What is the average transaction value by branch?” instead.`,
        suggestions: [
          'What is the average transaction value by branch?',
          'How many customers are there?',
          'Which branches have the highest rejection rate?',
        ],
        interpretedAs: interpretLine({ blocked: `${unavailable} is not in this dataset` }),
      },
    };
  }

  const badDate = invalidCalendarDate(effective);
  if (badDate) {
    return {
      question: effective,
      notes,
      block: {
        status: 'unsupported',
        message: `“${badDate}” is not a real calendar date. This dataset covers 2025-01-01 to 2026-12-31. The closest valid February range is 2026-02-01 to 2026-02-28.`,
        suggestions: [
          'How many customers joined in February 2026?',
          'How many customers joined in 2026?',
        ],
        interpretedAs: interpretLine({ blocked: `invalid date ${badDate}` }),
      },
    };
  }

  const unknownEarly = unknownNamedPlace(effective);
  const year = outOfRangeYear(effective);
  if (unknownEarly) {
    const yearNote = year
      ? ` This dataset covers 2025-01-01 to 2026-12-31. “${year}” is outside that range.`
      : '';
    return {
      question: effective,
      notes,
      block: {
        status: 'unsupported',
        message: `${unknownEarly} isn't in the data; available cities are ${VALID_CITIES}.${yearNote}`,
        suggestions: [
          'How many customers are booked at branches in Mumbai?',
          'How many customers are booked at branches in Pune?',
        ],
        interpretedAs: interpretLine({ blocked: `${unknownEarly} isn't in the data` }),
      },
    };
  }
  if (year) {
    const closest = Number(year) < 2025 ? '2025' : '2026';
    return {
      question: effective,
      notes,
      block: {
        status: 'unsupported',
        message: `This dataset covers 2025-01-01 to 2026-12-31. “${year}” is outside that range. The closest valid year is ${closest}.`,
        suggestions: [
          `How many customers joined in ${closest}?`,
          'How many onboarding applications were submitted in 2026?',
        ],
        interpretedAs: interpretLine({ blocked: `year ${year} is outside 2025-2026` }),
      },
    };
  }

  if (/\blowest\b/.test(text) && /\bhighest\b/.test(text)) {
    return {
      question: effective,
      notes,
      block: {
        status: 'clarify',
        message: 'Do you want the lowest result or the highest result?',
        suggestions: [
          'Which branches have the highest rejection rate?',
          'Which branches have the lowest rejection rate?',
        ],
        interpretedAs: interpretLine({ blocked: 'lowest and highest were both requested' }),
      },
    };
  }

  if (/\bhow are we doing\b|\bhow is (the )?business\b|\bhow are things\b/.test(text)) {
    return {
      question: effective,
      notes,
      block: {
        status: 'clarify',
        message:
          'Which metric should I use: applications, approval rate, rejection rate, or transaction value?',
        suggestions: [
          'Show monthly onboarding applications by customer segment.',
          'What is the approval rate by customer segment?',
          'Which branches have the highest rejection rate?',
        ],
        interpretedAs: interpretLine({ blocked: 'metric not named' }),
      },
    };
  }

  if (
    /\b(recent stuff|those particular|some customers|show me customers)\b/.test(text) &&
    !/\b(details|named|called|list|how many)\b/.test(text)
  ) {
    return {
      question: effective,
      notes,
      block: {
        status: 'clarify',
        message:
          'Which customers do you mean? I can list customers, count them, or look up one customer by name.',
        suggestions: [
          'Give me the customer list.',
          'How many customers are there?',
          'Show me the details for customer Nikhil Iyer',
        ],
        interpretedAs: interpretLine({ blocked: 'customer request is underspecified' }),
      },
    };
  }

  const pendingAndActive =
    /\bpending\b/.test(text) && /\bactive\b/.test(text) && /\bapplication/.test(text);
  if (pendingAndActive) {
    return {
      question: effective,
      notes,
      block: {
        status: 'clarify',
        message:
          'An application cannot be both pending and active. Pending is an application status, and Active is a customer status. Ask for pending applications or active customers separately.',
        suggestions: [
          'How many applications are still pending in Delhi?',
          'How many customers are active in Delhi?',
        ],
        interpretedAs: interpretLine({ blocked: 'contradictory status filters' }),
      },
    };
  }

  const approvedAndRejected =
    /\bapproved\b/.test(text) &&
    /\brejected\b/.test(text) &&
    /\band\b/.test(text) &&
    !/\brate\b|\bversus\b|\bvs\b|\bor\b/.test(text);
  const activeAndClosed =
    /\bactive\b/.test(text) && /\b(closed|dormant)\b/.test(text) && /\band\b/.test(text);
  if (approvedAndRejected || activeAndClosed) {
    const suggestions = approvedAndRejected
      ? [
          'How many applications were approved in 2026?',
          'How many applications were rejected in 2026?',
        ]
      : ['How many customers are currently active?', 'How many customers are closed?'];
    return {
      question: effective,
      notes,
      block: {
        status: 'clarify',
        message: approvedAndRejected
          ? 'An application cannot be both approved and rejected. I can count approved applications or rejected applications separately.'
          : 'A customer cannot be both active and closed or dormant. I can count those statuses separately.',
        suggestions,
        interpretedAs: interpretLine({ blocked: 'contradictory status filters' }),
      },
    };
  }

  const branchPhrase = effective.match(/\b([A-Z][A-Za-z]+(?:\s+[A-Z][A-Za-z]+){1,3})\s+branch\b/);
  if (branchPhrase?.[1]) {
    const phrase = branchPhrase[1];
    const knownBranch = BRANCH_CATALOG.some(
      (branch) =>
        branch.name.toLowerCase() === phrase.toLowerCase() ||
        (branch.aliases as readonly string[]).includes(phrase.toLowerCase()),
    );
    const close = closestUnique(phrase.toLowerCase(), branchCandidates());
    if (!knownBranch && !close) {
      return {
        question: effective,
        notes,
        block: {
          status: 'unsupported',
          message: `I do not have a branch named “${phrase}”. Valid branches are ${VALID_BRANCHES}.`,
          suggestions: ['List all branches.', 'How many customers are booked at branches in Pune?'],
          interpretedAs: interpretLine({ blocked: `unknown branch ${phrase}` }),
        },
      };
    }
  }

  const unknown = unknownNamedPlace(effective);
  if (unknown) {
    return {
      question: effective,
      notes,
      block: {
        status: 'unsupported',
        message: `I do not have data for “${unknown}”. Valid cities are ${VALID_CITIES}. Valid branches are ${VALID_BRANCHES}.`,
        suggestions: [
          'How many customers are booked at branches in Mumbai?',
          'How many customers are booked at branches in Pune?',
        ],
        interpretedAs: interpretLine({ blocked: `unknown place ${unknown}` }),
      },
    };
  }

  if (/\b(weather|rain|forecast|news|joke)\b/i.test(effective)) {
    return {
      question: effective,
      notes,
      block: {
        status: 'unsupported',
        message: 'I can only answer questions about this banking dataset.',
        suggestions: capabilitySuggestions().slice(0, 3),
        interpretedAs: interpretLine({ blocked: 'off-topic' }),
      },
    };
  }

  const activeFollowUp =
    history.some((turn) => turn.spec) &&
    (text.split(/\s+/).filter(Boolean).length <= 12 ||
      /\b(those|that|them|same|what about|and for|why|break|now)\b/.test(text) ||
      /அத|என்ன|क्या|उन/.test(effective));
  const nonsense =
    !activeFollowUp &&
    !hasDataIntent(effective) &&
    !hasDataIntent(text) &&
    !/\b(hi|hello|hey|thanks|thank you|help|bye|vanakkam|namaste)\b/i.test(effective) &&
    !/[\u0B80-\u0BFF]/.test(effective) &&
    !/[\u0900-\u097F]/.test(effective) &&
    normalizeQuestion(effective)
      .split(/\s+/)
      .filter((token) => token.length > 2).length >= 2 &&
    !/\b(customer|branch|application|transaction|onboard|reject|approv)\b/.test(text) &&
    !CITY_CATALOG.some((city) => new RegExp(`\\b${city.toLowerCase()}\\b`).test(text)) &&
    !/\d/.test(text);
  if (nonsense) {
    return {
      question: effective,
      notes,
      block: {
        status: 'chat',
        message:
          'I can only answer questions about this banking dataset. Try a customer, branch, application, or transaction question.',
        suggestions: capabilitySuggestions().slice(0, 3),
        interpretedAs: interpretLine({ blocked: 'off-topic or unclear input' }),
      },
    };
  }

  return { question: effective, notes };
}
