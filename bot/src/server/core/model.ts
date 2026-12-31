import type { ChatMessage } from './prompt.ts';

export class ModelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ModelError';
  }
}

export type ModelConfig = {
  workerUrl: string;
  workerSecret: string;
  model: string;
  timeoutMs?: number;
};

export type ChatOptions = {
  maxTokens?: number;
  temperature?: number;
};

export type FetchLike = (input: string, init?: RequestInit) => Promise<Response>;

export const SECRET_HEADER = 'X-Bluety-Secret';
export const DEFAULT_MODEL_TIMEOUT_MS = 25000;

function normalizeWorkerUrl(raw: string): string {
  const url = raw.trim().replace(/\/+$/, '');
  if (!url) {
    throw new ModelError('Brak workerUrl w ustawieniach aplikacji');
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw new ModelError(`Niepoprawny workerUrl: ${raw}`);
  }
  if (parsed.protocol !== 'https:') {
    throw new ModelError('workerUrl musi używać https');
  }
  return url;
}

/** Call the Cloudflare Worker proxy (OpenAI chat format) and return the answer text. */
export async function chat(
  config: ModelConfig,
  messages: ChatMessage[],
  options: ChatOptions = {},
  fetchImpl: FetchLike = fetch,
): Promise<string> {
  const endpoint = normalizeWorkerUrl(config.workerUrl);
  if (!config.workerSecret) {
    throw new ModelError('Brak workerSecret w ustawieniach aplikacji');
  }
  if (!config.model) {
    throw new ModelError('Brak modelName w ustawieniach aplikacji');
  }

  const payload: Record<string, unknown> = {
    model: config.model,
    messages,
  };
  if (options.maxTokens !== undefined) payload.max_tokens = options.maxTokens;
  if (options.temperature !== undefined) payload.temperature = options.temperature;

  let response: Response;
  try {
    response = await fetchImpl(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        [SECRET_HEADER]: config.workerSecret,
      },
      body: JSON.stringify(payload),
      signal: AbortSignal.timeout(config.timeoutMs ?? DEFAULT_MODEL_TIMEOUT_MS),
    });
  } catch (error) {
    const detail = error instanceof Error ? error.message : String(error);
    throw new ModelError(`Nie mogę połączyć się z proxy modelu: ${detail}`);
  }

  const raw = await response.text();
  if (!response.ok) {
    throw new ModelError(`Proxy modelu HTTP ${response.status}: ${raw.slice(0, 300)}`);
  }

  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    throw new ModelError(`Proxy zwróciło niepoprawny JSON: ${raw.slice(0, 200)}`);
  }

  const content = (data as {
    choices?: Array<{ message?: { content?: unknown } }>;
  })?.choices?.[0]?.message?.content;
  if (typeof content !== 'string') {
    throw new ModelError(`Nieoczekiwana odpowiedź modelu: ${raw.slice(0, 200)}`);
  }
  return content.trim();
}
