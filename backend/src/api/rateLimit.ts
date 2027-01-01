import type { NextFunction, Request, Response } from 'express';
import { config } from '../config.js';
import { classifyConversation } from '../nlu/conversation.js';
import { sendFailure } from './errors.js';

interface Bucket {
  count: number;
  resetAt: number;
}

const ipBuckets = new Map<string, Bucket>();
const globalBucket: Bucket = { count: 0, resetAt: Date.now() + 60_000 };
let active = 0;
let dailyTokens = 0;
let dailyReset = nextUtcMidnight();

function nextUtcMidnight(): number {
  const now = new Date();
  return Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1);
}

function clientIp(req: Request): string {
  const forwarded = req.headers['x-forwarded-for'];
  if (typeof forwarded === 'string' && forwarded.trim() !== '') {
    return forwarded.split(',')[0]?.trim() || 'unknown';
  }
  return req.ip || 'unknown';
}

function hit(bucket: Bucket, limit: number, windowMs: number): boolean {
  const now = Date.now();
  if (now > bucket.resetAt) {
    bucket.count = 0;
    bucket.resetAt = now + windowMs;
  }
  bucket.count += 1;
  return bucket.count <= limit;
}

export function noteTokenUse(tokens: number): void {
  if (Date.now() > dailyReset) {
    dailyTokens = 0;
    dailyReset = nextUtcMidnight();
  }
  dailyTokens += tokens;
}

export function acquireSlot(): boolean {
  if (active >= config.maxConcurrentAsks) return false;
  active += 1;
  return true;
}

export function releaseSlot(): void {
  active = Math.max(0, active - 1);
}

export function rateLimitAsk(req: Request, res: Response, next: NextFunction): void {
  if (config.accessCode) {
    const provided = req.header('x-access-code') ?? '';
    if (provided !== config.accessCode) {
      sendFailure(res, 401, 'ACCESS_DENIED', 'A valid access code is required.');
      return;
    }
  }

  if (Date.now() > dailyReset) {
    dailyTokens = 0;
    dailyReset = nextUtcMidnight();
  }
  const question = typeof req.body?.question === 'string' ? req.body.question : '';
  const conversational = classifyConversation(question) !== null;
  if (!conversational && dailyTokens >= config.dailyTokenBudget) {
    res.setHeader('Retry-After', '3600');
    sendFailure(
      res,
      429,
      'RATE_LIMITED',
      'The daily demo budget is exhausted. Try again tomorrow.',
    );
    return;
  }

  const ip = clientIp(req);
  const ipBucket = ipBuckets.get(ip) ?? { count: 0, resetAt: Date.now() + 60_000 };
  ipBuckets.set(ip, ipBucket);
  if (
    !hit(ipBucket, config.perIpAskLimit, 60_000) ||
    !hit(globalBucket, config.globalAskLimit, 60_000)
  ) {
    res.setHeader('Retry-After', '60');
    sendFailure(
      res,
      429,
      'RATE_LIMITED',
      'Too many questions. Please wait a minute and try again.',
    );
    return;
  }

  if (!acquireSlot()) {
    res.setHeader('Retry-After', '2');
    sendFailure(res, 429, 'RATE_LIMITED', 'The analyst is busy. Please retry in a moment.');
    return;
  }

  res.on('finish', () => releaseSlot());
  next();
}
