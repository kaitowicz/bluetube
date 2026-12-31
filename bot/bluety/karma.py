"""Karma gate: AI answers only for users with enough karma on the subreddit."""

from __future__ import annotations

import json
import os
import tempfile
import time
from dataclasses import dataclass
from pathlib import Path
from typing import Callable


@dataclass(frozen=True)
class KarmaStatus:
    username: str
    karma: int
    threshold: int
    from_cache: bool = False

    @property
    def allowed(self) -> bool:
        return self.karma >= self.threshold

    @property
    def missing(self) -> int:
        return max(0, self.threshold - self.karma)


def _atomic_write_json(path: Path, data) -> None:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    fd, tmp = tempfile.mkstemp(dir=str(path.parent), prefix=path.name + ".", suffix=".tmp")
    try:
        with os.fdopen(fd, "w", encoding="utf-8") as handle:
            json.dump(data, handle, ensure_ascii=False, indent=2)
        os.replace(tmp, path)
    finally:
        if os.path.exists(tmp):
            try:
                os.remove(tmp)
            except OSError:
                pass


class KarmaCache:
    """JSON file cache: {username_lower: {"karma": int, "updated_at": float}}."""

    def __init__(self, path: Path) -> None:
        self.path = Path(path)
        self._data: dict[str, dict] = {}
        self._load()

    def _load(self) -> None:
        if not self.path.is_file():
            return
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            self._data = {}
            return
        if isinstance(raw, dict):
            self._data = {
                str(k).lower(): v
                for k, v in raw.items()
                if isinstance(v, dict) and "karma" in v
            }

    def _save(self) -> None:
        _atomic_write_json(self.path, self._data)

    def get(self, username: str, ttl: float, now: float) -> int | None:
        entry = self._data.get(username.lower())
        if not entry:
            return None
        try:
            updated_at = float(entry.get("updated_at", 0))
            karma = int(entry["karma"])
        except (TypeError, ValueError):
            return None
        if ttl > 0 and now - updated_at > ttl:
            return None
        return karma

    def get_stale(self, username: str) -> int | None:
        entry = self._data.get(username.lower())
        if not entry:
            return None
        try:
            return int(entry["karma"])
        except (TypeError, ValueError):
            return None

    def set(self, username: str, karma: int, now: float) -> None:
        self._data[username.lower()] = {"karma": int(karma), "updated_at": float(now)}
        self._save()


class KarmaGate:
    """Checks karma using a cache; refetches when the entry is missing or stale."""

    def __init__(
        self,
        cache: KarmaCache,
        fetcher: Callable[[str], int],
        threshold: int,
        ttl: float = 3600,
        clock: Callable[[], float] = time.time,
    ) -> None:
        self.cache = cache
        self.fetcher = fetcher
        self.threshold = threshold
        self.ttl = ttl
        self.clock = clock

    def check(self, username: str) -> KarmaStatus:
        now = self.clock()
        karma = self.cache.get(username, self.ttl, now)
        if karma is not None:
            return KarmaStatus(username, karma, self.threshold, from_cache=True)
        try:
            karma = int(self.fetcher(username))
        except Exception:
            stale = self.cache.get_stale(username)
            if stale is not None:
                return KarmaStatus(username, stale, self.threshold, from_cache=True)
            raise
        self.cache.set(username, karma, now)
        return KarmaStatus(username, karma, self.threshold, from_cache=False)
