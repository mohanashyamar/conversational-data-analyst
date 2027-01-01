import type { AnalystAnswer, ApiResponse, HealthPayload, SuggestionItem } from '@cda/shared';

async function parseResponse<T>(response: Response): Promise<T> {
  const payload = (await response.json()) as ApiResponse<T>;
  if (!payload.success) {
    throw new Error(payload.error.message);
  }
  return payload.data;
}

export async function fetchHealth(): Promise<HealthPayload> {
  const response = await fetch('/api/health');
  return parseResponse<HealthPayload>(response);
}

export async function fetchSuggestions(): Promise<SuggestionItem[]> {
  const response = await fetch('/api/suggestions');
  return parseResponse<SuggestionItem[]>(response);
}

export async function fetchOverview(): Promise<{
  branches: number;
  customers: number;
  applications: number;
  transactions: number;
}> {
  const response = await fetch('/api/overview');
  return parseResponse(response);
}

export async function askQuestion(question: string): Promise<AnalystAnswer> {
  const response = await fetch('/api/ask', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question }),
  });
  return parseResponse<AnalystAnswer>(response);
}
