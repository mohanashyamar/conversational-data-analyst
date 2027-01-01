import { z } from 'zod';
import { config } from '../config.js';

const historyTurnSchema = z
  .object({
    question: z.string().trim().min(1).max(config.maxQuestionLength),
    answerText: z.string().max(2_000).optional(),
    spec: z.unknown().optional(),
    context: z.unknown().optional(),
    resultRows: z
      .array(z.record(z.string(), z.union([z.string(), z.number(), z.null()])))
      .max(10)
      .optional(),
  })
  .strict();

export const askBodySchema = z
  .object({
    question: z
      .string({ error: 'question is required' })
      .trim()
      .min(1, 'Please enter a question.')
      .max(
        config.maxQuestionLength,
        `Questions must be ${config.maxQuestionLength} characters or fewer.`,
      ),
    history: z.array(historyTurnSchema).max(8).optional(),
  })
  .strict();
