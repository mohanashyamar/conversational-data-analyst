import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

export interface LedgerEntry {
  requests: number;
  tokens: number;
  errors: number;
  successes: number;
  latencyMsTotal: number;
  day: string;
  minute: string;
  minuteRequests: number;
  minuteTokens: number;
  cooldownUntil: number;
  consecutiveFailures: number;
  circuitOpenUntil: number;
  lastError: string | null;
  remainingRequests: number | null;
  remainingTokens: number | null;
}

const ledgerPath = process.env.PROVIDER_LEDGER_PATH
  ? path.resolve(process.env.PROVIDER_LEDGER_PATH)
  : path.resolve(config.backendRoot, 'data/provider-ledger.json');
const entries = new Map<string, LedgerEntry>();
let loaded = false;

function today(): string {
  return new Date().toISOString().slice(0, 10);
}

function minuteKey(): string {
  return new Date().toISOString().slice(0, 16);
}

function blank(): LedgerEntry {
  return {
    requests: 0,
    tokens: 0,
    errors: 0,
    successes: 0,
    latencyMsTotal: 0,
    day: today(),
    minute: minuteKey(),
    minuteRequests: 0,
    minuteTokens: 0,
    cooldownUntil: 0,
    consecutiveFailures: 0,
    circuitOpenUntil: 0,
    lastError: null,
    remainingRequests: null,
    remainingTokens: null,
  };
}

function load(): void {
  if (loaded) return;
  loaded = true;
  if (!fs.existsSync(ledgerPath)) return;
  try {
    const parsed = JSON.parse(fs.readFileSync(ledgerPath, 'utf8')) as Record<string, LedgerEntry>;
    for (const [key, value] of Object.entries(parsed)) entries.set(key, value);
  } catch {
    entries.clear();
  }
}

function persist(): void {
  fs.mkdirSync(path.dirname(ledgerPath), { recursive: true });
  fs.writeFileSync(ledgerPath, JSON.stringify(Object.fromEntries(entries), null, 2));
}

export function ledgerKey(provider: string, model: string): string {
  return `${provider}::${model}`;
}

export function getLedgerEntry(provider: string, model: string): LedgerEntry {
  load();
  const key = ledgerKey(provider, model);
  const current = entries.get(key) ?? blank();
  if (current.day !== today()) {
    current.day = today();
    current.requests = 0;
    current.tokens = 0;
    current.errors = 0;
    current.successes = 0;
    current.latencyMsTotal = 0;
  }
  if (current.minute !== minuteKey()) {
    current.minute = minuteKey();
    current.minuteRequests = 0;
    current.minuteTokens = 0;
  }
  entries.set(key, current);
  return current;
}

export function recordAttempt(
  provider: string,
  model: string,
  result: {
    ok: boolean;
    latencyMs: number;
    tokens?: number;
    error?: string;
    cooldownMs?: number;
    remainingRequests?: number | null;
    remainingTokens?: number | null;
  },
): LedgerEntry {
  const entry = getLedgerEntry(provider, model);
  entry.requests += 1;
  entry.minuteRequests += 1;
  entry.tokens += result.tokens ?? 0;
  entry.minuteTokens += result.tokens ?? 0;
  entry.latencyMsTotal += result.latencyMs;
  if (result.remainingRequests !== undefined) entry.remainingRequests = result.remainingRequests;
  if (result.remainingTokens !== undefined) entry.remainingTokens = result.remainingTokens;
  if (result.ok) {
    entry.successes += 1;
    entry.consecutiveFailures = 0;
    entry.lastError = null;
  } else {
    entry.errors += 1;
    entry.consecutiveFailures += 1;
    entry.lastError = result.error ?? 'provider failed';
    if (result.cooldownMs) entry.cooldownUntil = Date.now() + result.cooldownMs;
    if (entry.consecutiveFailures >= 3) entry.circuitOpenUntil = Date.now() + 60_000;
  }
  persist();
  return entry;
}

export function resetLedgerForTests(): void {
  entries.clear();
  loaded = true;
}
