"""Configuration from environment variables (and an optional .env file)."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Mapping

BOT_DIR = Path(__file__).resolve().parent.parent


class ConfigError(ValueError):
    """Raised when required configuration is missing or invalid."""


def load_dotenv(*paths: Path) -> None:
    """Load simple KEY=VALUE lines from .env files without overriding real env vars."""
    for path in paths:
        path = Path(path)
        if not path.is_file():
            continue
        for raw in path.read_text(encoding="utf-8").splitlines():
            line = raw.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            if line.startswith("export "):
                line = line[len("export "):].lstrip()
            key, value = line.split("=", 1)
            key = key.strip()
            value = value.strip()
            if len(value) >= 2 and value[0] == value[-1] and value[0] in "\"'":
                value = value[1:-1]
            elif " #" in value:
                value = value.split(" #", 1)[0].strip()
            if key and key not in os.environ:
                os.environ[key] = value


def _get(env: Mapping[str, str], name: str, default: str = "") -> str:
    value = env.get(name)
    if value is None:
        return default
    return str(value).strip()


def _get_int(env: Mapping[str, str], name: str, default: int) -> int:
    raw = _get(env, name)
    if raw == "":
        return default
    try:
        return int(raw)
    except ValueError as exc:
        raise ConfigError(f"{name} musi być liczbą całkowitą (jest: {raw!r})") from exc


@dataclass(frozen=True)
class ModelConfig:
    base_url: str
    api_key: str
    name: str
    timeout: float = 90.0


@dataclass(frozen=True)
class RedditConfig:
    client_id: str
    client_secret: str
    username: str
    password: str
    refresh_token: str
    user_agent: str
    subreddit: str


@dataclass(frozen=True)
class Config:
    reddit: RedditConfig | None
    model: ModelConfig | None
    min_karma: int
    poll_interval: int
    karma_cache_ttl: int
    karma_fetch_limit: int | None
    data_dir: Path
    lookback_minutes: int
    comment_limit: int
    post_limit: int

    @property
    def state_file(self) -> Path:
        return self.data_dir / "state.json"

    @property
    def karma_cache_file(self) -> Path:
        return self.data_dir / "karma_cache.json"

    @classmethod
    def from_env(
        cls,
        env: Mapping[str, str] | None = None,
        *,
        need_reddit: bool = False,
        need_model: bool = False,
    ) -> "Config":
        src: Mapping[str, str] = os.environ if env is None else env

        data_dir_raw = _get(src, "BLUETY_DATA_DIR")
        data_dir = Path(data_dir_raw) if data_dir_raw else BOT_DIR / "data"

        fetch_limit = _get_int(src, "BLUETY_KARMA_FETCH_LIMIT", 0)

        model = None
        model_missing = [
            name
            for name in ("MODEL_BASE_URL", "MODEL_API_KEY", "MODEL_NAME")
            if not _get(src, name)
        ]
        if not model_missing:
            model = ModelConfig(
                base_url=_get(src, "MODEL_BASE_URL"),
                api_key=_get(src, "MODEL_API_KEY"),
                name=_get(src, "MODEL_NAME"),
                timeout=float(_get_int(src, "MODEL_TIMEOUT", 90)),
            )
        elif need_model:
            raise ConfigError(
                "Brakuje zmiennych środowiskowych modelu: " + ", ".join(model_missing)
            )

        reddit = None
        client_id = _get(src, "REDDIT_CLIENT_ID")
        client_secret = _get(src, "REDDIT_CLIENT_SECRET")
        username = _get(src, "REDDIT_USERNAME")
        password = _get(src, "REDDIT_PASSWORD")
        refresh_token = _get(src, "REDDIT_REFRESH_TOKEN")
        subreddit = _get(src, "REDDIT_SUBREDDIT", "bluetube") or "bluetube"
        subreddit = subreddit.removeprefix("r/").strip("/")

        reddit_missing: list[str] = []
        if not client_id:
            reddit_missing.append("REDDIT_CLIENT_ID")
        if not client_secret:
            reddit_missing.append("REDDIT_CLIENT_SECRET")
        if not username:
            reddit_missing.append("REDDIT_USERNAME")
        if not refresh_token and not password:
            reddit_missing.append("REDDIT_REFRESH_TOKEN (albo REDDIT_PASSWORD)")

        if not reddit_missing:
            reddit = RedditConfig(
                client_id=client_id,
                client_secret=client_secret,
                username=username,
                password=password,
                refresh_token=refresh_token,
                user_agent=_get(src, "REDDIT_USER_AGENT")
                or f"bluety-bot/0.1 by u/{username}",
                subreddit=subreddit,
            )
        elif need_reddit:
            raise ConfigError(
                "Brakuje zmiennych środowiskowych Reddita: " + ", ".join(reddit_missing)
            )

        return cls(
            reddit=reddit,
            model=model,
            min_karma=_get_int(src, "BLUETY_MIN_KARMA", 20),
            poll_interval=_get_int(src, "POLL_INTERVAL", 120),
            karma_cache_ttl=_get_int(src, "BLUETY_KARMA_CACHE_TTL", 3600),
            karma_fetch_limit=fetch_limit if fetch_limit > 0 else None,
            data_dir=data_dir,
            lookback_minutes=_get_int(src, "BLUETY_LOOKBACK_MINUTES", 120),
            comment_limit=_get_int(src, "BLUETY_COMMENT_LIMIT", 100),
            post_limit=_get_int(src, "BLUETY_POST_LIMIT", 50),
        )
