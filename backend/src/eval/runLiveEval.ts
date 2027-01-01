import fs from 'node:fs';
import path from 'node:path';
import type { ConversationTurn } from '@cda/shared';
import { answerQuestion, clearAnswerCache } from '../pipeline/answerQuestion.js';

interface LiveCase {
  id?: string;
  question: string;
  history?: ConversationTurn[];
}

function loadCases(): LiveCase[] {
  const file =
    process.env.EVAL_LIVE_FILE ?? path.resolve(process.cwd(), 'eval-live-questions.json');
  if (!fs.existsSync(file)) {
    throw new Error(
      `Question file not found: ${file}. Set EVAL_LIVE_FILE to a JSON array of questions.`,
    );
  }
  const parsed = JSON.parse(fs.readFileSync(file, 'utf8')) as unknown;
  if (!Array.isArray(parsed)) throw new Error('The question file must be a JSON array.');
  return parsed.map((item, index) => {
    if (typeof item === 'string') return { id: `q${index + 1}`, question: item };
    if (typeof item === 'object' && item !== null && 'question' in item) {
      const record = item as LiveCase;
      const loaded: LiveCase = { id: record.id ?? `q${index + 1}`, question: record.question };
      if (record.history) loaded.history = record.history;
      return loaded;
    }
    throw new Error(`Question ${index + 1} is not a string or an object with a question.`);
  });
}

function hasProviderKey(): boolean {
  return Boolean(
    process.env.GROQ_API_KEY ||
    process.env.LLM_API_KEY ||
    process.env.GEMINI_API_KEY ||
    process.env.GOOGLE_API_KEY ||
    process.env.OPENROUTER_API_KEY ||
    process.env.XAI_API_KEY ||
    process.env.GROK_API_KEY,
  );
}

async function main(): Promise<void> {
  if (!hasProviderKey()) {
    console.log('eval:live needs a provider key in the environment. No questions were sent.');
    process.exitCode = 1;
    return;
  }
  const pauseMs = Number(process.env.EVAL_LIVE_PACE_MS ?? 15000);
  const cases = loadCases();
  const results = [];
  for (const item of cases) {
    clearAnswerCache();
    const started = Date.now();
    const { answer } = await answerQuestion(item.question, item.history ?? []);
    const row = {
      id: item.id,
      question: item.question,
      status: answer.status,
      provider: answer.providerLabel ?? null,
      answerText: answer.answerText,
      interpretedAs: answer.interpretedAs ?? null,
      elapsedMs: Date.now() - started,
    };
    results.push(row);
    console.log(JSON.stringify(row));
    if (pauseMs > 0) await new Promise((resolve) => setTimeout(resolve, pauseMs));
  }
  const out = process.env.EVAL_LIVE_OUT ?? path.resolve(process.cwd(), 'eval-live-results.json');
  fs.writeFileSync(out, JSON.stringify(results, null, 2));
  console.log(JSON.stringify({ wrote: out, total: results.length }));
}

void main();
