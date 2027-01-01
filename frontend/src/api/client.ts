import type {
  AnalystAnswer,
  ApiResponse,
  ConversationTurn,
  HealthPayload,
  SuggestionItem,
} from '@cda/shared';

const API_BASE = (import.meta.env.VITE_API_BASE_URL ?? '').replace(/\/$/, '');

function apiUrl(path: string): string {
  return `${API_BASE}${path}`;
}

async function parseResponse<T>(response: Response): Promise<T> {
  const payload = (await response.json()) as ApiResponse<T>;
  if (!payload.success) {
    throw new Error(payload.error.message);
  }
  return payload.data;
}

export async function fetchHealth(): Promise<HealthPayload> {
  const response = await fetch(apiUrl('/api/health'));
  return parseResponse<HealthPayload>(response);
}

export async function fetchSuggestions(): Promise<SuggestionItem[]> {
  const response = await fetch(apiUrl('/api/suggestions'));
  return parseResponse<SuggestionItem[]>(response);
}

export async function fetchOverview(): Promise<{
  branches: number;
  customers: number;
  applications: number;
  transactions: number;
}> {
  const response = await fetch(apiUrl('/api/overview'));
  return parseResponse(response);
}

export async function askQuestion(
  question: string,
  history: ConversationTurn[] = [],
): Promise<AnalystAnswer> {
  const response = await fetch(apiUrl('/api/ask'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ question, history }),
  });
  return parseResponse<AnalystAnswer>(response);
}
