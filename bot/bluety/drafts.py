"""Draft generation (PL + EN) and post rendering."""

from __future__ import annotations

import json
import re
import subprocess
from datetime import datetime, timezone
from pathlib import Path

from .config import BOT_DIR
from .prompt import DRAFT_SYSTEM_PROMPT

MAX_SOURCE_CHARS = 12000
MAX_TITLE_CHARS = 300


class DraftError(RuntimeError):
    """Raised when the draft cannot be generated or parsed."""


class SourceError(RuntimeError):
    """Raised when the source text cannot be read."""


def _now_iso() -> str:
    return datetime.now(timezone.utc).replace(microsecond=0).isoformat()


def read_text_source(path: str | Path) -> tuple[str, str]:
    path = Path(path)
    try:
        text = path.read_text(encoding="utf-8")
    except OSError as exc:
        raise SourceError(f"Nie mogę przeczytać pliku {path}: {exc}") from exc
    if not text.strip():
        raise SourceError(f"Plik {path} jest pusty")
    return text, f"plik {path.name}"


def git_log_source(
    count: int = 15,
    repo_dir: str | Path | None = None,
    runner=subprocess.run,
) -> tuple[str, str]:
    repo = Path(repo_dir) if repo_dir else BOT_DIR
    args = [
        "git",
        "-C",
        str(repo),
        "log",
        f"-n{int(count)}",
        "--date=short",
        "--pretty=format:- %s (%h, %ad)",
    ]
    try:
        result = runner(args, capture_output=True, text=True, encoding="utf-8", check=True)
    except FileNotFoundError as exc:
        raise SourceError("Nie znaleziono gita w PATH") from exc
    except subprocess.CalledProcessError as exc:
        detail = (exc.stderr or "").strip()[:300]
        raise SourceError(f"git log nie powiódł się: {detail}") from exc
    text = (result.stdout or "").strip()
    if not text:
        raise SourceError("git log nie zwrócił żadnych commitów")
    return text, f"git log (ostatnie {int(count)} commitów)"


def parse_draft_response(raw: str) -> dict:
    """Parse the model output into {'pl': {'title', 'body'}, 'en': {...}}."""
    text = (raw or "").strip()
    if text.startswith("```"):
        text = re.sub(r"^```[a-zA-Z]*\s*", "", text)
        text = re.sub(r"\s*```$", "", text)
    data = None
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        start = text.find("{")
        end = text.rfind("}")
        if start != -1 and end > start:
            try:
                data = json.loads(text[start : end + 1])
            except json.JSONDecodeError:
                data = None
    if not isinstance(data, dict):
        raise DraftError("Model nie zwrócił poprawnego JSON z draftem")
    result: dict[str, dict[str, str]] = {}
    for lang in ("pl", "en"):
        part = data.get(lang)
        if not isinstance(part, dict):
            raise DraftError(f"W zwróconym JSON brakuje wersji '{lang}'")
        title = str(part.get("title") or "").strip()
        body = str(part.get("body") or "").strip()
        if not title or not body:
            raise DraftError(f"Wersja '{lang}' musi mieć niepuste title i body")
        if len(title) > MAX_TITLE_CHARS:
            title = title[: MAX_TITLE_CHARS - 1].rstrip() + "…"
        result[lang] = {"title": title, "body": body}
    return result


def generate_draft(model, source_text: str, source_label: str) -> dict:
    """Ask the model for a PL+EN draft. Returns the draft dict."""
    if not source_text.strip():
        raise SourceError("Brak treści źródłowej do wygenerowania drafta")
    user_content = (
        f"Źródło: {source_label}\n\n"
        "Notatki:\n"
        f"{source_text[:MAX_SOURCE_CHARS]}"
    )
    messages = [
        {"role": "system", "content": DRAFT_SYSTEM_PROMPT},
        {"role": "user", "content": user_content},
    ]
    raw = model.chat(messages, max_tokens=2500, temperature=0.3)
    langs = parse_draft_response(raw)
    return {
        "source": source_label,
        "created_at": _now_iso(),
        "pl": langs["pl"],
        "en": langs["en"],
        "posted": {},
    }


def render_post(draft: dict, lang: str = "both") -> tuple[str, str]:
    """Return (title, body) for publication. 'both' = one post with PL and EN sections."""
    if lang not in ("both", "pl", "en"):
        raise ValueError(f"Nieznany język: {lang}")
    if lang == "pl":
        return draft["pl"]["title"], draft["pl"]["body"]
    if lang == "en":
        return draft["en"]["title"], draft["en"]["body"]
    title = draft["pl"]["title"]
    body = (
        f"{draft['pl']['body'].rstrip()}\n\n---\n\n"
        f"**{draft['en']['title']}**\n\n"
        f"{draft['en']['body'].rstrip()}"
    )
    return title, body


def save_draft(path: str | Path, draft: dict) -> Path:
    path = Path(path)
    path.parent.mkdir(parents=True, exist_ok=True)
    path.write_text(json.dumps(draft, ensure_ascii=False, indent=2) + "\n", encoding="utf-8")
    return path


def load_draft(path: str | Path) -> dict:
    path = Path(path)
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except OSError as exc:
        raise DraftError(f"Nie mogę przeczytać drafta {path}: {exc}") from exc
    except json.JSONDecodeError as exc:
        raise DraftError(f"Draft {path} to niepoprawny JSON: {exc}") from exc
    if not isinstance(data, dict) or "pl" not in data or "en" not in data:
        raise DraftError("Draft musi mieć sekcje 'pl' i 'en'")
    for lang in ("pl", "en"):
        part = data.get(lang)
        if not isinstance(part, dict) or not part.get("title") or not part.get("body"):
            raise DraftError(f"Sekcja '{lang}' w drafcie musi mieć title i body")
    data.setdefault("posted", {})
    return data
