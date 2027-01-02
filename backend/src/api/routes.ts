import { Router } from 'express';
import type { ApiSuccess, ConversationTurn, HealthPayload, SuggestionItem } from '@cda/shared';
import { EXAMPLE_QUESTIONS } from '@cda/shared';
import { config } from '../config.js';
import { databaseFileExists, getReadOnlyDb } from '../db/connection.js';
import { availableProviderNames, configuredProviderNames } from '../nlu/createAnalyst.js';
import { getLedgerEntry } from '../nlu/ledger.js';
import { readQualifications } from '../nlu/qualification.js';
import { listConfiguredModels, providerCatalog } from '../nlu/registry.js';
import { remainingQuota } from '../nlu/rotation.js';
import { answerQuestion } from '../pipeline/answerQuestion.js';
import { validateQuerySpec } from '../query/validateSpec.js';
import { requestIdOf } from './errors.js';
import { askBodySchema } from './validation.js';

export const apiRouter = Router();

function providerHealth() {
  const configured = listConfiguredModels();
  const qualifications = readQualifications();
  return providerCatalog().map((provider) => ({
    provider: provider.id,
    label: provider.label,
    keyEnv: provider.keyEnv,
    models: provider.models.map((model) => {
      const live = configured.find((item) => item.provider === provider.id && item.model === model);
      const entry = live ? getLedgerEntry(provider.id, model) : null;
      const qualification = qualifications.find(
        (item) => item.provider === provider.id && item.model === model,
      );
      return {
        model,
        enabled: Boolean(live),
        qualified: qualification?.qualified ?? false,
        remainingQuota: live ? remainingQuota(live) : 0,
        cooldownUntil: entry?.cooldownUntil ?? 0,
        lastError: entry?.lastError ?? null,
      };
    }),
  }));
}

apiRouter.get('/health', (_req, res) => {
  const ready = databaseFileExists();
  const payload: HealthPayload = {
    status: ready ? 'ok' : 'degraded',
    database: ready ? 'ready' : 'missing',
    aiProvider: config.aiProvider,
    aiProviders: configuredProviderNames(),
    availableProviders: availableProviderNames(),
    commit: config.commitSha,
  };
  const body: ApiSuccess<HealthPayload> = {
    success: true,
    data: payload,
    meta: { requestId: requestIdOf(res) },
  };
  res.status(ready ? 200 : 503).json(body);
});

apiRouter.get('/health/providers', (_req, res) => {
  res.json({
    success: true,
    data: providerHealth(),
    meta: { requestId: requestIdOf(res) },
  });
});

apiRouter.get('/version', (_req, res) => {
  res.json({
    success: true,
    data: { commit: config.commitSha },
    meta: { requestId: requestIdOf(res) },
  });
});

apiRouter.get('/suggestions', (_req, res) => {
  const body: ApiSuccess<SuggestionItem[]> = {
    success: true,
    data: EXAMPLE_QUESTIONS,
    meta: { requestId: requestIdOf(res) },
  };
  res.json(body);
});

apiRouter.get('/overview', (_req, res, next) => {
  try {
    const db = getReadOnlyDb();
    const overview = db
      .prepare(
        `SELECT
          (SELECT COUNT(*) FROM branches) AS branches,
          (SELECT COUNT(*) FROM customers) AS customers,
          (SELECT COUNT(*) FROM onboarding_applications) AS applications,
          (SELECT COUNT(*) FROM transactions) AS transactions`,
      )
      .get() as {
      branches: number;
      customers: number;
      applications: number;
      transactions: number;
    };
    const body: ApiSuccess<typeof overview> = {
      success: true,
      data: overview,
      meta: { requestId: requestIdOf(res) },
    };
    res.json(body);
  } catch (error) {
    next(error);
  }
});

apiRouter.post('/ask', async (req, res, next) => {
  try {
    const { question, history } = askBodySchema.parse(req.body);
    const turns: ConversationTurn[] = (history ?? []).map((turn) => {
      const mapped: ConversationTurn = { question: turn.question };
      if (turn.answerText) mapped.answerText = turn.answerText;
      if (turn.spec && typeof turn.spec === 'object') mapped.spec = validateQuerySpec(turn.spec);
      if (turn.context && typeof turn.context === 'object') {
        mapped.context = turn.context as NonNullable<ConversationTurn['context']>;
      }
      if (Array.isArray(turn.resultRows)) mapped.resultRows = turn.resultRows;
      return mapped;
    });
    const { answer, cached } = await answerQuestion(question, turns);
    const body: ApiSuccess<typeof answer> = {
      success: true,
      data: answer,
      meta: { requestId: requestIdOf(res), cached },
    };
    res.json(body);
  } catch (error) {
    next(error);
  }
});
