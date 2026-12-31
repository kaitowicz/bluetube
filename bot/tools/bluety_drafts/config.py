"""Konfiguracja narzędzi draftów z env / pliku .env (bez zewnętrznych bibliotek)."""

from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path
from typing import Mapping

TOOLS_DIR = Path(__file__).resolve().parent.parent
BOT_DIR = TOOLS_DIR.parent


class ConfigError(ValueError):
    """Brakuje wymaganej konfiguracji."""


def load_dotenv(*paths: Path) -> None:
    """Wczytaj proste linie KEY=VALUE z plików .env bez nadpisywania env."""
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
    return default if value is None else str(value).strip()


@dataclass(frozen=True)
class ProxyConfig:
    worker_url: str
    worker_secret: str
    model: str
    timeout: float = 90.0


def proxy_config_from_env(env: Mapping[str, str] | None = None) -> ProxyConfig:
    src = os.environ if env is None else env
    worker_url = _get(src, "WORKER_URL")
    worker_secret = _get(src, "WORKER_SECRET")
    missing = []
    if not worker_url:
        missing.append("WORKER_URL")
    if not worker_secret:
        missing.append("WORKER_SECRET")
    if missing:
        raise ConfigError(
            "Brakuje zmiennych środowiskowych: " + ", ".join(missing)
            + " (ustaw je w bot/.env albo w środowisku)"
        )
    model = _get(src, "MODEL_NAME", "qwen3-32b") or "qwen3-32b"
    timeout_raw = _get(src, "MODEL_TIMEOUT", "90") or "90"
    try:
        timeout = float(timeout_raw)
    except ValueError as exc:
        raise ConfigError(f"MODEL_TIMEOUT musi być liczbą (jest: {timeout_raw!r})") from exc
    return ProxyConfig(worker_url=worker_url, worker_secret=worker_secret, model=model, timeout=timeout)
