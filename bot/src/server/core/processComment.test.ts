import assert from 'node:assert/strict';
import test from 'node:test';
import { processComment } from './processComment.ts';
import type { CommentInput, ProcessDeps } from './processComment.ts';
import type { KarmaStatus } from './karma.ts';
import type { ChatMessage } from './prompt.ts';
import type { BluetySettings } from './settings.ts';

const settings: BluetySettings = {
  workerUrl: 'https://bluety-proxy.example.workers.dev',
  workerSecret: 'secret',
  minKarma: 20,
  modelName: 'qwen3-32b',
};

type Calls = {
  chat: number;
  replies: Array<{ id: string; text: string }>;
  claims: number;
  karmaChecks: string[];
};

function makeDeps(karma: number, calls: Calls, overrides: Partial<ProcessDeps> = {}): ProcessDeps {
  return {
    botNames: ['Bluety', 'bluety_app'],
    gate: {
      async check(username: string): Promise<KarmaStatus> {
        calls.karmaChecks.push(username);
        return { username, karma, threshold: settings.minKarma, fromCache: false };
      },
    },
    chat: async (_messages: ChatMessage[]) => {
      calls.chat += 1;
      return 'Krótka odpowiedź techniczna.';
    },
    reply: async (id, text) => {
      calls.replies.push({ id, text });
    },
    claim: async () => {
      calls.claims += 1;
      return true;
    },
    ...overrides,
  };
}

function input(body: string, authorName = 'Ala', commentId = 't1_abc'): CommentInput {
  return {
    commentId,
    body,
    authorName,
    postTitle: 'Bluetube 3.7',
    subredditName: 'bluetube',
  };
}

function newCalls(): Calls {
  return { chat: 0, replies: [], claims: 0, karmaChecks: [] };
}

test('gates user below threshold: friendly message, no model call', async () => {
  const calls = newCalls();
  const result = await processComment(
    input('!bluety Jak zainstalować bluetube?'),
    makeDeps(7, calls),
  );
  assert.equal(result.status, 'gated');
  assert.equal(calls.chat, 0);
  assert.equal(calls.replies.length, 1);
  const reply = calls.replies[0]?.text ?? '';
  assert.match(reply, /minimum 20 pkt/);
  assert.match(reply, /7 pkt/);
  assert.match(reply, /brakuje Ci jeszcze 13 pkt/);
  assert.match(reply, /Jestem Bluety, bot AI r\/bluetube/);
});

test('allowed user gets AI answer in the question language', async () => {
  const calls = newCalls();
  const result = await processComment(
    input('u/Bluety How do I install bluetube?'),
    makeDeps(50, calls),
  );
  assert.equal(result.status, 'replied');
  if (result.status === 'replied') {
    assert.equal(result.lang, 'en');
  }
  assert.equal(calls.chat, 1);
  const reply = calls.replies[0]?.text ?? '';
  assert.match(reply, /^Krótka odpowiedź techniczna\./);
  assert.match(reply, /I'm Bluety, the r\/bluetube AI bot/);
});

test('Polish question gets Polish signature', async () => {
  const calls = newCalls();
  const result = await processComment(
    input('!bluety Gdzie jest dokumentacja?'),
    makeDeps(50, calls),
  );
  assert.equal(result.status, 'replied');
  if (result.status === 'replied') {
    assert.equal(result.lang, 'pl');
  }
  assert.match(calls.replies[0]?.text ?? '', /Jestem Bluety, bot AI r\/bluetube/);
});

test('skips bot comments, comments without trigger, empty questions and duplicates', async () => {
  const calls = newCalls();
  const deps = makeDeps(50, calls);

  assert.equal((await processComment(input('!bluety hej', 'Bluety'), deps)).status, 'skipped');
  assert.equal((await processComment(input('!bluety hej', 'bluety_app'), deps)).status, 'skipped');
  assert.equal((await processComment(input('zwykły komentarz'), deps)).status, 'skipped');
  assert.equal((await processComment(input('!bluety'), deps)).status, 'skipped');
  assert.equal((await processComment(input('!bluety hej', ''), deps)).status, 'skipped');
  assert.equal(calls.replies.length, 0);
  assert.equal(calls.chat, 0);
  assert.equal(calls.claims, 0);

  const duplicateDeps = makeDeps(50, calls, { claim: async () => false });
  const duplicate = await processComment(input('!bluety hej'), duplicateDeps);
  assert.equal(duplicate.status, 'duplicate');
  assert.equal(calls.replies.length, 0);
});
