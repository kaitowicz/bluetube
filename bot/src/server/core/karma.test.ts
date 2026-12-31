import assert from 'node:assert/strict';
import test from 'node:test';
import { KarmaGate, isKarmaAllowed, karmaMissing, sumSubredditKarma } from './karma.ts';
import type { KarmaCacheStore } from './karma.ts';

class MemoryCache implements KarmaCacheStore {
  data = new Map<string, string>();
  async get(key: string): Promise<string | undefined> {
    return this.data.get(key);
  }
  async set(key: string, value: string, _ttlSeconds: number): Promise<void> {
    this.data.set(key, value);
  }
}

test('karma allowed and missing helpers', () => {
  assert.equal(isKarmaAllowed({ karma: 20, threshold: 20 }), true);
  assert.equal(isKarmaAllowed({ karma: 19, threshold: 20 }), false);
  assert.equal(karmaMissing({ karma: 7, threshold: 20 }), 13);
  assert.equal(karmaMissing({ karma: 25, threshold: 20 }), 0);
});

test('sumSubredditKarma only counts the given subreddit', () => {
  const total = sumSubredditKarma(
    [
      { subredditName: 'bluetube', score: 12 },
      { subredditName: 'Bluetube', score: 3 },
      { subredditName: 'other', score: 100 },
      { subredditName: 'bluetube', score: -2 },
    ],
    'bluetube',
  );
  assert.equal(total, 13);
});

test('KarmaGate fetches on miss, then uses cache until TTL', async () => {
  const cache = new MemoryCache();
  let now = 1_000_000;
  let calls = 0;
  const gate = new KarmaGate({
    cache,
    fetcher: async () => {
      calls += 1;
      return 25;
    },
    threshold: 20,
    ttlSeconds: 60,
    subreddit: 'bluetube',
    now: () => now,
  });

  const first = await gate.check('Ala');
  assert.equal(first.karma, 25);
  assert.equal(first.fromCache, false);
  assert.equal(isKarmaAllowed(first), true);
  assert.equal(calls, 1);

  const second = await gate.check('ala');
  assert.equal(second.karma, 25);
  assert.equal(second.fromCache, true);
  assert.equal(calls, 1);

  now += 61_000;
  const third = await gate.check('Ala');
  assert.equal(third.fromCache, false);
  assert.equal(calls, 2);
});

test('KarmaGate returns below-threshold status without inventing points', async () => {
  const cache = new MemoryCache();
  const gate = new KarmaGate({
    cache,
    fetcher: async () => 4,
    threshold: 20,
    ttlSeconds: 60,
    subreddit: 'bluetube',
    now: () => 0,
  });
  const status = await gate.check('Nowy');
  assert.equal(status.karma, 4);
  assert.equal(isKarmaAllowed(status), false);
  assert.equal(karmaMissing(status), 16);
});

test('KarmaGate falls back to stale value when fetch fails', async () => {
  const cache = new MemoryCache();
  let fail = false;
  const gate = new KarmaGate({
    cache,
    fetcher: async () => {
      if (fail) throw new Error('reddit down');
      return 30;
    },
    threshold: 20,
    ttlSeconds: 60,
    subreddit: 'bluetube',
    now: () => 0,
  });
  await gate.check('Ala');
  fail = true;
  const status = await gate.check('Ala');
  assert.equal(status.karma, 30);
  assert.equal(status.fromCache, true);
});
