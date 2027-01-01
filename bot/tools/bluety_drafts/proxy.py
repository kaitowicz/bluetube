"""Klient Cloudflare Workera (proxy w formacie OpenAI chat completions)."""

from __future__ import annotations

import json
import urllib.error
import urllib.parse
import urllib.request
from typing import Any


class ProxyError(RuntimeError):
    """Błąd połączenia z proxy lub niepoprawna odpowiedź."""


class ProxyClient:
    """Wysyła czat do Workera; Worker dokleja klucz modelu i przekazuje dalej."""

    def __init__(self, worker_url: str, worker_secret: str, model: str, timeout: float = 90.0) -> None:
        self.worker_url = worker_url.strip().rstrip("/")
        self.worker_secret = worker_secret
        self.model = model
        self.timeout = timeout

    def _validate_url(self) -> None:
        parsed = urllib.parse.urlparse(self.worker_url)
        if parsed.scheme not in ("https", "http") or not parsed.netloc:
            raise ProxyError(f"Niepoprawny WORKER_URL: {self.worker_url!r}")
        if parsed.scheme == "http" and parsed.hostname not in ("localhost", "127.0.0.1"):
            raise ProxyError("WORKER_URL musi używać https (http tylko dla localhost)")

    def chat(
        self,
        messages: list[dict[str, str]],
        *,
        max_tokens: int | None = None,
        temperature: float | None = None,
    ) -> str:
        self._validate_url()
        payload: dict[str, Any] = {"model": self.model, "messages": messages}
        if max_tokens is not None:
            payload["max_tokens"] = max_tokens
        if temperature is not None:
            payload["temperature"] = temperature
        data = json.dumps(payload).encode("utf-8")
        request = urllib.request.Request(
            self.worker_url,
            data=data,
            method="POST",
            headers={
                "Content-Type": "application/json",
                "X-Bluety-Secret": self.worker_secret,
            },
        )
        try:
            with urllib.request.urlopen(request, timeout=self.timeout) as response:
                raw = response.read().decode("utf-8")
        except urllib.error.HTTPError as exc:
            try:
                detail = exc.read().decode("utf-8", errors="replace")[:500]
            except Exception:
                detail = ""
            raise ProxyError(f"Proxy HTTP {exc.code}: {detail}") from exc
        except urllib.error.URLError as exc:
            raise ProxyError(f"Nie mogę połączyć się z proxy: {exc.reason}") from exc
        except TimeoutError as exc:
            raise ProxyError("Proxy nie odpowiedziało w czasie (timeout)") from exc
        try:
            parsed = json.loads(raw)
        except json.JSONDecodeError as exc:
            raise ProxyError(f"Proxy zwróciło niepoprawny JSON: {raw[:200]}") from exc
        try:
            content = parsed["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            raise ProxyError(f"Nieoczekiwana odpowiedź modelu: {raw[:200]}") from exc
        if content is None:
            return ""
        if not isinstance(content, str):
            raise ProxyError("Model zwrócił treść, która nie jest tekstem")
        return content.strip()
