"""CLI: python -m bluety draft|post|run"""

from __future__ import annotations

import argparse
import logging
import sys
import time
from datetime import datetime, timezone
from pathlib import Path

from .bot import Bluety
from .config import BOT_DIR, Config, ConfigError, load_dotenv
from .drafts import (
    DraftError,
    SourceError,
    generate_draft,
    git_log_source,
    load_draft,
    read_text_source,
    render_post,
    save_draft,
)
from .karma import KarmaCache, KarmaGate
from .model import ModelClient, ModelError
from .reddit import RedditClient, build_reddit
from .state import State


def build_model(cfg: Config) -> ModelClient:
    assert cfg.model is not None
    return ModelClient(
        cfg.model.base_url,
        cfg.model.api_key,
        cfg.model.name,
        timeout=cfg.model.timeout,
    )


def build_reddit_client(cfg: Config) -> RedditClient:
    assert cfg.reddit is not None
    return RedditClient(build_reddit(cfg.reddit), cfg.reddit.subreddit)


def _collect_source(args) -> tuple[str, str]:
    chosen = [
        args.from_file is not None,
        args.text is not None,
        args.git_log is not None,
        args.release_notes is not None,
    ]
    if sum(chosen) != 1:
        raise SourceError(
            "Podaj dokładnie jedno źródło: --from-file PLIK, --text TEKST, "
            "--git-log [N] albo --release-notes PLIK"
        )
    if args.from_file is not None:
        return read_text_source(args.from_file)
    if args.text is not None:
        if not args.text.strip():
            raise SourceError("--text jest pusty")
        return args.text, "tekst z linii poleceń"
    if args.git_log is not None:
        return git_log_source(count=args.git_log)
    return read_text_source(args.release_notes)


def cmd_draft(args) -> int:
    text, label = _collect_source(args)
    cfg = Config.from_env(need_model=True)
    model = build_model(cfg)
    draft = generate_draft(model, text, label)
    if args.out:
        out = Path(args.out)
    else:
        stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
        out = BOT_DIR / "drafts" / f"draft-{stamp}.json"
    save_draft(out, draft)
    print(f"Zapisano draft: {out}")
    print(f"PL: {draft['pl']['title']}")
    print(f"EN: {draft['en']['title']}")
    print("Sprawdź i popraw plik, potem opublikuj:")
    print(f'  python -m bluety post "{out}"')
    return 0


def cmd_post(args) -> int:
    draft = load_draft(args.path)
    title, body = render_post(draft, args.lang)
    if args.dry_run:
        print("[DRY-RUN] Nie publikuję. Post wyglądałby tak:")
        print(f"Tytuł: {title}")
        print("---")
        print(body)
        return 0
    posted = draft.setdefault("posted", {})
    if posted.get(args.lang) and not args.force:
        print(
            f"Ten draft był już opublikowany ({args.lang}): {posted[args.lang]}. "
            "Użyj --force, żeby opublikować ponownie."
        )
        return 1
    cfg = Config.from_env(need_reddit=True)
    client = build_reddit_client(cfg)
    submission = client.publish_post(title, body)
    info = {
        "id": getattr(submission, "id", ""),
        "url": getattr(submission, "url", ""),
        "at": datetime.now(timezone.utc).replace(microsecond=0).isoformat(),
    }
    posted[args.lang] = info
    save_draft(args.path, draft)
    print(f"Opublikowano na r/{cfg.reddit.subreddit}: {info['url'] or info['id']}")
    return 0


def _print_results(results) -> None:
    for result in results:
        print(result.preview(), flush=True)
    if not results:
        print("Brak nowych pytań do obsłużenia.", flush=True)


def cmd_run(args) -> int:
    cfg = Config.from_env(need_reddit=True, need_model=True)
    model = build_model(cfg)
    client = build_reddit_client(cfg)
    cache = KarmaCache(cfg.karma_cache_file)
    gate = KarmaGate(
        cache,
        lambda username: client.fetch_karma(username, limit=cfg.karma_fetch_limit),
        threshold=cfg.min_karma,
        ttl=cfg.karma_cache_ttl,
    )
    state = State(cfg.state_file)
    bot = Bluety(
        client,
        model,
        gate,
        state,
        bot_username=cfg.reddit.username,
        subreddit=cfg.reddit.subreddit,
        lookback_minutes=cfg.lookback_minutes,
        comment_limit=cfg.comment_limit,
        post_limit=cfg.post_limit,
        dry_run=args.dry_run,
    )
    if args.once:
        _print_results(bot.run_once(dry_run=args.dry_run))
        return 0
    print(
        f"Bluety startuje na r/{cfg.reddit.subreddit} "
        f"(dry-run={args.dry_run}, poll={cfg.poll_interval}s, min_karma={cfg.min_karma}). "
        "Ctrl+C kończy.",
        flush=True,
    )
    try:
        while True:
            _print_results(bot.run_once(dry_run=args.dry_run))
            time.sleep(max(1, cfg.poll_interval))
    except KeyboardInterrupt:
        print("Zatrzymano.")
        return 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m bluety", description="Bluety — bot AI dla r/bluetube")
    sub = parser.add_subparsers(dest="command", required=True)

    p_draft = sub.add_parser("draft", help="Wygeneruj draft posta (PL + EN) do pliku JSON")
    p_draft.add_argument("--from-file", "-f", help="plik z treścią (notatki, changelog, README)")
    p_draft.add_argument("--text", "-t", help="treść podana wprost w linii poleceń")
    p_draft.add_argument("--git-log", nargs="?", type=int, const=15, default=None, metavar="N",
                         help="użyj ostatnich N commitów (domyślnie 15)")
    p_draft.add_argument("--release-notes", help="plik z release notes")
    p_draft.add_argument("--out", "-o", help="ścieżka pliku drafta (domyślnie bot/drafts/draft-*.json)")
    p_draft.set_defaults(func=cmd_draft)

    p_post = sub.add_parser("post", help="Opublikuj zatwierdzony draft na subreddicie jako mod")
    p_post.add_argument("path", help="ścieżka pliku drafta JSON")
    p_post.add_argument("--lang", choices=("both", "pl", "en"), default="both",
                        help="both = jeden post z sekcją PL i EN (domyślnie)")
    p_post.add_argument("--dry-run", action="store_true", help="pokaż post, nie publikuj")
    p_post.add_argument("--force", action="store_true", help="opublikuj nawet jeśli draft był już wysłany")
    p_post.set_defaults(func=cmd_post)

    p_run = sub.add_parser("run", help="Odpowiadaj na komentarze i posty z flairem Pytanie")
    p_run.add_argument("--once", action="store_true", help="jeden przebieg (do crona / GitHub Actions)")
    p_run.add_argument("--dry-run", action="store_true", help="pokaż odpowiedzi, nie publikuj")
    p_run.set_defaults(func=cmd_run)

    return parser


def main(argv: list[str] | None = None) -> int:
    load_dotenv(BOT_DIR / ".env", Path.cwd() / ".env")
    logging.basicConfig(level=logging.INFO, format="%(levelname)s %(message)s")
    parser = build_parser()
    args = parser.parse_args(argv)
    try:
        return args.func(args)
    except (ConfigError, SourceError, DraftError, ModelError, OSError) as exc:
        print(f"Błąd: {exc}", file=sys.stderr)
        return 1
