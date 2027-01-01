import { z } from 'zod';
import { config } from '../config.js';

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
  })
  .strict();
