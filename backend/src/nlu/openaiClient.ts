export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface ChatClient {
  complete(messages: ChatMessage[]): Promise<string>;
}

export type FetchLike = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string;
    signal?: AbortSignal;
  },
) => Promise<Response>;

export interface OpenAiCompatibleClientOptions {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
  reasoningEffort?: 'low' | 'medium' | 'high';
  maxTokens?: number;
  fallbackModels?: string[];
  extraHeaders?: Record<string, string>;
  providerLabel?: string;
  fetchImpl?: FetchLike;
  jsonSchema?: boolean;
  onRateLimit?: (headers: Headers) => void;
}

interface ChatCompletionsResponse {
  choices?: Array<{
    finish_reason?: string | null;
    message?: {
      content?: string | Array<{ type?: string; text?: string }> | null;
      reasoning?: string | null;
      reasoning_content?: string | null;
    };
  }>;
  error?: {
    message?: string;
  };
}

export class LlmRequestError extends Error {
  constructor(
    message: string,
    readonly kind: 'model' | 'auth' | 'network' | 'rate' | 'server' | 'other',
  ) {
    super(message);
    this.name = 'LlmRequestError';
  }
}

export function chatCompletionsUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
}

export function classifyLlmFailure(status: number, body: string): LlmRequestError['kind'] {
  const text = body.toLowerCase();
  if (status === 401 || status === 403) return 'auth';
  if (status === 429) return 'rate';
  if (status >= 500) return 'server';
  if (
    status === 404 ||
    (/model/.test(text) &&
      /(not found|does not exist|invalid|decommissioned|deprecated|unknown model|no such model)/.test(
        text,
      ))
  ) {
    return 'model';
  }
  return 'other';
}

function readContent(
  content: string | Array<{ type?: string; text?: string }> | null | undefined,
): string {
  if (typeof content === 'string') return content;
  if (Array.isArray(content)) {
    return content
      .map((part) => (typeof part.text === 'string' ? part.text : ''))
      .join('')
      .trim();
  }
  return '';
}

export function extractCompletionText(payload: ChatCompletionsResponse): string {
  const choice = payload.choices?.[0];
  const message = choice?.message;
  const content = readContent(message?.content)
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
    .replace(/<reasoning>[\s\S]*?<\/reasoning>/gi, '')
    .trim();
  if (content !== '') return content;
  const reasoning =
    (typeof message?.reasoning === 'string' ? message.reasoning : '') ||
    (typeof message?.reasoning_content === 'string' ? message.reasoning_content : '');
  const trimmed = reasoning
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/<thinking>[\s\S]*?<\/thinking>/gi, '')
    .trim();
  return trimmed.includes('{') ? trimmed : '';
}

async function postChatCompletions(
  options: OpenAiCompatibleClientOptions,
  messages: ChatMessage[],
  jsonMode: boolean,
): Promise<Response> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${options.apiKey}`,
    ...(options.extraHeaders ?? {}),
  };

  const body: Record<string, unknown> = {
    model: options.model,
    temperature: 0,
    top_p: 1,
    max_tokens: options.maxTokens ?? 4096,
    messages,
  };
  if (options.fallbackModels && options.fallbackModels.length > 0) {
    body.models = options.fallbackModels.filter((model) => model !== options.model);
  }
  if (jsonMode && options.jsonSchema) {
    body.response_format = {
      type: 'json_schema',
      json_schema: { name: 'analyst_interpretation', strict: true, schema: { type: 'object' } },
    };
  } else if (jsonMode) {
    body.response_format = { type: 'json_object' };
  }
  if (options.reasoningEffort) {
    body.reasoning_effort = options.reasoningEffort;
  }

  try {
    return await fetchImpl(chatCompletionsUrl(options.baseUrl), {
      method: 'POST',
      headers,
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(options.timeoutMs),
    });
  } catch (error) {
    const message = error instanceof Error ? error.message : 'network error';
    throw new LlmRequestError(`LLM request failed: ${message}`, 'network');
  }
}

/**
 * Shared OpenAI-compatible chat-completions client.
 * Works with xAI Grok, Groq, and any other host that implements
 * POST {baseUrl}/chat/completions.
 */
export class OpenAiCompatibleClient implements ChatClient {
  constructor(private readonly options: OpenAiCompatibleClientOptions) {}

  async complete(messages: ChatMessage[]): Promise<string> {
    const label = this.options.providerLabel ?? 'LLM';
    let response = await postChatCompletions(this.options, messages, true);
    this.options.onRateLimit?.(response.headers);
    if (response.status === 429) {
      const retryAfter = Number(response.headers.get('retry-after') ?? '');
      const waitMs = Number.isFinite(retryAfter) && retryAfter > 0 ? retryAfter * 1000 : 0;
      if (waitMs > 0 && waitMs <= 2000) {
        await new Promise((resolve) => setTimeout(resolve, waitMs));
        response = await postChatCompletions(this.options, messages, true);
      }
    }
    if (!response.ok && response.status === 400) {
      const preview = await response.text();
      if (/response_format|json_object|json mode/i.test(preview)) {
        response = await postChatCompletions(this.options, messages, false);
      } else {
        throw new LlmRequestError(
          `${label} request failed (${response.status}): ${preview.slice(0, 240)}`,
          classifyLlmFailure(response.status, preview),
        );
      }
    }

    const raw = await response.text();
    if (!response.ok) {
      throw new LlmRequestError(
        `${label} request failed (${response.status}): ${raw.slice(0, 240)}`,
        classifyLlmFailure(response.status, raw),
      );
    }

    let payload: ChatCompletionsResponse;
    try {
      payload = JSON.parse(raw) as ChatCompletionsResponse;
    } catch {
      throw new LlmRequestError(`${label} returned a non-JSON chat completion.`, 'other');
    }

    const content = extractCompletionText(payload);
    const finishReason = payload.choices?.[0]?.finish_reason ?? '';
    if (content.trim() === '') {
      throw new LlmRequestError(
        payload.error?.message ?? `${label} returned an empty completion.`,
        'other',
      );
    }
    if (finishReason === 'length' && !content.includes('{')) {
      throw new LlmRequestError(
        `${label} stopped because max_tokens was too small to finish the JSON plan.`,
        'other',
      );
    }
    return content;
  }
}
