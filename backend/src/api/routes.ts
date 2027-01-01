import { Router } from 'express';
import type { ApiSuccess, HealthPayload, SuggestionItem } from '@cda/shared';
import { EXAMPLE_QUESTIONS } from '@cda/shared';
import { config } from '../config.js';
import { databaseFileExists } from '../db/connection.js';
import { answerQuestion } from '../pipeline/answerQuestion.js';
import { requestIdOf } from './errors.js';
import { askBodySchema } from './validation.js';

export const apiRouter = Router();

apiRouter.get('/health', (_req, res) => {
  const ready = databaseFileExists();
  const payload: HealthPayload = {
    status: ready ? 'ok' : 'degraded',
    database: ready ? 'ready' : 'missing',
    aiProvider: config.aiProvider,
  };
  const body: ApiSuccess<HealthPayload> = {
    success: true,
    data: payload,
    meta: { requestId: requestIdOf(res) },
  };
  res.status(ready ? 200 : 503).json(body);
});

apiRouter.get('/suggestions', (_req, res) => {
  const body: ApiSuccess<SuggestionItem[]> = {
    success: true,
    data: EXAMPLE_QUESTIONS,
    meta: { requestId: requestIdOf(res) },
  };
  res.json(body);
});

apiRouter.post('/ask', async (req, res, next) => {
  try {
    const { question } = askBodySchema.parse(req.body);
    const { answer, cached } = await answerQuestion(question);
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
