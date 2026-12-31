import assert from 'node:assert/strict';
import test from 'node:test';
import { fetchSubredditKarma } from './redditSource.ts';
import type { KarmaRedditClient } from './redditSource.ts';

test('fetchSubredditKarma sums comments and posts from the subreddit only', async () => {
  const client: KarmaRedditClient = {
    async getUserByUsername(username: string) {
      if (username !== 'Ala') return undefined;
      return {
        getComments: () => ({
          async all() {
            return [
              { subredditName: 'bluetube', score: 10 },
              { subredditName: 'other', score: 99 },
            ];
          },
        }),
        getPosts: () => ({
          async all() {
            return [{ subredditName: 'bluetube', score: 5 }];
          },
        }),
      };
    },
  };
  assert.equal(await fetchSubredditKarma(client, 'Ala', 'bluetube'), 15);
  assert.equal(await fetchSubredditKarma(client, 'Unknown', 'bluetube'), 0);
});
