"""Persistent state: seen item IDs and last run time."""

from __future__ import annotations

import json
from pathlib import Path

from .karma import _atomic_write_json


class State:
    def __init__(self, path: Path, max_seen: int = 2000) -> None:
        self.path = Path(path)
        self.max_seen = max_seen
        self.seen: list[str] = []
        self._seen_set: set[str] = set()
        self.last_run: float | None = None
        self._load()

    def _load(self) -> None:
        if not self.path.is_file():
            return
        try:
            raw = json.loads(self.path.read_text(encoding="utf-8"))
        except (OSError, json.JSONDecodeError):
            return
        if not isinstance(raw, dict):
            return
        seen = raw.get("seen")
        if isinstance(seen, list):
            self.seen = [str(item) for item in seen]
            self._seen_set = set(self.seen)
        last_run = raw.get("last_run")
        if isinstance(last_run, (int, float)):
            self.last_run = float(last_run)

    def is_seen(self, item_id: str) -> bool:
        return str(item_id) in self._seen_set

    def mark_seen(self, item_id: str) -> None:
        item_id = str(item_id)
        if item_id in self._seen_set:
            return
        self.seen.append(item_id)
        self._seen_set.add(item_id)
        if len(self.seen) > self.max_seen:
            self.seen = self.seen[-self.max_seen:]
            self._seen_set = set(self.seen)

    def save(self) -> None:
        _atomic_write_json(self.path, {"seen": self.seen, "last_run": self.last_run})
