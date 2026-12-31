"""Simple Polish/English language detection."""

from __future__ import annotations

import re

PL_CHARS = set("ąćęłńóśźżĄĆĘŁŃÓŚŹŻ")

PL_WORDS = {
    "jest", "jak", "czy", "nie", "co", "że", "się", "dla", "ale", "gdzie",
    "kiedy", "dlaczego", "czemu", "mam", "mogę", "można", "proszę", "dziękuję",
    "dzieki", "dzięki", "jaki", "jaka", "jakie", "do", "od", "po", "za",
    "przez", "ten", "ta", "te", "kto", "lub", "albo", "bardzo", "tylko",
    "jeszcze", "już", "błąd", "blad", "problem", "działa", "dziala", "wersja",
    "pobrać", "pobrac", "zainstalować", "zainstalowac", "ustawić", "ustawic",
    "muzyka", "utwór", "utwor", "piosenka", "pomoc", "pomocy", "hej", "cześć",
    "czesc", "witam", "siema", "może", "mozna", "trzeba", "gdzie", "skąd",
    "skad", "nowy", "nowa", "w", "z", "na", "to", "mi", "ci", "go", "ich",
}

EN_WORDS = {
    "the", "is", "are", "how", "does", "do", "can", "could", "i", "my", "you",
    "your", "what", "why", "when", "where", "which", "who", "hello", "hi",
    "hey", "please", "thanks", "thank", "help", "with", "for", "and", "but",
    "not", "this", "that", "it", "a", "an", "to", "of", "in", "on", "at",
    "work", "works", "working", "install", "installer", "download", "error",
    "bug", "issue", "fix", "support", "playlist", "song", "music", "app",
    "need", "want", "anyone", "someone", "have", "has", "be", "there",
}

_WORD_RE = re.compile(r"[a-zA-ZąćęłńóśźżĄĆĘŁŃÓŚŹŻ]+")


def detect_language(text: str) -> str:
    """Return "pl" or "en". Falls back to "pl" when the text gives no signal."""
    if not text:
        return "pl"
    if any(ch in PL_CHARS for ch in text):
        return "pl"
    words = [w.lower() for w in _WORD_RE.findall(text)]
    pl = sum(1 for w in words if w in PL_WORDS)
    en = sum(1 for w in words if w in EN_WORDS)
    if pl > en:
        return "pl"
    if en > pl:
        return "en"
    if en > 0:
        return "en"
    return "pl"
