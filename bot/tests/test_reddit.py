import types

import bluety.reddit as reddit_mod
from bluety.config import RedditConfig
from bluety.reddit import RedditClient
from fakes import (
    FakeComment,
    FakeKarmaItem,
    FakePrawReddit,
    FakePrawSubreddit,
    FakeRedditor,
    FakeSubmission,
)


def make_reddit_config(refresh_token="refresh", password="pass"):
    return RedditConfig(
        client_id="cid",
        client_secret="csecret",
        username="Bluety",
        password=password,
        refresh_token=refresh_token,
        user_agent="bluety-bot/0.1 by u/Bluety",
        subreddit="bluetube",
    )


def test_fetch_karma_sums_only_items_in_subreddit():
    redditor = FakeRedditor(
        comments=[
            FakeKarmaItem("bluetube", 5),
            FakeKarmaItem("Bluetube", 3),
            FakeKarmaItem("polska", 100),
        ],
        submissions=[
            FakeKarmaItem("bluetube", -2),
            FakeKarmaItem("other", 50),
        ],
    )
    praw = FakePrawReddit(redditors={"Alice": redditor})
    client = RedditClient(praw, "r/bluetube")

    assert client.subreddit_name == "bluetube"
    assert client.fetch_karma("Alice") == 6


def test_fetch_karma_passes_limit():
    seen = {}

    class RecordingListing:
        def new(self, limit=None):
            seen["limit"] = limit
            return []

    class RecordingRedditor:
        comments = RecordingListing()
        submissions = RecordingListing()

    praw = FakePrawReddit(redditors={"Alice": RecordingRedditor()})
    client = RedditClient(praw, "bluetube")
    assert client.fetch_karma("Alice", limit=25) == 0
    assert seen["limit"] == 25


def test_recent_items_and_publish_post():
    comments = [FakeComment("c1", "Alice", "hello")]
    posts = [FakeSubmission("p1", "Alice", "post")]
    sub = FakePrawSubreddit(comments=comments, posts=posts)
    praw = FakePrawReddit(subreddits={"bluetube": sub})
    client = RedditClient(praw, "bluetube")

    assert [c.id for c in client.recent_comments(limit=10)] == ["c1"]
    assert [p.id for p in client.recent_posts(limit=10)] == ["p1"]

    submission = client.publish_post("Tytuł", "Treść")
    assert submission.title == "Tytuł"
    assert sub.submitted == [{"title": "Tytuł", "selftext": "Treść"}]


def test_publish_post_distinguishes_as_mod_when_possible():
    calls = []

    class DistinguishMod:
        def distinguish(self, **kwargs):
            calls.append(kwargs)

    class ModSubmission(FakeSubmission):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, **kwargs)
            self.mod = DistinguishMod()

    class Sub(FakePrawSubreddit):
        def submit(self, title, selftext):
            sub = ModSubmission("x", "Bluety", title, selftext)
            self.submitted.append({"title": title, "selftext": selftext})
            return sub

    praw = FakePrawReddit(subreddits={"bluetube": Sub()})
    client = RedditClient(praw, "bluetube")
    client.publish_post("Tytuł", "Treść")
    assert calls == [{"how": "yes", "sticky": False}]


def test_build_reddit_prefers_refresh_token(monkeypatch):
    captured = {}

    class FakePrawModule:
        class Reddit:
            def __init__(self, **kwargs):
                captured.update(kwargs)

    monkeypatch.setitem(__import__("sys").modules, "praw", FakePrawModule)
    reddit_mod.build_reddit(make_reddit_config(refresh_token="ref", password="pass"))

    assert captured["client_id"] == "cid"
    assert captured["client_secret"] == "csecret"
    assert captured["refresh_token"] == "ref"
    assert captured["user_agent"].startswith("bluety-bot/")
    assert "password" not in captured
    assert "username" not in captured


def test_build_reddit_falls_back_to_password(monkeypatch):
    captured = {}

    class FakePrawModule:
        class Reddit:
            def __init__(self, **kwargs):
                captured.update(kwargs)

    monkeypatch.setitem(__import__("sys").modules, "praw", FakePrawModule)
    reddit_mod.build_reddit(make_reddit_config(refresh_token="", password="secret"))

    assert captured["username"] == "Bluety"
    assert captured["password"] == "secret"
    assert "refresh_token" not in captured
