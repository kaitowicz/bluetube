import { Hono } from 'hono';
import { context, reddit, redis, settings } from '@devvit/web/server';
import type { OnCommentCreateRequest, T1 } from '@devvit/web/shared';
import { KarmaGate } from '../core/karma.ts';
import type { KarmaCacheStore } from '../core/karma.ts';
import { chat } from '../core/model.ts';
import { processComment } from '../core/processComment.ts';
import { fetchSubredditKarma } from '../core/redditSource.ts';
import type { KarmaRedditClient } from '../core/redditSource.ts';
import { loadSettings } from '../core/settings.ts';

export const triggers = new Hono();

const KARMA_CACHE_TTL_SECONDS = 3600;
const SEEN_TTL_SECONDS = 7 * 24 * 3600;
const BOT_NAMES = ['Bluety'];

const redisCache: KarmaCacheStore = {
  async get(key: string): Promise<string | undefined> {
    return await redis.get(key);
  },
  async set(key: string, value: string, ttlSeconds: number): Promise<void> {
    await redis.set(key, value, {
      expiration: new Date(Date.now() + ttlSeconds * 1000),
    });
  },
};

async function claimComment(commentId: string): Promise<boolean> {
  const result = await redis.set(`bluety:seen:${commentId}`, '1', {
    nx: true,
    expiration: new Date(Date.now() + SEEN_TTL_SECONDS * 1000),
  });
  return result === 'OK' || result === '1' || result === 'true';
}

triggers.post('/comment-create', async (c) => {
  let input: OnCommentCreateRequest;
  try {
    input = await c.req.json<OnCommentCreateRequest>();
  } catch {
    return c.json({ status: 'error', message: 'invalid json' }, 400);
  }

  const comment = input.comment;
  const commentId = comment?.id ?? '';
  const body = comment?.body ?? '';
  if (!commentId) {
    return c.json({ status: 'skipped', reason: 'no comment id' }, 200);
  }

  try {
    const currentUsername = await reddit.getCurrentUsername();
    const botNames = [...BOT_NAMES];
    if (currentUsername) {
      botNames.push(currentUsername);
    }

    const appSettings = await loadSettings((name) => settings.get(name));
    const subredditName = context.subredditName ?? input.subreddit?.name ?? 'bluetube';
    const authorName = input.author?.name ?? comment?.author ?? null;

    const gate = new KarmaGate({
      cache: redisCache,
      fetcher: (username) =>
        fetchSubredditKarma(
          reddit as unknown as KarmaRedditClient,
          username,
          subredditName,
        ),
      threshold: appSettings.minKarma,
      ttlSeconds: KARMA_CACHE_TTL_SECONDS,
      subreddit: subredditName,
    });

    const result = await processComment(
      {
        commentId,
        body,
        authorName,
        postTitle: input.post?.title,
        subredditName,
      },
      {
        botNames,
        gate,
        chat: (messages, options) =>
          chat(
            {
              workerUrl: appSettings.workerUrl,
              workerSecret: appSettings.workerSecret,
              model: appSettings.modelName,
            },
            messages,
            options,
          ),
        reply: async (id, text) => {
          await reddit.submitComment({ id: id as T1, text });
        },
        claim: claimComment,
        log: (message) => console.log(`[bluety] ${message}`),
      },
    );

    console.log(`[bluety] komentarz ${commentId}: ${JSON.stringify(result)}`);
    return c.json(result, 200);
  } catch (error) {
    console.error(`[bluety] błąd przy komentarzu ${commentId}:`, error);
    return c.json({ status: 'error', message: 'processing failed' }, 200);
  }
});
