export interface ChatMessage {
  role: 'system' | 'user' | 'assistant';
  content: string;
}

export interface GrokClient {
  complete(messages: ChatMessage[]): Promise<string>;
}

export interface XaiChatCompletionsClientOptions {
  apiKey: string;
  baseUrl: string;
  model: string;
  timeoutMs: number;
}

interface ChatCompletionsResponse {
  choices?: Array<{
    message?: {
      content?: string | null;
    };
  }>;
  error?: {
    message?: string;
  };
}

export function xaiChatCompletionsUrl(baseUrl: string): string {
  return `${baseUrl.replace(/\/+$/, '')}/chat/completions`;
}

async function postChatCompletions(
  options: XaiChatCompletionsClientOptions,
  messages: ChatMessage[],
  jsonMode: boolean,
): Promise<Response> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Authorization: `Bearer ${options.apiKey}`,
  };

  const body: Record<string, unknown> = {
    model: options.model,
    temperature: 0,
    max_tokens: 1200,
    messages,
  };
  if (jsonMode) {
    body.response_format = { type: 'json_object' };
  }

  return fetch(xaiChatCompletionsUrl(options.baseUrl), {
    method: 'POST',
    headers,
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(options.timeoutMs),
  });
}

/**
 * xAI Grok chat-completions client. The API is OpenAI-compatible:
 * POST {XAI_BASE_URL}/chat/completions with a Bearer XAI_API_KEY.
 */
export class XaiChatCompletionsClient implements GrokClient {
  constructor(private readonly options: XaiChatCompletionsClientOptions) {}

  async complete(messages: ChatMessage[]): Promise<string> {
    let response = await postChatCompletions(this.options, messages, true);
    if (!response.ok && response.status === 400) {
      const preview = await response.text();
      if (/response_format|json_object|json mode/i.test(preview)) {
        response = await postChatCompletions(this.options, messages, false);
      } else {
        throw new Error(`xAI request failed (${response.status}): ${preview.slice(0, 240)}`);
      }
    }

    const raw = await response.text();
    if (!response.ok) {
      throw new Error(`xAI request failed (${response.status}): ${raw.slice(0, 240)}`);
    }

    let payload: ChatCompletionsResponse;
    try {
      payload = JSON.parse(raw) as ChatCompletionsResponse;
    } catch {
      throw new Error('xAI returned a non-JSON chat completion.');
    }

    const content = payload.choices?.[0]?.message?.content;
    if (typeof content !== 'string' || content.trim() === '') {
      throw new Error(payload.error?.message ?? 'xAI returned an empty completion.');
    }
    return content;
  }
}
