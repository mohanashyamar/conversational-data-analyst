const NON_ENGLISH_TOKENS =
  /\b(mein|kitne|kitna|kitni|hain|hai|dikhao|dikhaiye|namaste|dhanyavaad|dhanyavad|shukriya|vanakkam|nandri|evvalavu|evvalo|ethana|enna|irukku|aachu)\b/i;

export const ENGLISH_ONLY_EXAMPLES = [
  'How many customers are there in Hyderabad?',
  'What is the total debit transaction value in 2026?',
];

function hasNonLatinLetter(question: string): boolean {
  for (const char of question) {
    if (/\p{L}/u.test(char) && !/\p{Script=Latin}/u.test(char)) return true;
  }
  return false;
}

export function isClearlyNonEnglish(question: string): boolean {
  if (hasNonLatinLetter(question)) return true;
  return NON_ENGLISH_TOKENS.test(question);
}

export function modelSaysNonEnglish(language: unknown): boolean {
  if (typeof language !== 'string' || language.trim() === '') return false;
  const normalized = language.trim().toLowerCase();
  return normalized !== 'en' && normalized !== 'english' && normalized !== 'en-in';
}

export function englishOnlyReply(): string {
  return `I can only help in English right now. Could you ask that in English? For example: ${ENGLISH_ONLY_EXAMPLES[0]} ${ENGLISH_ONLY_EXAMPLES[1]}`;
}
