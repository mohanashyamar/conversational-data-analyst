import { getLedgerEntry } from './ledger.js';
import type { RegisteredModel } from './registry.js';
import { isModelMissing } from './verifyModels.js';

export interface RateLimitSnapshot {
  retryAfterMs: number | null;
  remainingRequests: number | null;
  remainingTokens: number | null;
}

function headerNumber(headers: Headers, names: string[]): number | null {
  for (const name of names) {
    const raw = headers.get(name);
    if (!raw) continue;
    const parsed = Number(raw);
    if (Number.isFinite(parsed)) return parsed;
  }
  return null;
}

export function parseRateLimitHeaders(headers: Headers): RateLimitSnapshot {
  const retryAfter = headers.get('retry-after');
  const retrySeconds = retryAfter ? Number(retryAfter) : Number.NaN;
  return {
    retryAfterMs: Number.isFinite(retrySeconds) ? Math.max(0, retrySeconds * 1000) : null,
    remainingRequests: headerNumber(headers, [
      'x-ratelimit-remaining-requests',
      'x-ratelimit-remaining',
    ]),
    remainingTokens: headerNumber(headers, ['x-ratelimit-remaining-tokens']),
  };
}

export function remainingQuota(model: RegisteredModel): number {
  const entry = getLedgerEntry(model.provider, model.model);
  if (entry.remainingRequests !== null) return Math.max(0, entry.remainingRequests);
  return Math.max(0, model.limits.rpd - entry.requests);
}

export function isAvailable(model: RegisteredModel, now = Date.now()): boolean {
  const entry = getLedgerEntry(model.provider, model.model);
  if (entry.cooldownUntil > now || entry.circuitOpenUntil > now) return false;
  if (remainingQuota(model) <= 0) return false;
  if (entry.minuteRequests >= model.limits.rpm) return false;
  if (entry.minuteTokens >= model.limits.tpm) return false;
  return true;
}

function score(model: RegisteredModel): number {
  const entry = getLedgerEntry(model.provider, model.model);
  const quota = remainingQuota(model) / Math.max(1, model.limits.rpd);
  const attempts = entry.successes + entry.errors;
  const errorRate = attempts === 0 ? 0 : entry.errors / attempts;
  const latency = attempts === 0 ? 0.5 : Math.min(1, entry.latencyMsTotal / attempts / 8_000);
  return quota * 0.5 + (1 - errorRate) * 0.3 + (1 - latency) * 0.2;
}

let cursor = 0;

export function selectModels(models: RegisteredModel[], limit: number): RegisteredModel[] {
  const available = models.filter(
    (model) => isAvailable(model) && !isModelMissing(model.provider, model.model),
  );
  if (available.length === 0) return [];
  const groqLow = (model: RegisteredModel) =>
    model.provider === 'groq' && remainingQuota(model) <= 10;
  const preferred = available.filter((model) => !groqLow(model));
  const pool = preferred.length > 0 ? preferred : available;
  const ranked = [...pool].sort((left, right) => {
    const quota = remainingQuota(right) - remainingQuota(left);
    if (quota !== 0) return quota;
    return score(right) - score(left);
  });
  const start = cursor % ranked.length;
  cursor += 1;
  const rotated = [...ranked.slice(start), ...ranked.slice(0, start)];
  const heldBack = available.filter((model) => groqLow(model) && !rotated.includes(model));
  return [...rotated, ...heldBack].slice(0, limit);
}

export function resetRotationForTests(): void {
  cursor = 0;
}
