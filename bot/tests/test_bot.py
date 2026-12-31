import json

from bluety.bot import Bluety, TRIGGER_RE, extract_question
from bluety.karma import KarmaCache, KarmaGate
from bluety.state import State
from fakes import (
    FakeComment,
    FakeModel,
    FakeRedditClient,
    FakeSubmission,
)

NOW = 10_000.0


def make_bot(
    tmp_path,
    comments=(),
    posts=(),
    karma=None,
    reply="To jest odpowiedź modelu.",
    threshold=20,
    dry_run=False,
    last_run=None,
    bot_username="Bluety",
):
    reddit = FakeRedditClient(comments=comments, posts=posts, karma=karma or {})
    model = FakeModel(reply=reply)
    cache = KarmaCache(tmp_path / "karma_cache.json")
    gate = KarmaGate(
        cache,
        lambda username: reddit.fetch_karma(username),
        threshold=threshold,
        ttl=3600,
        clock=lambda: NOW,
    )
    state = State(tmp_path / "state.json")
    state.last_run = last_run
    bot = Bluety(
        reddit,
        model,
        gate,
        state,
        bot_username=bot_username,
        subreddit="bluetube",
        dry_run=dry_run,
        clock=lambda: NOW,
    )
    return bot, reddit, model, state


def test_extract_question_removes_trigger():
    assert extract_question("!bluety czy działa widget OBS?") == "czy działa widget OBS?"
    assert extract_question("Hej u/Bluety, jak pobrać MP3?") == "Hej jak pobrać MP3?"
    assert extract_question("!BLUETY   test") == "test"
    assert TRIGGER_RE.search("u/bluety pomóż")
    assert not TRIGGER_RE.search("bluety to fajny klient")


def test_comment_trigger_polish_answered_by_ai(tmp_path):
    comment = FakeComment("c1", "Alice", "!bluety Czy można pobrać utwór do MP3?", created_utc=NOW - 10)
    bot, reddit, model, state = make_bot(tmp_path, comments=[comment], karma={"Alice": 50})

    results = bot.run_once()

    assert len(results) == 1
    result = results[0]
    assert result.action == "replied"
    assert result.kind == "comment"
    assert result.lang == "pl"
    assert result.gated is False
    assert len(comment.replies) == 1
    body = comment.replies[0]
    assert body.startswith("To jest odpowiedź modelu.")
    assert "Jestem Bluety, bot AI r/bluetube." in body
    assert "!bluety" not in model.calls[0]["messages"][1]["content"]
    assert "Czy można pobrać utwór do MP3?" in model.calls[0]["messages"][1]["content"]
    assert "po polsku" in model.calls[0]["messages"][1]["content"]
    assert state.is_seen("c1")
    assert (tmp_path / "state.json").is_file()


def test_comment_mention_english_answered_in_english(tmp_path):
    comment = FakeComment("c2", "Bob", "u/Bluety how do I download a song to MP3?", created_utc=NOW - 10)
    bot, reddit, model, state = make_bot(tmp_path, comments=[comment], karma={"Bob": 30})

    results = bot.run_once()

    assert len(results) == 1
    assert results[0].lang == "en"
    assert "Answer in English" in model.calls[0]["messages"][1]["content"]
    body = comment.replies[0]
    assert body.startswith("To jest odpowiedź modelu.")
    assert "I'm Bluety, the r/bluetube AI bot." in body


def test_comment_without_trigger_is_ignored(tmp_path):
    comment = FakeComment("c3", "Alice", "Zwykły komentarz bez wezwania.", created_utc=NOW - 10)
    bot, reddit, model, state = make_bot(tmp_path, comments=[comment], karma={"Alice": 50})

    assert bot.run_once() == []
    assert comment.replies == []
    assert model.calls == []
    assert not state.is_seen("c3")


def test_own_comments_and_deleted_authors_are_ignored(tmp_path):
    own = FakeComment("c4", "Bluety", "!bluety mój własny komentarz", created_utc=NOW - 10)
    deleted = FakeComment("c5", None, "!bluety ktoś usunął konto", created_utc=NOW - 10)
    bot, reddit, model, state = make_bot(tmp_path, comments=[own, deleted], karma={"Bluety": 500})

    assert bot.run_once() == []
    assert own.replies == [] and deleted.replies == []
    assert model.calls == []


def test_empty_question_after_trigger_is_skipped(tmp_path):
    comment = FakeComment("c6", "Alice", "!bluety", created_utc=NOW - 10)
    bot, reddit, model, state = make_bot(tmp_path, comments=[comment], karma={"Alice": 50})
    assert bot.run_once() == []
    assert model.calls == []


def test_karma_gate_blocks_ai_and_shows_missing_points_polish(tmp_path):
    comment = FakeComment("c7", "Bob", "!bluety jak zmienić motyw?", created_utc=NOW - 10)
    bot, reddit, model, state = make_bot(tmp_path, comments=[comment], karma={"Bob": 7}, threshold=20)

    results = bot.run_once()

    assert len(results) == 1
    result = results[0]
    assert result.gated is True
    assert result.action == "replied"
    assert result.lang == "pl"
    assert model.calls == []  # AI was not called
    body = comment.replies[0]
    assert "Bluety" in body
    assert "bot AI" in body
    assert "minimum 20 pkt" in body
    assert "7 pkt" in body
    assert "13 pkt" in body
    assert "To jest odpowiedź modelu." not in body


def test_karma_gate_blocks_ai_and_shows_missing_points_english(tmp_path):
    comment = FakeComment("c8", "Bob", "!bluety how do I change the theme?", created_utc=NOW - 10)
    bot, reddit, model, state = make_bot(tmp_path, comments=[comment], karma={"Bob": 5}, threshold=20)

    results = bot.run_once()

    assert results[0].gated is True
    assert results[0].lang == "en"
    assert model.calls == []
    body = comment.replies[0]
    assert "AI bot" in body
    assert "at least 20 karma" in body
    assert "need 15 more" in body
    assert "I'm Bluety, the r/bluetube AI bot." in body


def test_karma_exactly_at_threshold_allows_ai(tmp_path):
    comment = FakeComment("c9", "Alice", "!bluety czy jest widget OBS?", created_utc=NOW - 10)
    bot, reddit, model, state = make_bot(tmp_path, comments=[comment], karma={"Alice": 20}, threshold=20)
    results = bot.run_once()
    assert results[0].gated is False
    assert len(model.calls) == 1


def test_karma_cache_reused_between_questions(tmp_path):
    c1 = FakeComment("c10", "Alice", "!bluety pierwsze pytanie o motyw", created_utc=NOW - 10)
    c2 = FakeComment("c11", "Alice", "!bluety drugie pytanie o motyw", created_utc=NOW - 5)
    bot, reddit, model, state = make_bot(tmp_path, comments=[c1, c2], karma={"Alice": 50})

    results = bot.run_once()

    assert len(results) == 2
    assert reddit.karma_calls == ["Alice"]
    assert (tmp_path / "karma_cache.json").is_file()
    cached = json.loads((tmp_path / "karma_cache.json").read_text(encoding="utf-8"))
    assert cached["alice"]["karma"] == 50


def test_dry_run_shows_reply_without_posting_or_saving_state(tmp_path):
    comment = FakeComment("c12", "Alice", "!bluety czy można eksportować playlisty?", created_utc=NOW - 10)
    bot, reddit, model, state = make_bot(
        tmp_path, comments=[comment], karma={"Alice": 50}, dry_run=True
    )

    results = bot.run_once()

    assert len(results) == 1
    result = results[0]
    assert result.action == "dry-run"
    assert "DRY-RUN" in result.preview()
    assert "To jest odpowiedź modelu." in result.body
    assert "Jestem Bluety, bot AI r/bluetube." in result.body
    assert comment.replies == []
    assert not state.is_seen("c12")
    assert state.last_run is None
    assert not (tmp_path / "state.json").exists()


def test_dry_run_shows_karma_gate_message(tmp_path):
    comment = FakeComment("c13", "Bob", "!bluety jak pobrać MP3?", created_utc=NOW - 10)
    bot, reddit, model, state = make_bot(
        tmp_path, comments=[comment], karma={"Bob": 0}, dry_run=True
    )
    results = bot.run_once()
    assert results[0].gated is True
    assert results[0].action == "dry-run"
    assert "brakuje Ci jeszcze 20 pkt" in results[0].body
    assert comment.replies == []
    assert model.calls == []


def test_post_with_pytanie_flair_gets_answer(tmp_path):
    post = FakeSubmission(
        "p1",
        "Alice",
        "Jak zmienić motyw?",
        "Szukam ciemnego motywu w bluetube.",
        link_flair_text="Pytanie",
        created_utc=NOW - 10,
    )
    bot, reddit, model, state = make_bot(tmp_path, posts=[post], karma={"Alice": 100})

    results = bot.run_once()

    assert len(results) == 1
    result = results[0]
    assert result.kind == "post"
    assert result.action == "replied"
    assert result.lang == "pl"
    assert len(post.replies) == 1
    assert "Jak zmienić motyw?" in model.calls[0]["messages"][1]["content"]
    assert "Szukam ciemnego motywu w bluetube." in model.calls[0]["messages"][1]["content"]
    assert "Jestem Bluety, bot AI r/bluetube." in post.replies[0]


def test_post_without_pytanie_flair_is_ignored(tmp_path):
    post = FakeSubmission(
        "p2", "Alice", "Moja opinia o bluetube", "Fajny klient", link_flair_text="Dyskusja",
        created_utc=NOW - 10,
    )
    bot, reddit, model, state = make_bot(tmp_path, posts=[post], karma={"Alice": 100})
    assert bot.run_once() == []
    assert post.replies == []


def test_seen_items_are_not_answered_twice_and_state_survives_restart(tmp_path):
    comment = FakeComment("c14", "Alice", "!bluety pytanie o radio", created_utc=NOW - 10)
    bot, reddit, model, state = make_bot(tmp_path, comments=[comment], karma={"Alice": 50})

    assert len(bot.run_once()) == 1
    assert bot.run_once() == []
    assert len(comment.replies) == 1

    reloaded = State(tmp_path / "state.json")
    assert reloaded.is_seen("c14")
    assert reloaded.last_run == NOW

    # New bot instance after restart does not answer again either
    bot2, _, model2, _ = make_bot(tmp_path, comments=[comment], karma={"Alice": 50}, last_run=NOW - 1)
    assert bot2.run_once() == []
    assert model2.calls == []


def test_items_older_than_lookback_or_last_run_are_skipped(tmp_path):
    old = FakeComment("c15", "Alice", "!bluety stary komentarz", created_utc=NOW - 20000)
    fresh = FakeComment("c16", "Alice", "!bluety świeży komentarz", created_utc=NOW - 10)
    bot, reddit, model, state = make_bot(tmp_path, comments=[old, fresh], karma={"Alice": 50})

    results = bot.run_once()

    assert [r.item_id for r in results] == ["c16"]

    # With last_run set, only items newer than last_run are processed
    newer = FakeComment("c17", "Alice", "!bluety nowszy komentarz", created_utc=NOW + 5)
    reddit.comments.append(newer)
    bot2, reddit2, model2, state2 = make_bot(
        tmp_path, comments=[fresh, newer], karma={"Alice": 50}, last_run=NOW
    )
    results2 = bot2.run_once()
    assert [r.item_id for r in results2] == ["c17"]


def test_model_error_skips_item_and_continues(tmp_path):
    from bluety.model import ModelError

    c1 = FakeComment("c18", "Alice", "!bluety pierwsze pytanie", created_utc=NOW - 10)
    c2 = FakeComment("c19", "Alice", "!bluety drugie pytanie", created_utc=NOW - 5)
    bot, reddit, model, state = make_bot(tmp_path, comments=[c1, c2], karma={"Alice": 50})

    real_chat = model.chat
    calls = {"n": 0}

    def flaky_chat(messages, **kwargs):
        calls["n"] += 1
        if calls["n"] == 1:
            raise ModelError("model down")
        return real_chat(messages, **kwargs)

    model.chat = flaky_chat

    results = bot.run_once()

    assert [r.item_id for r in results] == ["c19"]
    assert c1.replies == []
    assert len(c2.replies) == 1
    assert not state.is_seen("c18")
    assert state.is_seen("c19")


def test_cli_run_once_dry_run_with_fakes(tmp_path, monkeypatch, capsys):
    from bluety import cli

    comment = FakeComment("c20", "Alice", "!bluety jak działa radio?", created_utc=NOW - 10)
    fake_reddit = FakeRedditClient(comments=[comment], karma={"Alice": 50})
    fake_model = FakeModel(reply="Radio generuje YouTube Music.")

    monkeypatch.setattr(cli, "build_model", lambda cfg: fake_model)
    monkeypatch.setattr(cli, "build_reddit_client", lambda cfg: fake_reddit)
    env = {
        "REDDIT_CLIENT_ID": "id",
        "REDDIT_CLIENT_SECRET": "secret",
        "REDDIT_USERNAME": "Bluety",
        "REDDIT_REFRESH_TOKEN": "refresh",
        "REDDIT_SUBREDDIT": "bluetube",
        "MODEL_BASE_URL": "https://api.example.test/v1",
        "MODEL_API_KEY": "test",
        "MODEL_NAME": "qwen3-32b",
        "BLUETY_DATA_DIR": str(tmp_path),
    }
    for key, value in env.items():
        monkeypatch.setenv(key, value)

    # control "now" via monkeypatch on time.time used by Bluety clock in cli
    monkeypatch.setattr("bluety.cli.time.time", lambda: NOW)

    rc = cli.main(["run", "--once", "--dry-run"])

    assert rc == 0
    out = capsys.readouterr().out
    assert "DRY-RUN" in out
    assert "Radio generuje YouTube Music." in out
    assert "Jestem Bluety, bot AI r/bluetube." in out
    assert comment.replies == []
    assert not (tmp_path / "state.json").exists()
