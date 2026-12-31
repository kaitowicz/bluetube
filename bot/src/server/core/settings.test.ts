import assert from 'node:assert/strict';
import test from 'node:test';
import { DEFAULT_MIN_KARMA, DEFAULT_MODEL_NAME, loadSettings } from './settings.ts';

test('loadSettings uses defaults when settings are missing', async () => {
  const settings = await loadSettings(async () => undefined);
  assert.equal(settings.minKarma, DEFAULT_MIN_KARMA);
  assert.equal(settings.modelName, DEFAULT_MODEL_NAME);
  assert.equal(settings.workerUrl, '');
  assert.equal(settings.workerSecret, '');
});

test('loadSettings reads values and trims worker url', async () => {
  const values: Record<string, unknown> = {
    workerUrl: ' https://bluety-proxy.example.workers.dev/ ',
    workerSecret: ' secret ',
    minKarma: 35,
    modelName: 'qwen3-32b',
  };
  const settings = await loadSettings(async (name) => values[name]);
  assert.equal(settings.workerUrl, 'https://bluety-proxy.example.workers.dev');
  assert.equal(settings.workerSecret, 'secret');
  assert.equal(settings.minKarma, 35);
  assert.equal(settings.modelName, 'qwen3-32b');
});
