import type { NextFunction, Request, Response } from 'express';
import { ZodError } from 'zod';
import type { ApiFailure } from '@cda/shared';
import { DatabaseUnavailableError } from '../db/connection.js';
import { logger } from '../logger.js';
import { QuerySecurityError } from '../security/allowlist.js';

export class HttpError extends Error {
  constructor(
    readonly status: number,
    readonly code: string,
    message: string,
    readonly details?: unknown,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export function requestIdOf(res: Response): string {
  const value = res.locals.requestId;
  return typeof value === 'string' ? value : 'unknown';
}

export function sendFailure(
  res: Response,
  status: number,
  code: string,
  message: string,
  details?: unknown,
): void {
  const body: ApiFailure = {
    success: false,
    error: details === undefined ? { code, message } : { code, message, details },
    meta: { requestId: requestIdOf(res) },
  };
  res.status(status).json(body);
}

function isBodyParserError(err: unknown, type: string): boolean {
  return (
    typeof err === 'object' &&
    err !== null &&
    'type' in err &&
    (err as { type?: unknown }).type === type
  );
}

export function errorHandler(
  err: unknown,
  _req: Request,
  res: Response,
  _next: NextFunction,
): void {
  if (err instanceof ZodError) {
    sendFailure(res, 400, 'VALIDATION_ERROR', 'The request payload is invalid.', err.flatten());
    return;
  }
  if (err instanceof HttpError) {
    sendFailure(res, err.status, err.code, err.message, err.details);
    return;
  }
  if (err instanceof QuerySecurityError) {
    sendFailure(res, 400, err.code, err.message);
    return;
  }
  if (err instanceof DatabaseUnavailableError) {
    sendFailure(res, 503, err.code, err.message);
    return;
  }
  if (isBodyParserError(err, 'entity.parse.failed')) {
    sendFailure(res, 400, 'VALIDATION_ERROR', 'The request body must be valid JSON.');
    return;
  }
  if (isBodyParserError(err, 'entity.too.large')) {
    sendFailure(res, 413, 'PAYLOAD_TOO_LARGE', 'The request body is too large.');
    return;
  }

  logger.error('unhandled_error', {
    requestId: requestIdOf(res),
    error: err instanceof Error ? err.message : 'unknown',
  });
  sendFailure(res, 500, 'INTERNAL_ERROR', 'Something went wrong while answering the question.');
}
