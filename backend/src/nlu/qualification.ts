import fs from 'node:fs';
import path from 'node:path';
import { config } from '../config.js';

export interface QualificationResult {
  provider: string;
  model: string;
  passed: number;
  total: number;
  qualified: boolean;
  checkedAt: string;
}

const qualificationPath = path.resolve(config.backendRoot, 'data/qualified-models.json');

export function readQualifications(): QualificationResult[] {
  if (!fs.existsSync(qualificationPath)) return [];
  try {
    return JSON.parse(fs.readFileSync(qualificationPath, 'utf8')) as QualificationResult[];
  } catch {
    return [];
  }
}

export function writeQualifications(results: QualificationResult[]): void {
  fs.mkdirSync(path.dirname(qualificationPath), { recursive: true });
  fs.writeFileSync(qualificationPath, JSON.stringify(results, null, 2));
}

export function isQualified(provider: string, model: string): boolean {
  const required = (process.env.QUALIFIED_ONLY ?? 'true') !== 'false';
  if (!required) return true;
  const results = readQualifications();
  if (results.length === 0) return true;
  return results.some(
    (item) => item.provider === provider && item.model === model && item.qualified,
  );
}
