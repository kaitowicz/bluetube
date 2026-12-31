"""Bot logic: find comments/posts to answer, apply karma gate, reply or dry-run."""

from __future__ import annotations

import logging
import re
import time
from dataclasses import dataclass

from .language import detect_language
from .model import ModelError
from .prompt import answer_messages, format_reply, karma_gate_message

log = logging.getLogger("bluety")

TRIGGER_RE = re.compile(r"(!bluety\b|(?<![\w/])u/bluety\b)[,.:;?-]*", re.IGNORECASE)
QUESTION_FLAIR = "pytanie"


class ReplyError(RuntimeError):
    """Raised when posting a reply fails."""


@dataclass
class ReplyResult:
    kind: str  # "comment" or "post"
    item_id: str
    author: str | None
    lang: str
    action: str  # "replied" or "dry-run"
    gated: bool
    body: str

    def preview(self) -> str:
        target = "komentarz" if self.kind == "comment" else "post"
        mode = "DRY-RUN (nie opublikowano)" if self.action == "dry-run" else "OPUBLIKOWANO"
        gate = " [brama karmy]" if self.gated else ""
        return (
            f"[{mode}] {target} {self.item_id} od u/{self.author} ({self.lang}){gate}\n"
            f"{self.body}\n"
        )


def _author_name(item) -> str | None:
    author = getattr(item, "author", None)
    if author is None:
        return None
    name = getattr(author, "name", None)
    if not name and isinstance(author, str):
        name = author
    return name or None


def extract_question(body: str) -> str:
    """Remove the trigger (!bluety or u/Bluety) and return the remaining question."""
    cleaned = TRIGGER_RE.sub(" ", body or "", count=1)
    cleaned = re.sub(r"\s+", " ", cleaned)
    return cleaned.strip()


class Bluety:
    def __init__(
        self,
        reddit,
        model,
        gate,
        state,
        *,
        bot_username: str,
        subreddit: str = "bluetube",
        lookback_minutes: int = 120,
        comment_limit: int = 100,
        post_limit: int = 50,
        dry_run: bool = False,
        clock=None,
    ) -> None:
        self.reddit = reddit
        self.model = model
        self.gate = gate
        self.state = state
        self.bot_username = bot_username
        self.subreddit = subreddit.removeprefix("r/").strip("/")
        self.lookback_minutes = lookback_minutes
        self.comment_limit = comment_limit
        self.post_limit = post_limit
        self.dry_run = dry_run
        self.clock = clock or time.time

    def _answer(self, text: str, lang: str, context: str | None = None) -> str:
        messages = answer_messages(text, lang, context)
        answer = self.model.chat(messages, max_tokens=600, temperature=0.2)
        return format_reply(answer, lang)

    def _build_reply(self, question: str, author: str, lang: str, context: str | None):
        status = self.gate.check(author)
        if not status.allowed:
            return format_reply(karma_gate_message(status, lang), lang), True
        return self._answer(question, lang, context), False

    def handle_comment(self, comment, dry_run: bool | None = None) -> ReplyResult | None:
        dry = self.dry_run if dry_run is None else dry_run
        author = _author_name(comment)
        if not author or author.lower() == self.bot_username.lower():
            return None
        if self.state.is_seen(str(comment.id)):
            return None
        body = getattr(comment, "body", "") or ""
        if not TRIGGER_RE.search(body):
            return None
        question = extract_question(body)
        if not question:
            return None
        lang = detect_language(question)
        title = getattr(comment, "link_title", None)
        context = f"Komentarz pod postem na r/{self.subreddit}: {title}" if title else None
        reply_text, gated = self._build_reply(question, author, lang, context)
        if not dry:
            try:
                comment.reply(reply_text)
            except Exception as exc:
                raise ReplyError(f"Nie mogę odpowiedzieć na komentarz {comment.id}: {exc}") from exc
            self.state.mark_seen(str(comment.id))
        return ReplyResult(
            kind="comment",
            item_id=str(comment.id),
            author=author,
            lang=lang,
            action="dry-run" if dry else "replied",
            gated=gated,
            body=reply_text,
        )

    def handle_post(self, post, dry_run: bool | None = None) -> ReplyResult | None:
        dry = self.dry_run if dry_run is None else dry_run
        author = _author_name(post)
        if not author or author.lower() == self.bot_username.lower():
            return None
        if self.state.is_seen(str(post.id)):
            return None
        flair = (getattr(post, "link_flair_text", None) or "").strip()
        if flair.casefold() != QUESTION_FLAIR:
            return None
        title = getattr(post, "title", "") or ""
        selftext = getattr(post, "selftext", "") or ""
        question = f"{title}\n\n{selftext}".strip()
        if not question:
            return None
        lang = detect_language(question)
        context = f"Post na r/{self.subreddit} z flairem {flair}"
        reply_text, gated = self._build_reply(question, author, lang, context)
        if not dry:
            try:
                post.reply(reply_text)
            except Exception as exc:
                raise ReplyError(f"Nie mogę odpowiedzieć na post {post.id}: {exc}") from exc
            self.state.mark_seen(str(post.id))
        return ReplyResult(
            kind="post",
            item_id=str(post.id),
            author=author,
            lang=lang,
            action="dry-run" if dry else "replied",
            gated=gated,
            body=reply_text,
        )

    def run_once(self, dry_run: bool | None = None, now: float | None = None) -> list[ReplyResult]:
        """Process recent comments and posts once. Returns replies made (or would be made)."""
        dry = self.dry_run if dry_run is None else dry_run
        now = self.clock() if now is None else now
        if self.state.last_run is not None:
            since = self.state.last_run
        else:
            since = now - self.lookback_minutes * 60

        results: list[ReplyResult] = []
        comments = list(self.reddit.recent_comments(limit=self.comment_limit))
        posts = list(self.reddit.recent_posts(limit=self.post_limit))

        items: list[tuple[str, object]] = [("comment", c) for c in comments]
        items += [("post", p) for p in posts]
        items = [
            (kind, item)
            for kind, item in items
            if float(getattr(item, "created_utc", 0) or 0) >= since
        ]
        items.sort(key=lambda pair: float(getattr(pair[1], "created_utc", 0) or 0))

        for kind, item in items:
            try:
                if kind == "comment":
                    result = self.handle_comment(item, dry)
                else:
                    result = self.handle_post(item, dry)
            except (ModelError, ReplyError) as exc:
                log.warning("Pomijam %s %s: %s", kind, getattr(item, "id", "?"), exc)
                continue
            except Exception as exc:  # karma fetch or unexpected API error: skip this item
                log.warning("Błąd przy %s %s: %s", kind, getattr(item, "id", "?"), exc)
                continue
            if result is not None:
                results.append(result)

        if not dry:
            self.state.last_run = now
            self.state.save()
        return results
