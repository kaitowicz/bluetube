export type KarmaStatus = {
  username: string;
  karma: number;
  threshold: number;
  fromCache: boolean;
};

export function isKarmaAllowed(status: Pick<KarmaStatus, 'karma' | 'threshold'>): boolean {
  return status.karma >= status.threshold;
}

export function karmaMissing(status: Pick<KarmaStatus, 'karma' | 'threshold'>): number {
  return Math.max(0, status.threshold - status.karma);
}

/** Minimal cache shape: implemented by Devvit Redis in the app, by a Map in tests. */
export type KarmaCacheStore = {
  get(key: string): Promise<string | undefined>;
  set(key: string, value: string, ttlSeconds: number): Promise<void>;
};

export type KarmaFetcher = (username: string) => Promise<number>;

const STALE_TTL_SECONDS = 7 * 24 * 3600;

function cacheKey(subreddit: string, username: string): string {
  return `bluety:karma:${subreddit.toLowerCase()}:${username.toLowerCase()}`;
}

function staleKey(subreddit: string, username: string): string {
  return `bluety:karma:stale:${subreddit.toLowerCase()}:${username.toLowerCase()}`;
}

type CacheEntry = {
  karma: number;
  expiresAt: number;
};

function parseEntry(raw: string | undefined): CacheEntry | null {
  if (!raw) return null;
  try {
    const data = JSON.parse(raw) as Partial<CacheEntry>;
    if (typeof data.karma !== 'number' || typeof data.expiresAt !== 'number') {
      return null;
    }
    return { karma: data.karma, expiresAt: data.expiresAt };
  } catch {
    return null;
  }
}

/** Sum of scores of a user's comments and posts in one subreddit. */
export function sumSubredditKarma(
  items: Array<{ subredditName: string; score: number }>,
  subreddit: string,
): number {
  const wanted = subreddit.toLowerCase();
  let total = 0;
  for (const item of items) {
    if (item.subredditName.toLowerCase() === wanted) {
      total += Number.isFinite(item.score) ? item.score : 0;
    }
  }
  return total;
}

/** Checks karma using a cache; refetches when the entry is missing or stale. */
export class KarmaGate {
  readonly cache: KarmaCacheStore;
  readonly fetcher: KarmaFetcher;
  readonly threshold: number;
  readonly ttlSeconds: number;
  readonly subreddit: string;
  readonly now: () => number;

  constructor(options: {
    cache: KarmaCacheStore;
    fetcher: KarmaFetcher;
    threshold: number;
    ttlSeconds: number;
    subreddit: string;
    now?: () => number;
  }) {
    this.cache = options.cache;
    this.fetcher = options.fetcher;
    this.threshold = options.threshold;
    this.ttlSeconds = options.ttlSeconds;
    this.subreddit = options.subreddit;
    this.now = options.now ?? (() => Date.now());
  }

  async check(username: string): Promise<KarmaStatus> {
    const now = this.now();
    const entry = parseEntry(await this.cache.get(cacheKey(this.subreddit, username)));
    if (entry && entry.expiresAt > now) {
      return {
        username,
        karma: entry.karma,
        threshold: this.threshold,
        fromCache: true,
      };
    }

    let karma: number;
    try {
      karma = Math.trunc(await this.fetcher(username));
      if (!Number.isFinite(karma)) {
        throw new Error('Karma is not a finite number');
      }
    } catch (error) {
      const stale = parseEntry(await this.cache.get(staleKey(this.subreddit, username)));
      if (stale) {
        return {
          username,
          karma: stale.karma,
          threshold: this.threshold,
          fromCache: true,
        };
      }
      throw error;
    }

    const payload = JSON.stringify({ karma, expiresAt: now + this.ttlSeconds * 1000 });
    await this.cache.set(cacheKey(this.subreddit, username), payload, this.ttlSeconds);
    await this.cache.set(
      staleKey(this.subreddit, username),
      JSON.stringify({ karma, expiresAt: Number.MAX_SAFE_INTEGER }),
      STALE_TTL_SECONDS,
    );
    return {
      username,
      karma,
      threshold: this.threshold,
      fromCache: false,
    };
  }
}
