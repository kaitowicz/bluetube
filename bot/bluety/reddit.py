"""PRAW wrapper: building a Reddit client, reading items, posting and karma."""

from __future__ import annotations

from .config import RedditConfig


def build_reddit(reddit_cfg: RedditConfig):
    """Create a PRAW Reddit instance. Refresh token is the main auth method."""
    import praw  # imported lazily so tests and CLI commands without Reddit do not need it

    kwargs = {
        "client_id": reddit_cfg.client_id,
        "client_secret": reddit_cfg.client_secret,
        "user_agent": reddit_cfg.user_agent,
    }
    if reddit_cfg.refresh_token:
        kwargs["refresh_token"] = reddit_cfg.refresh_token
    else:
        kwargs["username"] = reddit_cfg.username
        kwargs["password"] = reddit_cfg.password
    return praw.Reddit(**kwargs)


class RedditClient:
    """Small wrapper around PRAW used by the bot. Easy to replace with a fake in tests."""

    def __init__(self, reddit, subreddit: str) -> None:
        self._reddit = reddit
        self.subreddit_name = subreddit.removeprefix("r/").strip("/")
        self._sub = reddit.subreddit(self.subreddit_name)

    def recent_comments(self, limit: int = 100) -> list:
        return list(self._sub.comments(limit=limit))

    def recent_posts(self, limit: int = 50) -> list:
        return list(self._sub.new(limit=limit))

    def fetch_karma(self, username: str, limit: int | None = None) -> int:
        """Sum score of the user's comments and posts in this subreddit."""
        total = 0
        target = self.subreddit_name.lower()
        redditor = self._reddit.redditor(username)
        for listing_name in ("comments", "submissions"):
            listing = getattr(redditor, listing_name).new(limit=limit)
            for item in listing:
                sub = getattr(item, "subreddit", None)
                if sub is None:
                    continue
                if getattr(sub, "display_name", "").lower() != target:
                    continue
                total += int(getattr(item, "score", 0) or 0)
        return total

    def publish_post(self, title: str, body: str):
        submission = self._sub.submit(title=title, selftext=body)
        # The bot posts from a moderator account; distinguish it as a mod post when possible.
        try:
            submission.mod.distinguish(how="yes", sticky=False)
        except Exception:
            pass
        return submission
