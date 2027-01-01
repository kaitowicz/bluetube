import assert from 'node:assert/strict';
import test from 'node:test';
import { ModelError, SECRET_HEADER, chat } from './model.ts';

const config = {
  workerUrl: 'https://bluety-proxy.example.workers.dev',
  workerSecret: 'shared-secret',
  model: 'qwen3-32b',
};

test('chat calls the worker with secret and model, returns content', async () => {
  let seenUrl = '';
  let seenInit: RequestInit | undefined;
  const fetchImpl = async (input: string, init?: RequestInit): Promise<Response> => {
    seenUrl = input;
    seenInit = init;
    return new Response(
      JSON.stringify({ choices: [{ message: { content: ' Odpowiedź ' } }] }),
      { status: 200, headers: { 'Content-Type': 'application/json' } },
    );
  };
  const answer = await chat(
    config,
    [{ role: 'user', content: 'Hej' }],
    { maxTokens: 600, temperature: 0.2 },
    fetchImpl,
  );
  assert.equal(answer, 'Odpowiedź');
  assert.equal(seenUrl, config.workerUrl);
  const headers = seenInit?.headers as Record<string, string>;
  assert.equal(headers[SECRET_HEADER], 'shared-secret');
  const body = JSON.parse(String(seenInit?.body)) as {
    model: string;
    max_tokens: number;
    temperature: number;
    messages: unknown[];
  };
  assert.equal(body.model, 'qwen3-32b');
  assert.equal(body.max_tokens, 600);
  assert.equal(body.temperature, 0.2);
  assert.equal(body.messages.length, 1);
});

test('chat rejects HTTP errors and missing config', async () => {
  const fetchImpl = async (): Promise<Response> =>
    new Response('unauthorized', { status: 401 });
  await assert.rejects(
    () => chat(config, [{ role: 'user', content: 'x' }], {}, fetchImpl),
    ModelError,
  );
  await assert.rejects(
    () =>
      chat(
        { ...config, workerUrl: '' },
        [{ role: 'user', content: 'x' }],
        {},
        fetchImpl,
      ),
    ModelError,
  );
  await assert.rejects(
    () =>
      chat(
        { ...config, workerUrl: 'http://insecure.example' },
        [{ role: 'user', content: 'x' }],
        {},
        fetchImpl,
      ),
    ModelError,
  );
});
