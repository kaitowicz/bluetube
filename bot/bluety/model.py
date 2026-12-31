"""OpenAI-compatible chat completions client (Groq, Kaggle, local, etc.)."""

from __future__ import annotations

import json
import urllib.error
import urllib.request
from typing import Any, Callable


class ModelError(RuntimeError):
    """Raised when the model endpoint fails or returns an invalid response."""


Transport = Callable[[str, dict[str, str], dict[str, Any], float], dict[str, Any]]


def _urllib_transport(
    url: str, headers: dict[str, str], payload: dict[str, Any], timeout: float
) -> dict[str, Any]:
    data = json.dumps(payload).encode("utf-8")
    request = urllib.request.Request(url, data=data, headers=headers, method="POST")
    try:
        with urllib.request.urlopen(request, timeout=timeout) as response:
            raw = response.read().decode("utf-8")
    except urllib.error.HTTPError as exc:
        try:
            detail = exc.read().decode("utf-8", errors="replace")[:500]
        except Exception:
            detail = ""
        raise ModelError(f"Model HTTP {exc.code}: {detail}") from exc
    except urllib.error.URLError as exc:
        raise ModelError(f"Nie mogę połączyć się z modelem: {exc.reason}") from exc
    except TimeoutError as exc:
        raise ModelError("Model nie odpowiedział w czasie (timeout)") from exc
    try:
        return json.loads(raw)
    except json.JSONDecodeError as exc:
        raise ModelError(f"Model zwrócił niepoprawny JSON: {raw[:200]}") from exc


class ModelClient:
    """Minimal client for the /chat/completions endpoint."""

    def __init__(
        self,
        base_url: str,
        api_key: str,
        model: str,
        *,
        timeout: float = 90.0,
        transport: Transport | None = None,
    ) -> None:
        self.base_url = base_url.rstrip("/")
        self.api_key = api_key
        self.model = model
        self.timeout = timeout
        self._transport = transport or _urllib_transport

    @property
    def endpoint(self) -> str:
        if self.base_url.endswith("/chat/completions"):
            return self.base_url
        return self.base_url + "/chat/completions"

    def chat(
        self,
        messages: list[dict[str, str]],
        *,
        max_tokens: int | None = None,
        temperature: float | None = None,
    ) -> str:
        if not self.api_key:
            raise ModelError("Brak MODEL_API_KEY")
        payload: dict[str, Any] = {"model": self.model, "messages": messages}
        if max_tokens is not None:
            payload["max_tokens"] = max_tokens
        if temperature is not None:
            payload["temperature"] = temperature
        headers = {
            "Content-Type": "application/json",
            "Authorization": f"Bearer {self.api_key}",
        }
        data = self._transport(self.endpoint, headers, payload, self.timeout)
        try:
            content = data["choices"][0]["message"]["content"]
        except (KeyError, IndexError, TypeError) as exc:
            raise ModelError(f"Nieoczekiwana odpowiedź modelu: {str(data)[:200]}") from exc
        if content is None:
            return ""
        if not isinstance(content, str):
            raise ModelError("Model zwrócił treść, która nie jest tekstem")
        return content.strip()
