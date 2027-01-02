import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const KEYS = [
  'GROQ_API_KEY',
  'LLM_API_KEY',
  'GEMINI_API_KEY',
  'GOOGLE_API_KEY',
  'OPENROUTER_API_KEY',
  'XAI_API_KEY',
  'GROK_API_KEY',
  'CEREBRAS_API_KEY',
  'MISTRAL_API_KEY',
  'GITHUB_MODELS_TOKEN',
  'CF_API_TOKEN',
  'NVIDIA_API_KEY',
  'SAMBANOVA_API_KEY',
];

process.env.AI_PROVIDER = 'mock';
process.env.AI_PROVIDERS = 'mock';
process.env.STRICT_EVAL = '';
for (const key of KEYS) process.env[key] = '';

const ledger = path.join(os.tmpdir(), `cda-test-ledger-${process.pid}.json`);
process.env.PROVIDER_LEDGER_PATH = ledger;
if (fs.existsSync(ledger)) fs.rmSync(ledger);
