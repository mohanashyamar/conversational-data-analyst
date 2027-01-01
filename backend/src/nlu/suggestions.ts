import { QUERY_TEMPLATES } from '../query/catalog.js';
import { SUGGESTED_QUESTIONS } from './lexicon.js';

const STOP_WORDS = new Set([
  'the',
  'a',
  'an',
  'of',
  'by',
  'for',
  'to',
  'in',
  'on',
  'and',
  'or',
  'show',
  'what',
  'which',
  'how',
  'many',
  'is',
  'are',
  'me',
  'please',
]);

function tokens(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((token) => token.length > 2 && !STOP_WORDS.has(token));
}

export function closestSuggestions(question: string, limit = 4): string[] {
  const asked = new Set(tokens(question));
  const ranked = Object.values(QUERY_TEMPLATES)
    .map((template) => {
      const labelTokens = tokens(`${template.label} ${template.id.replace(/_/g, ' ')}`);
      const overlap = labelTokens.filter((token) => asked.has(token)).length;
      return { question: `${template.label}?`, overlap, label: template.label };
    })
    .sort((a, b) => b.overlap - a.overlap);

  const picked = ranked
    .filter((item) => item.overlap > 0)
    .slice(0, limit)
    .map((item) => item.question);

  for (const fallback of SUGGESTED_QUESTIONS) {
    if (picked.length >= limit) break;
    if (!picked.includes(fallback)) picked.push(fallback);
  }
  return picked;
}
