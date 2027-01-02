import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export default function setup(): void {
  const backendRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
  const databasePath = path.resolve(backendRoot, process.env.DATABASE_PATH ?? './data/banking.db');
  if (fs.existsSync(databasePath)) return;
  const result = spawnSync('npm', ['run', 'seed'], {
    cwd: backendRoot,
    stdio: 'inherit',
    env: process.env,
  });
  if (result.status !== 0) {
    throw new Error('Failed to seed the banking database before tests.');
  }
}
