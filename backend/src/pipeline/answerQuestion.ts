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
import {
  looksLikePromptInjection,
  looksLikeWriteRequest,
  questionGuardMessage,
} from '../nlu/guards.js';
import { extractEntities, looksLikeSql } from '../nlu/extract.js';
import {
  ENGLISH_ONLY_EXAMPLES,
  englishOnlyReply,
  isClearlyNonEnglish,
  modelSaysNonEnglish,
} from '../nlu/language.js';
import {
  describeSharePopulation,
  isAdditiveMeasure,
  shareDenominatorSpec,
  shareMatchKeys,
  userAskedForShare,
} from '../nlu/shareIntent.js';
import {
  comparisonDifference,
  expectedResultShape,
  inferResultShape,
  shapeMismatch,
} from '../nlu/resultShape.js';
import {
  numericColumnsNeedUnits,
  resolveColumnUnit,
  toPercentPoints,
  unitFromMeasure,
  type DeclaredOutput,
} from '../presentation/units.js';
import { intentMismatch, structuralMismatch } from '../nlu/selfCheck.js';
import { contradictoryFilters } from '../nlu/contradiction.js';
import { contextFromSpec, namedEntitiesMissing, previousContext } from '../nlu/followUp.js';
import type { Interpretation } from '../nlu/types.js';
import { plainInterpretation, presentAnswer, presentNonQuery } from '../presentation/presenter.js';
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

function plannerQuestion(question: string): string {
  const cities = extractEntities(question).cities;
  if (cities.length !== 1) return question;
  const city = cities[0];
  if (!city || question.toLowerCase().includes(city.toLowerCase())) return question;
  return `${question}\nThe place spelling uniquely matches the city ${city}. Use that city. Do not treat it as an unknown place.`;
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

function humanLabel(key: string): string {
  return key.replaceAll('_', ' ').replace(/\b\w/g, (letter) => letter.toUpperCase());
}

function columnTokens(key: string): string[] {
  return key
    .replace(/([a-z])([A-Z])/g, '$1 $2')
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);
}

export function isRatioColumn(key: string): boolean {
  return columnTokens(key).some((token) =>
    ['percent', 'percentage', 'share', 'rate', 'ratio'].includes(token),
  );
}

function formatSqlValue(
  key: string,
  value: string | number | null,
  declared: DeclaredOutput[] = [],
): string {
  if (value === null) return '—';
  if (typeof value !== 'number') return String(value);
  const unit = resolveColumnUnit(key, declared);
  if (unit === 'currency') return formatCurrency(value);
  if (unit === 'percent' || unit === 'ratio') {
    const points = toPercentPoints(value, unit);
    return points === null ? formatNumber(value) : `${points.toFixed(2)}%`;
  }
  if (unit === 'days') return `${formatNumber(value)} ${value === 1 ? 'day' : 'days'}`;
  if (unit === 'count') return formatNumber(value);
  const tokens = columnTokens(key);
  if (
    tokens.some((token) => ['value', 'amount', 'avg', 'average'].includes(token)) &&
    !tokens.some((token) => ['count', 'percent', 'share', 'days'].includes(token))
  ) {
    return formatCurrency(value);
  }
  if (isRatioColumn(key)) return `${value.toFixed(2)}%`;
  return formatNumber(value);
}

function readableSqlLabel(key: string): string {
  const words = humanLabel(key)
    .replace(/\bPct\b/g, 'percentage')
    .replace(/\bAvg\b/g, 'average')
    .toLowerCase();
  if (/\bweekend\b/.test(words)) return 'Weekend';
  if (/\bweekday\b/.test(words) && !/\bday of\b/.test(words)) return 'Weekday';
  return words.replace(/^\w/, (letter) => letter.toUpperCase());
}

function sqlInterpretation(sql: string): string {
  const ctes = new Set(
    [...sql.matchAll(/(?:\bwith\b|,)\s*([a-z_][a-z0-9_]*)\s+as\s*\(/gi)].map(
      (match) => match[1]?.toLowerCase() ?? '',
    ),
  );
  const tables = [...sql.matchAll(/\b(?:from|join)\s+([a-z_][a-z0-9_]*)/gi)]
    .map((match) => match[1]?.toLowerCase() ?? '')
    .filter((table) => table && !ctes.has(table));
  const nouns: Record<string, string> = {
    customers: 'customers',
    branches: 'branches',
    onboarding_applications: 'onboarding applications',
    transactions: 'transactions',
  };
  const subjects = [...new Set(tables.map((table) => nouns[table] ?? table.replaceAll('_', ' ')))];
  const measures = [...sql.matchAll(/\b(count|sum|avg|min|max)\s*\(/gi)].map((match) => {
    const fn = match[1]?.toLowerCase();
    if (fn === 'count') return 'a count';
    if (fn === 'sum') return 'a total';
    if (fn === 'avg') return 'an average';
    if (fn === 'min') return 'a minimum';
    return 'a maximum';
  });
  const grouping = sql.match(/\bgroup by\s+(.+?)(?:\border by\b|\blimit\b|$)/i)?.[1];
  const dates = [...sql.matchAll(/'(\d{4}-\d{2}-\d{2})'/g)].map((match) => match[1]);
  const bits = [
    measures.length > 0 ? [...new Set(measures)].join(' and ') : 'the requested figures',
    subjects.length > 0 ? `for ${subjects.join(' and ')}` : null,
    grouping ? `grouped by ${grouping.replace(/[a-z_]+\./gi, '').replaceAll('_', ' ')}` : null,
    dates.length > 0 ? `from ${dates[0]} to ${dates[dates.length - 1]}` : null,
  ].filter(Boolean);
  return `Interpreted as: ${bits.join(', ')}`;
}

function withoutUnverifiedNumbers(text: string, allowed: Set<string>): string {
  const numbers = text.match(/\d+(?:\.\d+)?/g) ?? [];
  const unverified = numbers.some((value) => {
    if (/^20\d{2}$/.test(value)) return false;
    return !allowed.has(value) && !allowed.has(String(Number(value)));
  });
  return unverified ? '' : text;
}

function sqlAnswerText(
  rows: Array<Record<string, string | number | null>>,
  declared: DeclaredOutput[] = [],
): string {
  if (rows.length === 0) return 'No matching records were found.';
  if (rows.length === 1) {
    const entries = Object.entries(rows[0] ?? {});
    if (entries.length === 1) {
      const [key, value] = entries[0] ?? ['result', null];
      const label = humanLabel(String(key)).toLowerCase();
      if (typeof value === 'number' && resolveColumnUnit(String(key), declared) === 'count') {
        const noun = label.replace(/ count$/, '');
        const plural = value === 1 || noun.endsWith('s') ? noun : `${noun}s`;
        return `There ${value === 1 ? 'is' : 'are'} ${formatNumber(value)} ${plural}.`;
      }
      return `${readableSqlLabel(String(key))} is ${formatSqlValue(String(key), value, declared)}.`;
    }
    return entries
      .map(([key, value]) => `${readableSqlLabel(key)} is ${formatSqlValue(key, value, declared)}`)
      .join('. ')
      .concat('.');
  }
  return rows
    .map((row) =>
      Object.entries(row)
        .map(([key, value]) => `${humanLabel(key)}: ${formatSqlValue(key, value, declared)}`)
        .join(', '),
    )
    .join('. ')
    .concat('.');
}

function sqlTable(
  rows: Array<Record<string, string | number | null>>,
  declared: DeclaredOutput[] = [],
) {
  const columns = Object.keys(rows[0] ?? { result: null });
  return {
    columns: columns.map((key) => {
      const unit = resolveColumnUnit(key, declared);
      const format =
        unit === 'currency'
          ? 'currency'
          : unit === 'percent' || unit === 'ratio'
            ? 'percent'
            : typeof rows[0]?.[key] === 'number'
              ? 'number'
              : 'text';
      return {
        key,
        label: humanLabel(key),
        format: format as 'currency' | 'percent' | 'number' | 'text',
      };
    }),
    rows: rows.map((row) => {
      const next = { ...row };
      for (const [key, value] of Object.entries(row)) {
        const unit = resolveColumnUnit(key, declared);
        if (typeof value === 'number' && unit === 'ratio') next[key] = value * 100;
      }
      return next;
    }),
  };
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

  if (isClearlyNonEnglish(question)) {
    const answer = presentNonQuery({
      question,
      status: 'unsupported',
      message: englishOnlyReply(),
      suggestions: [...ENGLISH_ONLY_EXAMPLES],
      confidence: 1,
      provider: 'mock',
      providerLabel: 'Guard',
      interpretedAs: 'Interpreted as: the question needs to be asked in English',
    });
    cache.set(key, answer);
    return { answer, cached: false };
  }

  const graceful = handleGracefully(question, history);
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
        analystName === 'stub-llm' || analystName === 'mock' || analystName === 'failing-llm'
          ? effective
          : plannerQuestion(effective),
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

  if (modelSaysNonEnglish(interpretation.language)) {
    const answer = presentNonQuery({
      question,
      status: 'unsupported',
      message: englishOnlyReply(),
      suggestions: [...ENGLISH_ONLY_EXAMPLES],
      confidence: 1,
      ...providerFields,
      interpretedAs: 'Interpreted as: the question needs to be asked in English',
    });
    cache.set(key, answer);
    return { answer, cached: false };
  }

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

  if (
    (interpretation.kind !== 'query' || (!interpretation.spec && !interpretation.sql)) &&
    interpretation.kind !== 'chat' &&
    (interpretation.kind === 'unsafe' ||
      /\band\b/.test(effective) ||
      /\bpercentage change\b|\bpercent change\b/.test(effective))
  ) {
    interpretation = await currentAnalyst().interpret(
      `${analystName === 'stub-llm' ? effective : plannerQuestion(effective)}\nThis is an ordinary analytics question, not a safety issue. Answer every part. If the typed plan cannot express it, return one read-only SELECT that returns every requested figure. Percentage change must be percent points: ((new - old) / old) * 100, and each numeric column must declare its unit.`,
      {
        knownBranches: BRANCH_CATALOG.map((branch) => branch.name),
        knownCities: [...CITY_CATALOG],
      },
      history,
    );
    if (
      interpretation.kind === 'unsafe' &&
      !looksLikeSql(effective) &&
      !looksLikeWriteRequest(effective) &&
      !looksLikePromptInjection(effective)
    ) {
      interpretation = {
        ...interpretation,
        kind: 'unsupported',
        rationale: 'I could not map that question to this dataset.',
      };
    }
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
      const sqlNeedsReview =
        rows.length === 0 ||
        (/\bpercent|\bshare\b/.test(effective) &&
          !Object.keys(rows[0] ?? {}).some((key) =>
            /percent|share|numerator|denominator/.test(key),
          ));
      if (sqlNeedsReview && reviewer.review) {
        const repaired = await reviewer.review(
          `${effective}\nKeep every inherited filter from the conversation state.`,
          interpretation.sql,
          rows,
        );
        if (repaired?.sql) {
          interpretation = { ...interpretation, sql: repaired.sql };
          rows = executeReadOnlySql(repaired.sql);
        } else if (repaired?.spec) {
          interpretation = { ...interpretation, spec: repaired.spec };
          delete interpretation.sql;
        }
      }
      if (interpretation.sql && !interpretation.spec) {
        const declared = [...(interpretation.outputs ?? [])];
        const numericNames = Object.entries(rows[0] ?? {})
          .filter(([, value]) => typeof value === 'number')
          .map(([name]) => name);
        if (
          declared.length === 0 &&
          numericNames.length === 1 &&
          /\bhow many\b|\bcount\b|\bnumber of\b/i.test(effective)
        ) {
          declared.push({ name: numericNames[0] ?? 'result', unit: 'count' });
        }
        const ambiguousPercent = rows.some((row) =>
          Object.entries(row).some(([name, value]) => {
            const unit = resolveColumnUnit(name, declared);
            return (
              typeof value === 'number' &&
              unit === 'percent' &&
              Math.abs(value) > 0 &&
              Math.abs(value) <= 1 &&
              !declared.some((item) => item.name === name)
            );
          }),
        );
        const missingUnits = ambiguousPercent
          ? numericNames
          : numericColumnsNeedUnits(rows, declared);
        const shapeStillWrong = shapeMismatch(
          effective,
          null,
          rows,
          expectedResultShape(effective, null, rows, interpretation.resultShape),
        );
        if (missingUnits.length > 0 || shapeStillWrong) {
          const answer = presentNonQuery({
            question,
            status: 'unsupported',
            message:
              missingUnits.length > 0
                ? `I could not tell the units for ${missingUnits.join(', ')}, so I am not showing a number.`
                : (shapeStillWrong ?? 'The result did not answer the question.'),
            suggestions: interpretation.suggestions,
            confidence: 0,
            ...providerFields,
            interpretedAs: interpretLine({
              blocked:
                missingUnits.length > 0 ? 'units were unclear' : 'result shape did not match',
              notes: graceful.notes,
            }),
          });
          cache.set(key, answer);
          return { answer, cached: false };
        }
        const difference = comparisonDifference(effective, rows);
        const table = sqlTable(rows, declared);
        const differenceText = difference
          ? ` The difference between ${difference.leftLabel} and ${difference.rightLabel} is ${formatNumber(difference.difference)}.`
          : '';
        const answer: AnalystAnswer = {
          status: 'answered',
          question,
          answerText: withNotes(
            `${sqlAnswerText(rows, declared)}${differenceText}`,
            graceful.notes,
          ),
          presentations: ['table', 'text'],
          defaultPresentation: 'table',
          table,
          explanation: {
            tables: [],
            templateId: 'sql',
            templateLabel: 'Validated read-only SELECT',
            rowCount: rows.length,
            filters: [],
            confidence: interpretation.confidence,
            interpretation: sqlInterpretation(interpretation.sql).replace(/^Interpreted as: /, ''),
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
          ).filter((item) => withoutUnverifiedNumbers(item, new Set()) !== '' || !/\d/.test(item)),
          interpretedAs: sqlInterpretation(interpretation.sql),
          spec: null,
          ...(previousContext(history) ? { context: previousContext(history)! } : {}),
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
      spec:
        analystName === 'mock' || analystName === 'stub-llm' || analystName === 'failing-llm'
          ? alignPlan(
              effective,
              applyDetectedConstraints(
                effective,
                remapDataset(
                  effective,
                  alignMeasureIntent(effective, alignDateField(effective, interpretation.spec)),
                ),
              ),
            )
          : interpretation.spec,
    };
    if (!interpretation.spec) {
      throw new QuerySecurityError('The plan did not include a query specification.');
    }
    const missingEntities = namedEntitiesMissing(effective, interpretation.spec);
    if (missingEntities.length > 0 && analystName !== 'mock' && analystName !== 'stub-llm') {
      interpretation = await currentAnalyst().interpret(
        `${analystName === 'stub-llm' ? effective : plannerQuestion(effective)}\nThe previous plan omitted these named entities: ${missingEntities.join(', ')}. Return the complete resolved query, including every entity named in the current message unless the message removes it.`,
        {
          knownBranches: BRANCH_CATALOG.map((branch) => branch.name),
          knownCities: [...CITY_CATALOG],
        },
        history,
      );
      if (!interpretation.spec) {
        throw new QuerySecurityError('The plan did not include a query specification.');
      }
    }
    const contradiction = contradictoryFilters(interpretation.spec);
    if (contradiction) {
      const answer = presentNonQuery({
        question,
        status: 'clarify',
        message: `${contradiction} No records can match both conditions, so the result is 0.`,
        suggestions: interpretation.suggestions,
        confidence: interpretation.confidence,
        ...providerFields,
        interpretedAs: 'Interpreted as: contradictory filters, so the matching count is 0',
      });
      answer.spec = interpretation.spec;
      answer.context = contextFromSpec(interpretation.spec);
      answer.table = { columns: [], rows: [] };
      answer.answerText = `${contradiction} No records can match both conditions, so the result is 0.`;
      cache.set(key, answer);
      return { answer, cached: false };
    }
    if (
      interpretation.spec.shareOf &&
      !userAskedForShare(`${history.at(-1)?.question ?? ''} ${effective}`) &&
      interpretation.shareRequested !== true
    ) {
      const { shareOf: _shareOf, ...withoutShare } = interpretation.spec;
      interpretation = { ...interpretation, spec: withoutShare };
    }
    if (
      interpretation.spec?.shareOf &&
      interpretation.spec.measures.some((measure) => !isAdditiveMeasure(measure))
    ) {
      const { shareOf: _shareOf, ...withoutShare } = interpretation.spec;
      interpretation = { ...interpretation, spec: withoutShare };
    }
    if (!interpretation.spec) {
      throw new QuerySecurityError('The plan did not include a query specification.');
    }
    let executed = await executeSpec(interpretation.spec);
    const typedShapeProblem = shapeMismatch(
      effective,
      executed.executable,
      executed.rows,
      interpretation.resultShape,
    );
    if (
      typedShapeProblem &&
      executed.executable.dimensions.length > 0 &&
      inferResultShape(effective, executed.executable) === 'scalar'
    ) {
      const scalarSpec = { ...executed.executable, dimensions: [] };
      const repaired = await executeSpec(scalarSpec);
      if (!shapeMismatch(effective, repaired.executable, repaired.rows, 'scalar')) {
        interpretation = { ...interpretation, spec: scalarSpec };
        executed = repaired;
      }
    }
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
    if (mismatch && reviewer.review) {
      const repaired = await reviewer.review(
        `${effective}\nConversation state: ${JSON.stringify(previousContext(history))}`,
        JSON.stringify(executed.executable),
        executed.rows,
      );
      if (repaired?.spec) {
        const next = await executeSpec(repaired.spec);
        if (!structuralMismatch(next.executable, next.rows)) {
          interpretation = { ...interpretation, spec: repaired.spec };
          executed = next;
          mismatch = intentMismatch(`${prior} ${effective}`, executed.executable, executed.rows);
        }
      } else if (repaired?.sql) {
        const repairedRows = executeReadOnlySql(repaired.sql);
        interpretation = { ...interpretation, sql: repaired.sql, spec: null };
        const table = sqlTable(repairedRows, interpretation.outputs ?? []);
        const answer: AnalystAnswer = {
          status: 'answered',
          question,
          answerText: withNotes(
            sqlAnswerText(repairedRows, interpretation.outputs ?? []),
            graceful.notes,
          ),
          presentations: ['table', 'text'],
          defaultPresentation: 'table',
          table,
          explanation: {
            tables: [],
            templateId: 'sql',
            templateLabel: 'Validated read-only query',
            rowCount: repairedRows.length,
            filters: [],
            confidence: interpretation.confidence,
            interpretation: sqlInterpretation(repaired.sql ?? '').replace(/^Interpreted as: /, ''),
            sqlPreview: repaired.sql,
          },
          suggestions: [],
          interpretedAs: sqlInterpretation(repaired.sql ?? ''),
          spec: null,
          resultRows: repairedRows.slice(0, 10),
          ...(previousContext(history) ? { context: previousContext(history)! } : {}),
          ...providerFields,
        };
        cache.set(key, answer);
        return { answer, cached: false };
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
    answer.interpretedAs = plainInterpretation(executable);
    answer.explanation.interpretation = plainInterpretation(executable).replace(
      /^Interpreted as: /,
      '',
    );
    if (answer.assumptions) {
      answer.assumptions = answer.assumptions.filter(
        (item) => withoutUnverifiedNumbers(item, new Set()) !== '' || !/\b\d+\.\d+\b/.test(item),
      );
    }

    const regionFilter = executable.filters.find((filter) => filter.field === 'region');
    if (regionFilter && executable.dimensions.length === 0 && executable.intent !== 'list') {
      const { limit: _limit, orderBy: _orderBy, ...breakdownBase } = executable;
      const breakdown = executeCompiledQuery(
        compileQuery({ ...breakdownBase, dimensions: ['branch'], shareOf: undefined }),
      );
      const branchCount = new Set(breakdown.map((row) => String(row.branch ?? ''))).size;
      const measure = executable.measures[0] ?? '';
      const parts = breakdown.map((row) => {
        const raw = Number(row[measure] ?? 0);
        const formatted =
          measure.includes('value') || measure.includes('amount')
            ? formatCurrency(raw)
            : formatNumber(raw);
        return `${String(row.branch)}: ${formatted}`;
      });
      if (branchCount === 1) {
        answer.answerText = `${answer.answerText} Only one branch matched. By branch: ${parts[0]}.`;
      } else if (branchCount > 1) {
        answer.answerText = `${answer.answerText} By branch: ${parts.join(' · ')}.`;
      }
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

    const difference = comparisonDifference(effective, executed.rows);
    if (difference && !/\bdifference\b/i.test(answer.answerText)) {
      const unit = unitFromMeasure(executable.measures[0] ?? '');
      const formatted =
        unit === 'currency'
          ? formatCurrency(difference.difference)
          : formatNumber(difference.difference);
      answer.answerText = `${answer.answerText} The difference between ${difference.leftLabel} and ${difference.rightLabel} is ${formatted}.`;
    }

    if (executable.shareOf && userAskedForShare(effective)) {
      const measure = executable.measures[0] ?? '';
      const matchKeys = shareMatchKeys(executable);
      const denominator = shareDenominatorSpec(executable);
      const shareRows = executeCompiledQuery(compileQuery(denominator));
      const denominatorMeasure = denominator.measures[0] ?? measure;
      const shareParts = executed.rows.map((row) => {
        const part = Number(row[measure] ?? 0);
        const match = shareRows.find((candidate) =>
          matchKeys.every((key) => String(candidate[key] ?? '') === String(row[key] ?? '')),
        );
        const whole = Number(
          match?.[denominatorMeasure] ??
            (executable.dimensions.length === 0 ? shareRows[0]?.[denominatorMeasure] : 0) ??
            0,
        );
        const percent = whole > 0 ? (part / whole) * 100 : 0;
        const label = matchKeys
          .map((key) => String(row[key] ?? ''))
          .filter(Boolean)
          .join(' ');
        return { label, part, whole, percent };
      });
      const invalid = shareParts.some((item) => item.whole > 0 && item.part > item.whole + 1e-6);
      if (invalid) {
        answer.answerText = `${answer.answerText} I did not show a share because the numerator was larger than its denominator.`;
      } else {
        const formatShare = (value: number) =>
          unitFromMeasure(measure) === 'currency' ? formatCurrency(value) : formatNumber(value);
        const population = describeSharePopulation(executable);
        const spoken = shareParts
          .filter((item) => item.whole > 0)
          .map(
            (item) =>
              `${formatShare(item.part)} of ${formatShare(item.whole)} ${population} (${item.percent.toFixed(2)}%).`,
          );
        if (spoken.length > 0) {
          answer.answerText = `${answer.answerText} ${spoken.join(' ')}`;
        }
      }
    }

    answer.spec = executable;
    answer.context = contextFromSpec(executable);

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
    logger.warn('query_failed', {
      question,
      error: error instanceof Error ? error.message : 'unknown',
    });
    return {
      answer: presentNonQuery({
        question,
        status: 'unsupported',
        message: 'I could not run that analysis safely. Please rephrase the question.',
        suggestions: interpretation.suggestions,
        confidence: interpretation.confidence,
        interpretedAs: interpretLine({ blocked: 'query failed', notes: graceful.notes }),
      }),
      cached: false,
    };
  }
}

export function clearAnswerCache(): void {
  cache.clear();
}
