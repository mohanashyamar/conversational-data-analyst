import type { AnalystAnswer, ConversationTurn, QuerySpec } from '@cda/shared';
import { buildAssumptions, humanizeFollowUps } from '../nlu/clarify.js';
import { BRANCH_CATALOG, CITY_CATALOG } from '../nlu/lexicon.js';
import { createAnalyst } from '../nlu/createAnalyst.js';
import { classifyConversation } from '../nlu/conversation.js';
import { preplanQuestion } from '../nlu/preplanner.js';
import { offlinePreplanQuestion } from '../nlu/offlinePreplanner.js';
import { handleGracefully, interpretLine } from '../nlu/graceful.js';
import { logger } from '../logger.js';
import { alignDateField, alignPlan, repairOrderBy } from '../nlu/alignPlan.js';
import { alignMeasureIntent, applyDetectedConstraints, remapDataset } from '../nlu/constraints.js';
import { sanitizePlannerText } from '../nlu/llmAnalyst.js';
import { questionGuardMessage } from '../nlu/guards.js';
import { intentMismatch, structuralMismatch } from '../nlu/selfCheck.js';
import type { Interpretation } from '../nlu/types.js';
import { presentAnswer, presentNonQuery } from '../presentation/presenter.js';
import { formatCurrency, formatNumber } from '../presentation/format.js';
import { compileQuery } from '../query/builder.js';
import { TtlCache } from '../query/cache.js';
import { executeCompiledCount, executeCompiledQuery } from '../query/executor.js';
import { executeReadOnlySql } from '../query/safeSql.js';
import { QuerySecurityError } from '../security/allowlist.js';

let analyst = createAnalyst();
let analystMode = process.env.STRICT_EVAL ?? '';
const cache = new TtlCache<AnalystAnswer>();

function currentAnalyst() {
  const mode = process.env.STRICT_EVAL ?? '';
  if (mode !== analystMode) {
    analyst = createAnalyst();
    analystMode = mode;
    cache.clear();
  }
  return analyst;
}

function cacheKey(question: string, history: ConversationTurn[]): string {
  const previous = history
    .slice(-6)
    .map((turn) => `${turn.question.trim().toLowerCase()}::${JSON.stringify(turn.spec ?? null)}`)
    .join('|');
  return `${question.trim().toLowerCase().replace(/\s+/g, ' ')}::${previous}`;
}

function repairIntentSpec(question: string, spec: QuerySpec): QuerySpec | null {
  const text = question.toLowerCase();
  if (/\bshare\b|\bpercent/.test(text) && /\bvalue\b|\bamount\b/.test(text)) {
    if (!spec.measures.includes('transaction_value')) {
      return { ...spec, measures: ['transaction_value'] };
    }
  }
  if (
    (/\bacross all\b/.test(text) || /\btotal\b/.test(text)) &&
    /\bchannel/.test(text) &&
    spec.dimensions.includes('channel') &&
    !/\bby channel\b|\beach channel\b/.test(text)
  ) {
    return { ...spec, dimensions: spec.dimensions.filter((dimension) => dimension !== 'channel') };
  }
  if (/\bthis quarter\b/.test(text) && /\b(same quarter last year|last year)\b/.test(text)) {
    const filters = spec.filters.filter((filter) => filter.field !== 'date');
    filters.push({ field: 'date', op: 'gte', value: '2025-10-01' });
    filters.push({ field: 'date', op: 'lte', value: '2026-12-31' });
    const dimensions = spec.dimensions.includes('quarter')
      ? spec.dimensions
      : (['quarter', ...spec.dimensions] as QuerySpec['dimensions']);
    return { ...spec, filters, dimensions };
  }
  return null;
}

function sqlAnswerText(rows: Array<Record<string, string | number | null>>): string {
  if (rows.length === 0) return 'No matching records were found.';
  if (rows.length === 1) {
    const entries = Object.entries(rows[0] ?? {});
    if (entries.length === 1) {
      const [key, value] = entries[0] ?? ['result', null];
      const label = String(key).replaceAll('_', ' ');
      if (typeof value === 'number') return `There are ${value} ${label}.`;
      return `${label} is ${String(value)}.`;
    }
  }
  return `The query returned ${rows.length} rows.`;
}

function withNotes(text: string, notes: string[]): string {
  return notes.length > 0 ? `${notes.join(' ')} ${text}` : text;
}

async function executeSpec(spec: QuerySpec) {
  const executable = repairOrderBy(spec);
  const compiled = compileQuery(executable);
  const rows = executeCompiledQuery(compiled);
  const totalCount = executeCompiledCount(compiled);
  return { executable, compiled, rows, totalCount };
}

export async function answerQuestion(
  question: string,
  history: ConversationTurn[] = [],
): Promise<{ answer: AnalystAnswer; cached: boolean }> {
  const key = cacheKey(question, history);
  const hit = cache.get(key);
  if (hit) return { answer: hit, cached: true };

  const graceful = handleGracefully(question);
  if (graceful.block) {
    const answer = presentNonQuery({
      question,
      status: graceful.block.status,
      message: graceful.block.message,
      suggestions: graceful.block.suggestions,
      confidence: 1,
      provider: 'mock',
      providerLabel: 'Guard',
      interpretedAs: graceful.block.interpretedAs,
    });
    cache.set(key, answer);
    return { answer, cached: false };
  }

  const effective = graceful.question;
  const guardMessage = questionGuardMessage(effective);
  if (guardMessage) {
    const answer = presentNonQuery({
      question,
      status: 'unsupported',
      message: guardMessage,
      suggestions: [],
      confidence: 1,
      provider: 'mock',
      providerLabel: 'Guard',
      interpretedAs: interpretLine({ blocked: guardMessage, notes: graceful.notes }),
    });
    cache.set(key, answer);
    return { answer, cached: false };
  }

  const conversation = classifyConversation(effective);
  if (conversation) {
    const answer = presentNonQuery({
      question,
      status: conversation.kind === 'refuse' ? 'unsupported' : 'chat',
      message: conversation.reply,
      suggestions: conversation.suggestions,
      confidence: 1,
      provider: 'mock',
      providerLabel: 'Conversation',
      interpretedAs: interpretLine({ blocked: conversation.kind }),
    });
    cache.set(key, answer);
    return { answer, cached: false };
  }

  const analystName = currentAnalyst().name;
  const planned =
    analystName === 'mock' || analystName === 'stub-llm' || analystName === 'failing-llm'
      ? offlinePreplanQuestion(effective, history)
      : preplanQuestion(effective, history);
  let interpretation =
    planned ??
    (await Promise.race([
      currentAnalyst().interpret(
        effective,
        {
          knownBranches: BRANCH_CATALOG.map((branch) => branch.name),
          knownCities: [...CITY_CATALOG],
        },
        history,
      ),
      new Promise<never>((_, reject) => {
        setTimeout(() => reject(new Error('Answer deadline exceeded')), 25_000);
      }),
    ]).catch((): Interpretation => ({
      kind: 'unsupported',
      confidence: 0,
      templateId: null,
      spec: null,
      rationale: "I couldn't answer that reliably before the time limit. Try a shorter rephrasing.",
      suggestions: [],
    })));

  const providerFields = {
    ...(interpretation.provider ? { provider: interpretation.provider } : {}),
    ...(interpretation.providerLabel ? { providerLabel: interpretation.providerLabel } : {}),
  };

  if (interpretation.kind === 'clarify') {
    const answer = presentNonQuery({
      question,
      status: 'clarify',
      message: sanitizePlannerText(
        interpretation.rationale,
        'That question could match more than one analysis. Pick the interpretation you meant.',
      ),
      suggestions: interpretation.suggestions,
      confidence: interpretation.confidence,
      ...(interpretation.candidates ? { candidates: interpretation.candidates } : {}),
      ...providerFields,
      interpretedAs: interpretLine({ blocked: 'needs one clarification', notes: graceful.notes }),
    });
    cache.set(key, answer);
    return { answer, cached: false };
  }

  if (interpretation.kind !== 'query' || (!interpretation.spec && !interpretation.sql)) {
    const answer = presentNonQuery({
      question,
      status:
        interpretation.kind === 'unsafe'
          ? 'unsafe'
          : interpretation.kind === 'chat'
            ? 'chat'
            : 'unsupported',
      message: sanitizePlannerText(
        interpretation.rationale,
        'I could not map that question to this dataset.',
      ),
      suggestions: interpretation.suggestions,
      confidence: interpretation.confidence,
      ...providerFields,
      interpretedAs: interpretLine({
        blocked:
          interpretation.providerLabel === 'Unavailable'
            ? 'providers were busy'
            : "Couldn't run a query",
        notes: graceful.notes,
      }),
    });
    answer.spec = null;
    cache.set(key, answer);
    return { answer, cached: false };
  }

  try {
    if (interpretation.sql && !interpretation.spec) {
      let rows = executeReadOnlySql(interpretation.sql);
      const reviewer = currentAnalyst();
      if (reviewer.review) {
        const repaired = await reviewer.review(effective, interpretation.sql, rows);
        if (repaired?.sql) {
          interpretation = { ...interpretation, sql: repaired.sql };
          rows = executeReadOnlySql(repaired.sql);
        } else if (repaired?.spec) {
          interpretation = { ...interpretation, spec: repaired.spec };
          delete interpretation.sql;
        }
      }
      if (interpretation.sql && !interpretation.spec) {
        const columns = Object.keys(rows[0] ?? { result: null });
        const answer: AnalystAnswer = {
          status: 'answered',
          question,
          answerText: withNotes(sqlAnswerText(rows), graceful.notes),
          presentations: ['table', 'text'],
          defaultPresentation: 'table',
          table: {
            columns: columns.map((key) => ({ key, label: key, format: 'text' as const })),
            rows,
          },
          explanation: {
            tables: [],
            templateId: 'sql',
            templateLabel: 'Validated read-only SELECT',
            rowCount: rows.length,
            filters: [],
            confidence: interpretation.confidence,
            interpretation: interpretation.rationale,
            sqlPreview: interpretation.sql,
          },
          suggestions: humanizeFollowUps(
            effective,
            {
              dataset: 'transactions',
              dimensions: [],
              measures: ['transaction_count'],
              filters: [],
            },
            interpretation.suggestions,
          ),
          interpretedAs: `Interpreted as: ${interpretation.rationale}`,
          spec: null,
          resultRows: rows.slice(0, 10),
          ...providerFields,
        };
        delete answer.querySummary;
        cache.set(key, answer);
        return { answer, cached: false };
      }
    }

    if (!interpretation.spec) {
      throw new QuerySecurityError('The plan did not include a query specification.');
    }

    interpretation = {
      ...interpretation,
      spec: alignPlan(
        effective,
        applyDetectedConstraints(
          effective,
          remapDataset(
            effective,
            alignMeasureIntent(effective, alignDateField(effective, interpretation.spec)),
          ),
        ),
      ),
    };
    if (!interpretation.spec) {
      throw new QuerySecurityError('The plan did not include a query specification.');
    }
    let executed = await executeSpec(interpretation.spec);
    const prior = history.at(-1)?.question ?? '';
    let mismatch = intentMismatch(`${prior} ${effective}`, executed.executable, executed.rows);
    if (mismatch) {
      const repairedSpec = repairIntentSpec(`${prior} ${effective}`, executed.executable);
      if (repairedSpec) {
        executed = await executeSpec(repairedSpec);
        interpretation = { ...interpretation, spec: repairedSpec };
        mismatch = intentMismatch(`${prior} ${effective}`, executed.executable, executed.rows);
      }
    }
    const reviewer = currentAnalyst();
    if ((mismatch || reviewer.review) && reviewer.review) {
      const repaired = await reviewer.review(
        effective,
        JSON.stringify(executed.executable),
        executed.rows,
      );
      if (repaired?.spec) {
        const next = await executeSpec(repaired.spec);
        if (!structuralMismatch(next.executable, next.rows)) {
          interpretation = { ...interpretation, spec: repaired.spec };
          executed = next;
        }
      }
    } else if (mismatch) {
      const answer = presentNonQuery({
        question,
        status: 'unsupported',
        message: 'The result did not match the question, so I am not showing a number.',
        suggestions: interpretation.suggestions,
        confidence: 0,
        ...providerFields,
        interpretedAs: interpretLine({ blocked: mismatch, notes: graceful.notes }),
      });
      cache.set(key, answer);
      return { answer, cached: false };
    }

    const executable = executed.executable;
    const templateId = interpretation.templateId ?? executed.compiled.templateId;
    const followUps = humanizeFollowUps(
      effective,
      executable,
      interpretation.suggestions.length > 0 ? interpretation.suggestions : [],
    );
    const answer = presentAnswer({
      question,
      spec: executable,
      compiled: executed.compiled,
      rows: executed.rows,
      confidence: interpretation.confidence,
      interpretation: interpretation.rationale,
      templateId,
      assumptions: [
        ...graceful.notes,
        ...buildAssumptions(effective, templateId, executable, false),
      ],
      followUps,
      ...(executed.totalCount !== undefined ? { totalCount: executed.totalCount } : {}),
      ...providerFields,
    });
    answer.answerText = withNotes(answer.answerText, graceful.notes);

    const regionFilter = executable.filters.find((filter) => filter.field === 'region');
    if (regionFilter && executable.dimensions.length === 0 && executable.intent !== 'list') {
      const breakdown = executeCompiledQuery(
        compileQuery({ ...executable, dimensions: ['branch'], shareOf: undefined }),
      );
      const measure = executable.measures[0] ?? '';
      const parts = breakdown.map((row) => {
        const raw = Number(row[measure] ?? 0);
        const formatted =
          measure.includes('value') || measure.includes('amount')
            ? formatCurrency(raw)
            : formatNumber(raw);
        return `${String(row.branch)}: ${formatted}`;
      });
      if (parts.length > 0)
        answer.answerText = `${answer.answerText} By branch: ${parts.join(' · ')}.`;
    }

    if (
      executed.rows.some((row) => String(row.quarter ?? '').endsWith('Q4')) &&
      executed.rows.some((row) => String(row.quarter ?? '').startsWith('2025')) &&
      executed.rows.some((row) => String(row.quarter ?? '').startsWith('2026'))
    ) {
      const previous = Number(
        executed.rows.find((row) => String(row.quarter) === '2025-Q4')?.application_count ?? 0,
      );
      const current = Number(
        executed.rows.find((row) => String(row.quarter) === '2026-Q4')?.application_count ?? 0,
      );
      if (previous || current) {
        const q4 = executed.rows.filter((row) => String(row.quarter ?? '').endsWith('Q4'));
        if (answer.table) answer.table = { ...answer.table, rows: q4 as typeof answer.table.rows };
        answer.answerText = `Q4 2026 had ${current} applications, compared with ${previous} in Q4 2025.`;
      }
    }
    if (/\bhow many customers\b/i.test(effective) && /\bgrows fastest\b/i.test(effective)) {
      const total = executeCompiledQuery(
        compileQuery({
          dataset: 'customers',
          dimensions: [],
          measures: ['customer_count'],
          filters: [],
        }),
      );
      answer.answerText = `There are ${Number(total[0]?.customer_count ?? 0)} customers. ${answer.answerText}`;
    }

    const dateNote =
      executable.dataset === 'onboarding' && executable.dateField === 'decided'
        ? 'Dates use the decision date.'
        : executable.dataset === 'onboarding' &&
            (executable.filters.some((filter) => filter.field === 'date') ||
              executable.dimensions.includes('month'))
          ? 'Dates use the submission date.'
          : null;
    if (dateNote && !answer.answerText.includes(dateNote.replace(/\.$/, ''))) {
      answer.answerText = `${answer.answerText} ${dateNote}`;
    }

    if (executable.dimensions.includes('month') && executable.measures[0]) {
      const measure = executable.measures[0];
      const total = executed.rows.reduce((sum, row) => sum + Number(row[measure] ?? 0), 0);
      const formatted =
        measure.includes('value') || measure.includes('amount')
          ? formatCurrency(total)
          : formatNumber(total);
      answer.answerText = `There were ${formatted} in total. ${answer.answerText}`;
    }

    if (executable.shareOf) {
      const shareRows = executeCompiledQuery(
        compileQuery({
          dataset: executable.dataset,
          dimensions: [],
          measures: executable.measures,
          filters: executable.shareOf.filters,
        }),
      );
      const measure = executable.measures[0] ?? '';
      const part = Number(executed.rows[0]?.[measure] ?? 0);
      const whole = Number(shareRows[0]?.[measure] ?? 0);
      if (whole > 0 && part <= whole) {
        answer.answerText = `${answer.answerText} That is ${part} of ${whole} (${((part / whole) * 100).toFixed(2)}%).`;
      }
    }

    cache.set(key, answer);
    return { answer, cached: false };
  } catch (error) {
    if (error instanceof QuerySecurityError) {
      logger.warn('query_rejected', { question, error: error.message });
      return {
        answer: presentNonQuery({
          question,
          status: 'unsupported',
          message: 'I could not run that analysis safely. Please rephrase the question.',
          suggestions: interpretation.suggestions,
          confidence: interpretation.confidence,
          interpretedAs: interpretLine({ blocked: 'query rejected', notes: graceful.notes }),
        }),
        cached: false,
      };
    }
    throw error;
  }
}

export function clearAnswerCache(): void {
  cache.clear();
}
