import pytest

from bluety.model import ModelClient, ModelError
from bluety.prompt import SYSTEM_PROMPT, answer_messages, format_reply


def make_client(response=None, calls=None, api_key="test-key"):
    calls = calls if calls is not None else []

    def transport(url, headers, payload, timeout):
        calls.append({"url": url, "headers": headers, "payload": payload, "timeout": timeout})
        if isinstance(response, Exception):
            raise response
        return response

    client = ModelClient(
        "https://api.example.test/v1/",
        api_key,
        "qwen3-32b",
        timeout=30,
        transport=transport,
    )
    return client, calls


def test_chat_builds_openai_compatible_request():
    client, calls = make_client(
        {"choices": [{"message": {"role": "assistant", "content": "  Hello  "}}]}
    )
    messages = [{"role": "user", "content": "Hi"}]
    text = client.chat(messages, max_tokens=100, temperature=0.1)
    assert text == "Hello"
    assert len(calls) == 1
    call = calls[0]
    assert call["url"] == "https://api.example.test/v1/chat/completions"
    assert call["headers"]["Authorization"] == "Bearer test-key"
    assert call["payload"] == {
        "model": "qwen3-32b",
        "messages": messages,
        "max_tokens": 100,
        "temperature": 0.1,
    }


def test_endpoint_not_duplicated_when_base_has_chat_completions():
    client = ModelClient("https://x.test/v1/chat/completions", "k", "m")
    assert client.endpoint == "https://x.test/v1/chat/completions"


def test_missing_api_key_raises():
    client = ModelClient("https://x.test/v1", "", "m")
    with pytest.raises(ModelError):
        client.chat([{"role": "user", "content": "x"}])


def test_invalid_response_raises():
    client, _ = make_client({"unexpected": True})
    with pytest.raises(ModelError):
        client.chat([{"role": "user", "content": "x"}])


def test_transport_error_is_wrapped():
    client, _ = make_client(response=ModelError("boom"))
    with pytest.raises(ModelError, match="boom"):
        client.chat([{"role": "user", "content": "x"}])


def test_system_prompt_contains_bluetube_facts():
    for fact in [
        "Electron",
        "TypeScript",
        "AGPL-3.0-only",
        "github.com/kaitowicz/bluetube",
        "kaitowicz.github.io/bluetube",
        "r/bluetube",
        "discord.gg/EpcraG5WVM",
        "Bluety",
    ]:
        assert fact in SYSTEM_PROMPT
    assert "Nie wymyślaj faktów" in SYSTEM_PROMPT
    assert "nie wiesz" in SYSTEM_PROMPT


def test_answer_messages_sets_language_and_question():
    pl = answer_messages("Gdzie jest motyw?", "pl")
    assert pl[0]["role"] == "system"
    assert pl[0]["content"] == SYSTEM_PROMPT
    assert "Gdzie jest motyw?" in pl[1]["content"]
    assert "po polsku" in pl[1]["content"]

    en = answer_messages("Where is the theme?", "en")
    assert "Where is the theme?" in en[1]["content"]
    assert "Answer in English" in en[1]["content"]
    assert "po polsku" not in en[1]["content"]


def test_format_reply_adds_signature_and_disclosure():
    pl = format_reply("Motyw jest w Ustawieniach.", "pl")
    assert pl.startswith("Motyw jest w Ustawieniach.")
    assert "Jestem Bluety, bot AI r/bluetube." in pl
    assert "---" in pl

    en = format_reply("The theme is in Settings.", "en")
    assert en.startswith("The theme is in Settings.")
    assert "I'm Bluety, the r/bluetube AI bot." in en
