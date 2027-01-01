import type { AnalystAnswer } from '@cda/shared';
import { buildAssumptions, buildFollowUps } from '../nlu/clarify.js';
import { BRANCH_CATALOG, CITY_CATALOG } from '../nlu/lexicon.js';
import { createAnalyst } from '../nlu/createAnalyst.js';
import { presentAnswer, presentNonQuery } from '../presentation/presenter.js';
import { compileQuery } from '../query/builder.js';
import { TtlCache } from '../query/cache.js';
import { executeCompiledQuery } from '../query/executor.js';
import { QuerySecurityError } from '../security/allowlist.js';

const analyst = createAnalyst();
const cache = new TtlCache<AnalystAnswer>();

function cacheKey(question: string): string {
  return question.trim().toLowerCase().replace(/\s+/g, ' ');
}

export async function answerQuestion(
  question: string,
): Promise<{ answer: AnalystAnswer; cached: boolean }> {
  const key = cacheKey(question);
  const hit = cache.get(key);
  if (hit) {
    return { answer: hit, cached: true };
  }

  const interpretation = await analyst.interpret(question, {
    knownBranches: BRANCH_CATALOG.map((branch) => branch.name),
    knownCities: [...CITY_CATALOG],
  });

  if (interpretation.kind === 'clarify') {
    const answer = presentNonQuery({
      question,
      status: 'clarify',
      message: interpretation.rationale,
      suggestions: interpretation.suggestions,
      confidence: interpretation.confidence,
      ...(interpretation.candidates ? { candidates: interpretation.candidates } : {}),
    });
    cache.set(key, answer);
    return { answer, cached: false };
  }

  if (interpretation.kind !== 'query' || !interpretation.spec) {
    const answer = presentNonQuery({
      question,
      status: interpretation.kind === 'unsafe' ? 'unsafe' : 'unsupported',
      message: interpretation.rationale,
      suggestions: interpretation.suggestions,
      confidence: interpretation.confidence,
    });
    cache.set(key, answer);
    return { answer, cached: false };
  }

  try {
    const compiled = compileQuery(interpretation.spec);
    const rows = executeCompiledQuery(compiled);
    const templateId = interpretation.templateId ?? compiled.templateId;
    const assumptions =
      interpretation.assumptions ??
      buildAssumptions(question, templateId, interpretation.spec, false);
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
    });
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
