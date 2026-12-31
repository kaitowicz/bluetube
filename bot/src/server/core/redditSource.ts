import { sumSubredditKarma } from './karma.ts';

type KarmaItem = {
  subredditName: string;
  score: number;
};

type ListingLike<T> = {
  all(): Promise<T[]>;
};

type UserLike = {
  getComments(options: {
    sort: 'new';
    limit: number;
    pageSize: number;
  }): ListingLike<KarmaItem>;
  getPosts(options: {
    sort: 'new';
    limit: number;
    pageSize: number;
  }): ListingLike<KarmaItem>;
};

export type KarmaRedditClient = {
  getUserByUsername(username: string): Promise<UserLike | undefined>;
};

export const DEFAULT_KARMA_FETCH_LIMIT = 1000;

/**
 * Karma earned on one subreddit: sum of score of the user's comments and posts there
 * (via the Reddit API available to the app).
 */
export async function fetchSubredditKarma(
  reddit: KarmaRedditClient,
  username: string,
  subredditName: string,
  limit: number = DEFAULT_KARMA_FETCH_LIMIT,
): Promise<number> {
  const user = await reddit.getUserByUsername(username);
  if (!user) {
    return 0;
  }
  const pageSize = 100;
  const [comments, posts] = await Promise.all([
    user.getComments({ sort: 'new', limit, pageSize }).all(),
    user.getPosts({ sort: 'new', limit, pageSize }).all(),
  ]);
  const items: KarmaItem[] = [
    ...comments.map((comment) => ({
      subredditName: comment.subredditName,
      score: comment.score,
    })),
    ...posts.map((post) => ({
      subredditName: post.subredditName,
      score: post.score,
    })),
  ];
  return sumSubredditKarma(items, subredditName);
}
