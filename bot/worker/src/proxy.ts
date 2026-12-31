export type WorkerEnv = {
  MODEL_BASE_URL: string;
  MODEL_API_KEY: string;
  PROXY_SECRET: string;
  MODEL_NAME?: string;
};

export const SECRET_HEADER = 'X-Bluety-Secret';

/** Constant-time string comparison via SHA-256 of both values. */
export async function secretsMatch(provided: string, expected: string): Promise<boolean> {
  if (!provided || !expected) return false;
  const encoder = new TextEncoder();
  const [a, b] = await Promise.all([
    crypto.subtle.digest('SHA-256', encoder.encode(provided)),
    crypto.subtle.digest('SHA-256', encoder.encode(expected)),
  ]);
  const bytesA = new Uint8Array(a);
  const bytesB = new Uint8Array(b);
  let diff = 0;
  for (let i = 0; i < bytesA.length; i += 1) {
    diff |= (bytesA[i] ?? 0) ^ (bytesB[i] ?? 0);
  }
  return diff === 0;
}

/** Build the upstream chat-completions URL from MODEL_BASE_URL. */
export function upstreamUrl(baseUrl: string): string {
  const base = baseUrl.trim().replace(/\/+$/, '');
  if (!base) {
    throw new Error('Brak MODEL_BASE_URL');
  }
  if (base.endsWith('/chat/completions')) {
    return base;
  }
  return `${base}/chat/completions`;
}

function jsonResponse(status: number, body: Record<string, unknown>): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json; charset=utf-8' },
  });
}

function isAllowedPath(pathname: string): boolean {
  return pathname === '/' || pathname === '/v1/chat/completions' || pathname === '/chat/completions';
}

/**
 * Proxy for an OpenAI-compatible chat endpoint (e.g. qwen3-32b on Kaggle).
 * Requires the shared secret header, adds the upstream API key, forwards the request.
 */
export async function handleProxy(request: Request, env: WorkerEnv): Promise<Response> {
  if (request.method !== 'POST') {
    return new Response(JSON.stringify({ error: 'method not allowed' }), {
      status: 405,
      headers: { 'Content-Type': 'application/json', Allow: 'POST' },
    });
  }

  const url = new URL(request.url);
  if (!isAllowedPath(url.pathname)) {
    return jsonResponse(404, { error: 'not found' });
  }

  if (!env.PROXY_SECRET) {
    return jsonResponse(500, { error: 'proxy secret not configured' });
  }
  const provided = request.headers.get(SECRET_HEADER) ?? '';
  if (!(await secretsMatch(provided, env.PROXY_SECRET))) {
    return jsonResponse(401, { error: 'unauthorized' });
  }

  let body: Record<string, unknown>;
  try {
    const parsed: unknown = await request.json();
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      return jsonResponse(400, { error: 'body must be a JSON object' });
    }
    body = { ...(parsed as Record<string, unknown>) };
  } catch {
    return jsonResponse(400, { error: 'invalid JSON' });
  }
  if (!Array.isArray(body.messages) || body.messages.length === 0) {
    return jsonResponse(400, { error: 'messages array is required' });
  }
  const model = body.model ?? env.MODEL_NAME;
  if (typeof model !== 'string' || !model.trim()) {
    return jsonResponse(400, { error: 'model is required' });
  }
  body.model = model;

  if (!env.MODEL_BASE_URL) {
    return jsonResponse(500, { error: 'MODEL_BASE_URL not configured' });
  }
  if (!env.MODEL_API_KEY) {
    return jsonResponse(500, { error: 'MODEL_API_KEY not configured' });
  }

  let target: string;
  try {
    target = upstreamUrl(env.MODEL_BASE_URL);
  } catch (error) {
    return jsonResponse(500, { error: error instanceof Error ? error.message : 'bad MODEL_BASE_URL' });
  }

  let upstream: Response;
  try {
    upstream = await fetch(target, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Authorization: `Bearer ${env.MODEL_API_KEY}`,
      },
      body: JSON.stringify(body),
    });
  } catch (error) {
    return jsonResponse(502, {
      error: `upstream request failed: ${error instanceof Error ? error.message : String(error)}`,
    });
  }

  const headers = new Headers();
  headers.set('Content-Type', upstream.headers.get('Content-Type') ?? 'application/json');
  return new Response(upstream.body, { status: upstream.status, headers });
}

export default {
  async fetch(request: Request, env: WorkerEnv): Promise<Response> {
    return handleProxy(request, env);
  },
} satisfies { fetch(request: Request, env: WorkerEnv): Promise<Response> };
