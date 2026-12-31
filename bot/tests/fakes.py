"""Fakes for Reddit objects and the model, used by unit tests."""

from __future__ import annotations


class FakeAuthor:
    def __init__(self, name: str | None) -> None:
        self.name = name


class FakeComment:
    def __init__(
        self,
        id: str,
        author: str | None,
        body: str,
        created_utc: float = 1000.0,
        link_title: str | None = None,
    ) -> None:
        self.id = id
        self.author = FakeAuthor(author) if author is not None else None
        self.body = body
        self.created_utc = created_utc
        self.link_title = link_title
        self.replies: list[str] = []

    def reply(self, body: str):
        self.replies.append(body)
        return FakeComment(id=f"re-{self.id}", author="Bluety", body=body)


class FakeSubmission:
    def __init__(
        self,
        id: str,
        author: str | None,
        title: str,
        selftext: str = "",
        link_flair_text: str | None = None,
        created_utc: float = 1000.0,
    ) -> None:
        self.id = id
        self.author = FakeAuthor(author) if author is not None else None
        self.title = title
        self.selftext = selftext
        self.link_flair_text = link_flair_text
        self.created_utc = created_utc
        self.replies: list[str] = []

    def reply(self, body: str):
        self.replies.append(body)
        return FakeComment(id=f"re-{self.id}", author="Bluety", body=body)


class FakeRedditClient:
    """Stands in for bluety.reddit.RedditClient."""

    def __init__(self, comments=(), posts=(), karma=None, subreddit_name="bluetube"):
        self.comments = list(comments)
        self.posts = list(posts)
        self.karma = dict(karma or {})
        self.subreddit_name = subreddit_name
        self.published: list[dict] = []
        self.karma_calls: list[str] = []

    def recent_comments(self, limit: int = 100):
        return self.comments[:limit]

    def recent_posts(self, limit: int = 50):
        return self.posts[:limit]

    def fetch_karma(self, username: str, limit=None) -> int:
        self.karma_calls.append(username)
        return int(self.karma.get(username, 0))

    def publish_post(self, title: str, body: str):
        submission = FakeSubmission(
            id=f"post-{len(self.published) + 1}",
            author="Bluety",
            title=title,
            selftext=body,
        )
        self.published.append({"title": title, "body": body, "submission": submission})
        return submission


class FakeModel:
    """Records chat() calls and returns a fixed answer (or draft JSON)."""

    def __init__(self, reply: str = "To jest odpowiedź modelu.", draft_json: str | None = None):
        self.reply = reply
        self.draft_json = draft_json
        self.calls: list[dict] = []

    def chat(self, messages, *, max_tokens=None, temperature=None):
        self.calls.append(
            {"messages": messages, "max_tokens": max_tokens, "temperature": temperature}
        )
        if self.draft_json is not None:
            return self.draft_json
        return self.reply


class FakeListing:
    def __init__(self, items):
        self._items = list(items)

    def new(self, limit=None):
        if limit is None:
            return list(self._items)
        return list(self._items[:limit])


class FakeRedditor:
    def __init__(self, comments=(), submissions=()):
        self.comments = FakeListing(comments)
        self.submissions = FakeListing(submissions)


class FakeSubRef:
    def __init__(self, display_name: str):
        self.display_name = display_name


class FakeKarmaItem:
    def __init__(self, subreddit: str, score: int):
        self.subreddit = FakeSubRef(subreddit)
        self.score = score


class FakePrawSubreddit:
    def __init__(self, comments=(), posts=()):
        self._comments = list(comments)
        self._posts = list(posts)
        self.submitted: list[dict] = []

    def comments(self, limit=100):
        return self._comments[:limit]

    def new(self, limit=50):
        return self._posts[:limit]

    def submit(self, title, selftext):
        self.submitted.append({"title": title, "selftext": selftext})
        return FakeSubmission(id=f"sub-{len(self.submitted)}", author="Bluety", title=title, selftext=selftext)


class FakePrawReddit:
    def __init__(self, subreddits=None, redditors=None):
        self._subreddits = dict(subreddits or {})
        self._redditors = dict(redditors or {})

    def subreddit(self, name):
        return self._subreddits.setdefault(name, FakePrawSubreddit())

    def redditor(self, name):
        return self._redditors[name]
