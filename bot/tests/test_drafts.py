import json
import subprocess
from types import SimpleNamespace

import pytest

from bluety import cli
from bluety.drafts import (
    DraftError,
    SourceError,
    generate_draft,
    git_log_source,
    load_draft,
    parse_draft_response,
    read_text_source,
    render_post,
    save_draft,
)
from fakes import FakeModel

DRAFT_JSON = json.dumps(
    {
        "pl": {"title": "bluetube 3.7.0 — co nowego", "body": "**Nowości**\n- Widget OBS"},
        "en": {"title": "bluetube 3.7.0 — what's new", "body": "**What's new**\n- OBS widget"},
    }
)


def test_parse_draft_plain_json():
    parsed = parse_draft_response(DRAFT_JSON)
    assert parsed["pl"]["title"].startswith("bluetube 3.7.0")
    assert parsed["en"]["body"].startswith("**What's new**")


def test_parse_draft_fenced_json_with_prose():
    raw = "Oto draft:\n```json\n" + DRAFT_JSON + "\n```\n"
    parsed = parse_draft_response(raw)
    assert parsed["pl"]["title"] == "bluetube 3.7.0 — co nowego"


def test_parse_draft_rejects_broken_output():
    with pytest.raises(DraftError):
        parse_draft_response("to nie jest json")
    with pytest.raises(DraftError):
        parse_draft_response(json.dumps({"pl": {"title": "x", "body": "y"}}))
    with pytest.raises(DraftError):
        parse_draft_response(json.dumps({"pl": {"title": "", "body": "y"}, "en": {"title": "t", "body": "b"}}))


def test_parse_draft_truncates_long_title():
    long_title = "x" * 400
    raw = json.dumps(
        {
            "pl": {"title": long_title, "body": "b"},
            "en": {"title": "ok", "body": "b"},
        }
    )
    parsed = parse_draft_response(raw)
    assert len(parsed["pl"]["title"]) == 300


def test_generate_draft_uses_model_and_truncates_source():
    model = FakeModel(draft_json=DRAFT_JSON)
    draft = generate_draft(model, "x" * 50000, "plik notes.md")
    assert draft["source"] == "plik notes.md"
    assert draft["pl"]["title"] == "bluetube 3.7.0 — co nowego"
    assert draft["en"]["title"] == "bluetube 3.7.0 — what's new"
    assert draft["posted"] == {}
    assert "created_at" in draft
    assert len(model.calls) == 1
    user_msg = model.calls[0]["messages"][1]["content"]
    assert "plik notes.md" in user_msg
    assert len(user_msg) < 13000


def test_generate_draft_rejects_empty_source():
    with pytest.raises(SourceError):
        generate_draft(FakeModel(draft_json=DRAFT_JSON), "   ", "puste")


def test_render_post_pl_en_both():
    draft = {"pl": {"title": "PL", "body": "Treść PL"}, "en": {"title": "EN", "body": "Body EN"}}
    assert render_post(draft, "pl") == ("PL", "Treść PL")
    assert render_post(draft, "en") == ("EN", "Body EN")
    title, body = render_post(draft, "both")
    assert title == "PL"
    assert body.startswith("Treść PL")
    assert "**EN**" in body
    assert body.endswith("Body EN")


def test_save_and_load_draft_roundtrip(tmp_path):
    path = tmp_path / "draft.json"
    draft = json.loads(DRAFT_JSON)
    draft["posted"] = {}
    save_draft(path, draft)
    loaded = load_draft(path)
    assert loaded["pl"] == draft["pl"]
    assert loaded["en"] == draft["en"]


def test_load_draft_rejects_invalid(tmp_path):
    path = tmp_path / "bad.json"
    path.write_text("{}", encoding="utf-8")
    with pytest.raises(DraftError):
        load_draft(path)


def test_read_text_source(tmp_path):
    path = tmp_path / "notes.md"
    path.write_text("# Zmiany\n- nowy widget", encoding="utf-8")
    text, label = read_text_source(path)
    assert "nowy widget" in text
    assert label == "plik notes.md"
    with pytest.raises(SourceError):
        read_text_source(tmp_path / "missing.md")


def test_git_log_source_runs_git():
    seen = {}

    def runner(args, **kwargs):
        seen["args"] = args
        seen["kwargs"] = kwargs
        return SimpleNamespace(stdout="- feat: widget OBS (abc1234, 2026-12-30)\n")

    text, label = git_log_source(count=5, runner=runner)
    assert "widget OBS" in text
    assert "git log" in label and "5" in label
    assert seen["args"][:3] == ["git", "-C", seen["args"][2]]
    assert "-n5" in seen["args"]
    assert seen["kwargs"]["check"] is True


def test_git_log_source_handles_failure():
    def runner(args, **kwargs):
        raise subprocess.CalledProcessError(128, args, stderr="not a git repository")

    with pytest.raises(SourceError, match="not a git repository"):
        git_log_source(runner=runner)


def test_cli_draft_from_text_writes_file(tmp_path, monkeypatch, capsys):
    model = FakeModel(draft_json=DRAFT_JSON)
    monkeypatch.setattr(cli, "build_model", lambda cfg: model)
    monkeypatch.setenv("MODEL_BASE_URL", "https://api.example.test/v1")
    monkeypatch.setenv("MODEL_API_KEY", "test")
    monkeypatch.setenv("MODEL_NAME", "qwen3-32b")

    out = tmp_path / "draft.json"
    rc = cli.main(["draft", "--text", "Nowa wersja 3.7.0: widget OBS", "--out", str(out)])
    assert rc == 0
    saved = json.loads(out.read_text(encoding="utf-8"))
    assert saved["pl"]["title"] == "bluetube 3.7.0 — co nowego"
    assert saved["en"]["title"] == "bluetube 3.7.0 — what's new"
    assert "Zapisano draft" in capsys.readouterr().out


def test_cli_draft_from_file_and_requires_source(tmp_path, monkeypatch):
    model = FakeModel(draft_json=DRAFT_JSON)
    monkeypatch.setattr(cli, "build_model", lambda cfg: model)
    monkeypatch.setenv("MODEL_BASE_URL", "https://api.example.test/v1")
    monkeypatch.setenv("MODEL_API_KEY", "test")
    monkeypatch.setenv("MODEL_NAME", "qwen3-32b")

    notes = tmp_path / "notes.md"
    notes.write_text("- poprawki kolejki", encoding="utf-8")
    out = tmp_path / "draft.json"
    assert cli.main(["draft", "--from-file", str(notes), "--out", str(out)]) == 0
    assert out.is_file()

    # no source or two sources -> error
    assert cli.main(["draft", "--out", str(out)]) == 1
    assert cli.main(["draft", "--text", "a", "--from-file", str(notes)]) == 1


def test_cli_draft_requires_model_env(monkeypatch, tmp_path, capsys):
    for name in ("MODEL_BASE_URL", "MODEL_API_KEY", "MODEL_NAME"):
        monkeypatch.delenv(name, raising=False)
    out = tmp_path / "draft.json"
    rc = cli.main(["draft", "--text", "coś", "--out", str(out)])
    assert rc == 1
    assert "MODEL_" in capsys.readouterr().err


def test_cli_post_dry_run_prints_without_reddit(tmp_path, monkeypatch, capsys):
    path = tmp_path / "draft.json"
    save_draft(path, json.loads(DRAFT_JSON))

    def fail(*args, **kwargs):
        raise AssertionError("Reddit must not be touched in dry-run")

    monkeypatch.setattr(cli, "build_reddit_client", fail)
    rc = cli.main(["post", str(path), "--dry-run"])
    assert rc == 0
    out = capsys.readouterr().out
    assert "DRY-RUN" in out
    assert "bluetube 3.7.0 — co nowego" in out
    assert "What's new" in out


def test_cli_post_publishes_and_marks_draft(tmp_path, monkeypatch, capsys):
    from fakes import FakeRedditClient

    path = tmp_path / "draft.json"
    save_draft(path, json.loads(DRAFT_JSON))
    fake = FakeRedditClient()
    monkeypatch.setattr(cli, "build_reddit_client", lambda cfg: fake)
    for name, value in {
        "REDDIT_CLIENT_ID": "id",
        "REDDIT_CLIENT_SECRET": "secret",
        "REDDIT_USERNAME": "Bluety",
        "REDDIT_REFRESH_TOKEN": "refresh",
        "REDDIT_SUBREDDIT": "bluetube",
    }.items():
        monkeypatch.setenv(name, value)

    rc = cli.main(["post", str(path), "--lang", "pl"])
    assert rc == 0
    assert len(fake.published) == 1
    assert fake.published[0]["title"] == "bluetube 3.7.0 — co nowego"
    saved = json.loads(path.read_text(encoding="utf-8"))
    assert saved["posted"]["pl"]["id"] == "post-1"

    # second time without --force is refused
    rc = cli.main(["post", str(path), "--lang", "pl"])
    assert rc == 1
    assert "już opublikowany" in capsys.readouterr().out

    # --force publishes again
    rc = cli.main(["post", str(path), "--lang", "pl", "--force"])
    assert rc == 0
    assert len(fake.published) == 2
