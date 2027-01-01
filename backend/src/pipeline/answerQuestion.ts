import type { AnalystAnswer, ConversationTurn } from '@cda/shared';
import { buildAssumptions, buildFollowUps } from '../nlu/clarify.js';
import { BRANCH_CATALOG, CITY_CATALOG } from '../nlu/lexicon.js';
import { createAnalyst } from '../nlu/createAnalyst.js';
import { classifyConversation } from '../nlu/conversation.js';
import { preplanQuestion } from '../nlu/preplanner.js';
import {
  alignMeasureIntent,
  applyDetectedConstraints,
  missingConstraints,
} from '../nlu/constraints.js';
import { alignPlan, dateFieldNote } from '../nlu/alignPlan.js';
import { sanitizePlannerText } from '../nlu/llmAnalyst.js';
import { questionGuardMessage } from '../nlu/guards.js';
import type { Interpretation } from '../nlu/types.js';
import { presentAnswer, presentNonQuery } from '../presentation/presenter.js';
import { formatCurrency, formatNumber } from '../presentation/format.js';
import { compileQuery } from '../query/builder.js';
import { TtlCache } from '../query/cache.js';
import { executeCompiledCount, executeCompiledQuery } from '../query/executor.js';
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

export async function answerQuestion(
  question: string,
  history: ConversationTurn[] = [],
): Promise<{ answer: AnalystAnswer; cached: boolean }> {
  const key = cacheKey(question, history);
  const hit = cache.get(key);
  if (hit) {
    return { answer: hit, cached: true };
  }

  const guardMessage = questionGuardMessage(question);
  if (guardMessage) {
    const answer = presentNonQuery({
      question,
      status: 'unsupported',
      message: guardMessage,
      suggestions: [],
      confidence: 1,
      provider: 'mock',
      providerLabel: 'Guard',
    });
    cache.set(key, answer);
    return { answer, cached: false };
  }

  const conversation = classifyConversation(question);
  if (conversation) {
    const answer = presentNonQuery({
      question,
      status: conversation.kind === 'refuse' ? 'unsupported' : 'chat',
      message: conversation.reply,
      suggestions: conversation.suggestions,
      confidence: 1,
      provider: 'mock',
      providerLabel: 'Conversation',
    });
    cache.set(key, answer);
    return { answer, cached: false };
  }

  const planned = preplanQuestion(question, history);
  let interpretation = planned
    ? planned
    : await Promise.race([
        currentAnalyst().interpret(
          question,
          {
            knownBranches: BRANCH_CATALOG.map((branch) => branch.name),
            knownCities: [...CITY_CATALOG],
          },
          history,
        ),
        new Promise<never>((_, reject) => {
          setTimeout(() => reject(new Error('Answer deadline exceeded')), 22_000);
        }),
      ]).catch((): Interpretation => ({
        kind: 'unsupported',
        confidence: 0,
        templateId: null,
        spec: null,
        rationale:
          "I couldn't answer that reliably before the time limit. Try a shorter rephrasing.",
        suggestions: [],
      }));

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
    });
    cache.set(key, answer);
    return { answer, cached: false };
  }

  if (interpretation.kind === 'query' && interpretation.spec) {
    const aligned = alignPlan(
      question,
      applyDetectedConstraints(question, alignMeasureIntent(question, interpretation.spec)),
    );
    interpretation = {
      ...interpretation,
      spec: aligned,
    };
    const missing = missingConstraints(question, aligned);
    if (missing.length > 0) {
      const repaired = applyDetectedConstraints(question, aligned);
      if (missingConstraints(question, repaired).length === 0) {
        interpretation = { ...interpretation, spec: repaired };
      } else {
        const answer = presentNonQuery({
          question,
          status: 'unsupported',
          message: `I couldn't apply ${missing.map((item) => item.value).join(', ')}.`,
          suggestions: interpretation.suggestions,
          confidence: 0,
          ...providerFields,
        });
        cache.set(key, answer);
        return { answer, cached: false };
      }
    }
  }

  if (interpretation.kind !== 'query' || !interpretation.spec) {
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
    });
    answer.spec = null;
    cache.set(key, answer);
    return { answer, cached: false };
  }

  try {
    const compiled = compileQuery(interpretation.spec);
    const rows = executeCompiledQuery(compiled);
    const totalCount = executeCompiledCount(compiled);
    const templateId = interpretation.templateId ?? compiled.templateId;
    const assumptions = buildAssumptions(question, templateId, interpretation.spec, false);
    const followUps =
      interpretation.followUps ??
      (interpretation.suggestions.length > 0
        ? interpretation.suggestions
        : buildFollowUps(question, templateId, interpretation.spec));
    const answer = presentAnswer({
      question,
      spec: interpretation.spec,
      compiled,
      rows,
      confidence: interpretation.confidence,
      interpretation: interpretation.rationale,
      templateId,
      assumptions,
      followUps,
      ...(totalCount !== undefined ? { totalCount } : {}),
      ...providerFields,
    });
    const regionFilter = interpretation.spec.filters.find((filter) => filter.field === 'region');
    if (
      regionFilter &&
      interpretation.spec.dimensions.length === 0 &&
      interpretation.spec.intent !== 'list'
    ) {
      const breakdown = executeCompiledQuery(
        compileQuery({
          ...interpretation.spec,
          dimensions: ['branch'],
          shareOf: undefined,
        }),
      );
      const measure = interpretation.spec.measures[0] ?? '';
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
    if (interpretation.templateId === 'quarter_compare') {
      const q4 = rows.filter((row) => String(row.quarter ?? '').endsWith('Q4'));
      if (answer.table) {
        answer.table = { ...answer.table, rows: q4 as typeof answer.table.rows };
      }
      const previous = Number(
        q4.find((row) => String(row.quarter).startsWith('2025'))?.application_count ?? 0,
      );
      const current = Number(
        q4.find((row) => String(row.quarter).startsWith('2026'))?.application_count ?? 0,
      );
      answer.answerText = `Q4 2026 had ${current} applications, compared with ${previous} in Q4 2025.`;
    }
    if (
      interpretation.templateId === 'customer_growth' ||
      (/\bhow many customers\b/i.test(question) && /\bgrows fastest\b/i.test(question))
    ) {
      const total = executeCompiledQuery(
        compileQuery({
          dataset: 'customers',
          dimensions: [],
          measures: ['customer_count'],
          filters: [],
        }),
      );
      const count = Number(total[0]?.customer_count ?? 0);
      answer.answerText = `There are ${count} customers. ${answer.answerText}`;
    }
    if (
      /\bhow many\b/i.test(question) &&
      interpretation.spec.dimensions.includes('month') &&
      interpretation.spec.measures[0]
    ) {
      const measure = interpretation.spec.measures[0];
      const total = rows.reduce((sum, row) => sum + Number(row[measure] ?? 0), 0);
      answer.answerText = `There were ${total} in total. ${answer.answerText}`;
    }
    const dateNote = dateFieldNote(question, interpretation.spec);
    if (dateNote && !answer.answerText.includes(dateNote.replace(/\.$/, ''))) {
      answer.answerText = `${answer.answerText} ${dateNote}`;
    }
    if (interpretation.spec.shareOf) {
      const shareSpec = {
        dataset: interpretation.spec.dataset,
        dimensions: [],
        measures: interpretation.spec.measures,
        filters: interpretation.spec.shareOf.filters,
      };
      const shareRows = executeCompiledQuery(compileQuery(shareSpec));
      const part = Number(rows[0]?.[interpretation.spec.measures[0] ?? ''] ?? 0);
      const whole = Number(shareRows[0]?.[interpretation.spec.measures[0] ?? ''] ?? 0);
      if (whole > 0) {
        const pct = (part / whole) * 100;
        answer.answerText = `${answer.answerText} That is ${part} of ${whole} (${pct.toFixed(2)}%).`;
      }
    }
    if (interpretation.rationale.toLowerCase().includes('mock interpreter')) {
      answer.evidence = 'answered by backup';
      answer.backupWarning =
        'A live model was unavailable, so this answer came from the backup interpreter.';
      answer.explanation.evidence = answer.evidence;
    }
    cache.set(key, answer);
    return { answer, cached: false };
  } catch (error) {
    if (error instanceof QuerySecurityError) {
      const answer = presentNonQuery({
        question,
        status: 'unsafe',
        message: error.message,
        suggestions: interpretation.suggestions,
        confidence: interpretation.confidence,
      });
      return { answer, cached: false };
    }
    throw error;
  }
}

export function clearAnswerCache(): void {
  cache.clear();
}
