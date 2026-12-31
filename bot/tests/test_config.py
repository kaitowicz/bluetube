import pytest

from bluety.config import Config, ConfigError, load_dotenv


def base_env():
    return {
        "REDDIT_CLIENT_ID": "cid",
        "REDDIT_CLIENT_SECRET": "csecret",
        "REDDIT_USERNAME": "Bluety",
        "REDDIT_REFRESH_TOKEN": "refresh",
        "MODEL_BASE_URL": "https://api.groq.com/openai/v1",
        "MODEL_API_KEY": "key",
        "MODEL_NAME": "openai/gpt-oss-120b",
    }


def test_defaults():
    cfg = Config.from_env(base_env(), need_reddit=True, need_model=True)
    assert cfg.reddit.subreddit == "bluetube"
    assert cfg.reddit.refresh_token == "refresh"
    assert cfg.model.base_url == "https://api.groq.com/openai/v1"
    assert cfg.model.name == "openai/gpt-oss-120b"
    assert cfg.min_karma == 20
    assert cfg.poll_interval == 120
    assert cfg.karma_cache_ttl == 3600
    assert cfg.karma_fetch_limit is None
    assert cfg.lookback_minutes == 120
    assert cfg.state_file.name == "state.json"
    assert cfg.karma_cache_file.name == "karma_cache.json"


def test_overrides_from_env():
    env = base_env()
    env.update(
        {
            "REDDIT_SUBREDDIT": "r/bluetube",
            "MODEL_BASE_URL": "https://kaggle.example/v1",
            "MODEL_NAME": "qwen3-32b",
            "BLUETY_MIN_KARMA": "5",
            "POLL_INTERVAL": "30",
            "BLUETY_KARMA_CACHE_TTL": "60",
            "BLUETY_KARMA_FETCH_LIMIT": "200",
            "BLUETY_DATA_DIR": "/tmp/bluety-data",
        }
    )
    cfg = Config.from_env(env, need_reddit=True, need_model=True)
    assert cfg.reddit.subreddit == "bluetube"
    assert cfg.model.base_url == "https://kaggle.example/v1"
    assert cfg.model.name == "qwen3-32b"
    assert cfg.min_karma == 5
    assert cfg.poll_interval == 30
    assert cfg.karma_cache_ttl == 60
    assert cfg.karma_fetch_limit == 200
    assert str(cfg.data_dir).replace("\\", "/").endswith("bluety-data")


def test_missing_model_vars_raise_only_when_needed():
    env = base_env()
    del env["MODEL_API_KEY"]
    cfg = Config.from_env(env, need_reddit=False, need_model=False)
    assert cfg.model is None
    with pytest.raises(ConfigError, match="MODEL_API_KEY"):
        Config.from_env(env, need_model=True)


def test_missing_reddit_vars_raise():
    env = base_env()
    del env["REDDIT_CLIENT_SECRET"]
    with pytest.raises(ConfigError, match="REDDIT_CLIENT_SECRET"):
        Config.from_env(env, need_reddit=True)


def test_password_is_accepted_when_no_refresh_token():
    env = base_env()
    del env["REDDIT_REFRESH_TOKEN"]
    env["REDDIT_PASSWORD"] = "secret"
    cfg = Config.from_env(env, need_reddit=True)
    assert cfg.reddit.refresh_token == ""
    assert cfg.reddit.password == "secret"


def test_refresh_token_or_password_required():
    env = base_env()
    del env["REDDIT_REFRESH_TOKEN"]
    with pytest.raises(ConfigError, match="REDDIT_REFRESH_TOKEN"):
        Config.from_env(env, need_reddit=True)


def test_invalid_int_raises():
    env = base_env()
    env["BLUETY_MIN_KARMA"] = "dużo"
    with pytest.raises(ConfigError, match="BLUETY_MIN_KARMA"):
        Config.from_env(env)


def test_user_agent_defaults_to_username():
    cfg = Config.from_env(base_env(), need_reddit=True)
    assert cfg.reddit.user_agent == "bluety-bot/0.1 by u/Bluety"


def test_load_dotenv(tmp_path, monkeypatch):
    monkeypatch.delenv("BLUETY_TEST_A", raising=False)
    monkeypatch.delenv("BLUETY_TEST_B", raising=False)
    monkeypatch.delenv("BLUETY_TEST_C", raising=False)
    monkeypatch.setenv("BLUETY_TEST_C", "from-env")
    env_file = tmp_path / ".env"
    env_file.write_text(
        "# komentarz\n"
        "BLUETY_TEST_A=value\n"
        'export BLUETY_TEST_B="quoted value"\n'
        "BLUETY_TEST_C=should-not-override\n"
        "BLUETY_TEST_A=value # inline comment\n"
        "BAD LINE WITHOUT EQUALS\n",
        encoding="utf-8",
    )
    load_dotenv(env_file)
    import os

    assert os.environ["BLUETY_TEST_A"] == "value"
    assert os.environ["BLUETY_TEST_B"] == "quoted value"
    assert os.environ["BLUETY_TEST_C"] == "from-env"
