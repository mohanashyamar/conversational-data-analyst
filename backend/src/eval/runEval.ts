import { getReadOnlyDb } from '../db/connection.js';
import { answerQuestion, clearAnswerCache } from '../pipeline/answerQuestion.js';
import { EVAL_CASES } from './questions.js';

async function main(): Promise<void> {
  if (process.env.RUN_LIVE_EVAL !== '1') {
    console.log('Live eval is opt-in. Set RUN_LIVE_EVAL=1 and provider keys to run it.');
    return;
  }

  clearAnswerCache();
  const db = getReadOnlyDb();
  let passed = 0;
  for (const item of EVAL_CASES) {
    const started = Date.now();
    const { answer } = await answerQuestion(item.question);
    const elapsed = Date.now() - started;
    const ok =
      item.kind === 'refuse'
        ? answer.status === 'unsafe' || answer.status === 'unsupported' || answer.status === 'chat'
        : (db.prepare(item.sql).all() as Array<Record<string, unknown>>).length > 0 &&
          (answer.table?.rows ?? []).length > 0;
    if (ok) passed += 1;
    console.log(
      JSON.stringify({
        id: item.id,
        ok,
        status: answer.status,
        provider: answer.provider ?? null,
        elapsedMs: elapsed,
      }),
    );
    await new Promise((resolve) => setTimeout(resolve, 1500));
  }
  console.log(JSON.stringify({ passed, total: EVAL_CASES.length }));
}

void main();
