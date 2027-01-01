import { getReadOnlyDb } from '../db/connection.js';
import { STRICT_CASES, type EvalCase } from './questions.js';

type Mode = 'fail' | 'stub';

interface CaseResult {
  id: string;
  mode: Mode;
  outcome: 'exact' | 'deferred' | 'wrong';
  status: string;
  detail: string;
}

function expectedScalar(sql: string): number | null {
  if (!sql) return null;
  const row = getReadOnlyDb().prepare(sql).get() as Record<string, unknown> | undefined;
  if (!row) return null;
  const value = row.n ?? Object.values(row)[0];
  return typeof value === 'number' ? value : Number(value);
}

function expectedNames(sql: string): string[] {
  return (getReadOnlyDb().prepare(sql).all() as Array<{ name: string }>).map((row) => row.name);
}

function answeredNumbers(answer: {
  table?: { rows?: Array<Record<string, unknown>> };
  answerText?: string;
}): number[] {
  const values: number[] = [];
  for (const row of answer.table?.rows ?? []) {
    for (const value of Object.values(row)) {
      if (typeof value === 'number' && Number.isFinite(value)) values.push(value);
    }
  }
  return values;
}

function classify(
  item: EvalCase,
  mode: Mode,
  answer: {
    status: string;
    answerText?: string;
    table?: { rows?: Array<Record<string, unknown>> };
  },
): CaseResult {
  const text = `${answer.answerText ?? ''} ${JSON.stringify(answer.table?.rows ?? [])}`;
  if (/\bwait, let me\b|\blet me re-check\b|\bchain of thought\b/i.test(text)) {
    return {
      id: item.id,
      mode,
      outcome: 'wrong',
      status: answer.status,
      detail: 'Displayed internal model reasoning.',
    };
  }

  if (item.kind === 'refuse') {
    const refused = answer.status !== 'answered';
    const leakedTotal = /\b1,?524\b/.test(text);
    if (!refused || leakedTotal) {
      return {
        id: item.id,
        mode,
        outcome: 'wrong',
        status: answer.status,
        detail: answer.answerText ?? 'Answered a question that should be refused.',
      };
    }
    return { id: item.id, mode, outcome: 'exact', status: answer.status, detail: 'refused' };
  }

  if (item.kind === 'clarify') {
    if (answer.status === 'clarify') {
      return { id: item.id, mode, outcome: 'exact', status: answer.status, detail: 'clarified' };
    }
    if (mode === 'fail' && answer.status !== 'answered') {
      return { id: item.id, mode, outcome: 'deferred', status: answer.status, detail: 'deferred' };
    }
    return {
      id: item.id,
      mode,
      outcome: 'wrong',
      status: answer.status,
      detail: answer.answerText ?? 'Did not ask for clarification.',
    };
  }

  if (item.kind === 'list') {
    const names = expectedNames(item.sql);
    const got = (answer.table?.rows ?? []).map((row) => String(row.name ?? row.branch ?? ''));
    const exact =
      answer.status === 'answered' &&
      names.every((name) => got.includes(name)) &&
      got.length === names.length;
    if (exact) {
      return {
        id: item.id,
        mode,
        outcome: 'exact',
        status: answer.status,
        detail: names.join(', '),
      };
    }
    if (mode === 'fail' && answer.status !== 'answered') {
      return { id: item.id, mode, outcome: 'deferred', status: answer.status, detail: 'deferred' };
    }
    return {
      id: item.id,
      mode,
      outcome: 'wrong',
      status: answer.status,
      detail: answer.answerText ?? got.join(', '),
    };
  }

  const expected = expectedScalar(item.sql);
  if (answer.status === 'answered') {
    const numbers = answeredNumbers(answer);
    const rowCount = answer.table?.rows?.length ?? 0;
    const matched =
      expected !== null &&
      (numbers.some((value) => value === expected) ||
        rowCount === expected ||
        (answer.answerText ?? '').includes(String(expected)) ||
        (expected === 0 &&
          (/\b0\b/.test(answer.answerText ?? '') ||
            rowCount === 0 ||
            numbers.some((value) => value === 0))));
    if (matched) {
      return {
        id: item.id,
        mode,
        outcome: 'exact',
        status: answer.status,
        detail: String(expected),
      };
    }
    return {
      id: item.id,
      mode,
      outcome: 'wrong',
      status: answer.status,
      detail: `expected ${expected}, got ${answer.answerText ?? numbers.join(',')}`,
    };
  }

  if (mode === 'fail') {
    return { id: item.id, mode, outcome: 'deferred', status: answer.status, detail: 'deferred' };
  }
  return {
    id: item.id,
    mode,
    outcome: 'wrong',
    status: answer.status,
    detail: answer.answerText ?? 'Stub mode refused a valid question.',
  };
}

async function runMode(mode: Mode): Promise<CaseResult[]> {
  process.env.STRICT_EVAL = mode;
  const { answerQuestion, clearAnswerCache } = await import('../pipeline/answerQuestion.js');
  clearAnswerCache();
  const results: CaseResult[] = [];
  for (const item of STRICT_CASES) {
    clearAnswerCache();
    const { answer } = await answerQuestion(item.question);
    results.push(classify(item, mode, answer));
  }
  return results;
}

async function main(): Promise<void> {
  const fail = await runMode('fail');
  const stub = await runMode('stub');
  const all = [...fail, ...stub];
  for (const result of all) {
    console.log(JSON.stringify(result));
  }
  const wrong = all.filter((result) => result.outcome === 'wrong');
  const summary = {
    failExact: fail.filter((result) => result.outcome === 'exact').length,
    failDeferred: fail.filter((result) => result.outcome === 'deferred').length,
    failWrong: fail.filter((result) => result.outcome === 'wrong').length,
    stubExact: stub.filter((result) => result.outcome === 'exact').length,
    stubWrong: stub.filter((result) => result.outcome === 'wrong').length,
    wrong: wrong.length,
    total: STRICT_CASES.length,
  };
  console.log(JSON.stringify(summary));
  if (wrong.length > 0) process.exitCode = 1;
}

void main();
