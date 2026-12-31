import assert from 'node:assert/strict';
import test from 'node:test';
import { handleProxy, secretsMatch, upstreamUrl } from './proxy.ts';
import type { WorkerEnv } from './proxy.ts';

const env: WorkerEnv = {
  MODEL_BASE_URL: 'https://kaggle.example/v1',
  MODEL_API_KEY: 'upstream-key',
  PROXY_SECRET: 'shared-secret',
  MODEL_NAME: 'qwen3-32b',
};

test('upstreamUrl appends chat/completions and keeps full endpoint', () => {
  assert.equal(upstreamUrl('https://kaggle.example/v1/'), 'https://kaggle.example/v1/chat/completions');
  assert.equal(
    upstreamUrl('https://kaggle.example/v1/chat/completions'),
    'https://kaggle.example/v1/chat/completions',
  );
});

test('secretsMatch compares secrets', async () => {
  assert.equal(await secretsMatch('shared-secret', 'shared-secret'), true);
  assert.equal(await secretsMatch('wrong', 'shared-secret'), false);
  assert.equal(await secretsMatch('', 'shared-secret'), false);
  assert.equal(await secretsMatch('x', ''), false);
});

test('handleProxy rejects wrong secret and wrong method', async () => {
  const bad = await handleProxy(
    new Request('https://proxy.example/', { method: 'POST', body: '{}' }),
    env,
  );
  assert.equal(bad.status, 401);

  const get = await handleProxy(new Request('https://proxy.example/'), env);
  assert.equal(get.status, 405);
});

test('handleProxy adds the API key and forwards the chat body', async () => {
  const originalFetch = globalThis.fetch;
  let seenUrl = '';
  let seenInit: RequestInit | undefined;
  globalThis.fetch = (async (input: string | URL | Request, init?: RequestInit) => {
    seenUrl = String(input);
    seenInit = init;
    return new Response(JSON.stringify({ choices: [{ message: { content: 'ok' } }] }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    });
  }) as typeof fetch;
  try {
    const response = await handleProxy(
      new Request('https://proxy.example/', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Bluety-Secret': 'shared-secret' },
        body: JSON.stringify({ model: 'qwen3-32b', messages: [{ role: 'user', content: 'hi' }] }),
      }),
      env,
    );
    assert.equal(response.status, 200);
    assert.equal(seenUrl, 'https://kaggle.example/v1/chat/completions');
    const headers = seenInit?.headers as Record<string, string>;
    assert.equal(headers.Authorization, 'Bearer upstream-key');
    const sent = JSON.parse(String(seenInit?.body)) as { model: string; messages: unknown[] };
    assert.equal(sent.model, 'qwen3-32b');
    assert.equal(sent.messages.length, 1);
    const data = (await response.json()) as { choices: Array<{ message: { content: string } }> };
    assert.equal(data.choices[0]?.message.content, 'ok');
  } finally {
    globalThis.fetch = originalFetch;
  }
});
