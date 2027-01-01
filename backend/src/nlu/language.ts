const NON_ENGLISH_TOKENS =
  /\b(mein|kitne|kitna|kitni|hain|hai|dikhao|dikhaiye|namaste|dhanyavaad|dhanyavad|shukriya|vanakkam|nandri|evvalavu|evvalo|ethana|enna|irukku|aachu)\b/i;

export const ENGLISH_ONLY_EXAMPLES = [
  'How many customers are there in Hyderabad?',
  'What is the total debit transaction value in 2026?',
];

export function isClearlyNonEnglish(question: string): boolean {
  if (/[\u0B80-\u0BFF]/.test(question) || /[\u0900-\u097F]/.test(question)) return true;
  return NON_ENGLISH_TOKENS.test(question);
}

export function englishOnlyReply(): string {
  return `I can only help in English right now. Could you ask that in English? For example: ${ENGLISH_ONLY_EXAMPLES[0]} ${ENGLISH_ONLY_EXAMPLES[1]}`;
}
