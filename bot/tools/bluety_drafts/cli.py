"""CLI narzędzi draftów: python tools/draft.py --from-file ..."""

from __future__ import annotations

import argparse
import sys
from datetime import datetime, timezone
from pathlib import Path

from .config import BOT_DIR, ConfigError, load_dotenv, proxy_config_from_env
from .drafts import DraftError, SourceError, generate_draft, git_log_source, read_text_source, save_draft
from .proxy import ProxyClient, ProxyError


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


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(
        prog="python tools/draft.py",
        description="Bluety — generowanie draftów postów (PL + EN) przez proxy Cloudflare Workera",
    )
    parser.add_argument("--from-file", "-f", help="plik z treścią (notatki, changelog, README)")
    parser.add_argument("--text", "-t", help="treść podana wprost w linii poleceń")
    parser.add_argument(
        "--git-log",
        nargs="?",
        type=int,
        const=15,
        default=None,
        metavar="N",
        help="użyj ostatnich N commitów (domyślnie 15)",
    )
    parser.add_argument("--release-notes", help="plik z release notes")
    parser.add_argument("--out", "-o", help="ścieżka pliku drafta (domyślnie bot/drafts/draft-*.json)")
    return parser


def main(argv: list[str] | None = None) -> int:
    load_dotenv(BOT_DIR / ".env", Path.cwd() / ".env")
    args = build_parser().parse_args(argv)
    try:
        text, label = _collect_source(args)
        cfg = proxy_config_from_env()
        client = ProxyClient(cfg.worker_url, cfg.worker_secret, cfg.model, timeout=cfg.timeout)
        draft = generate_draft(client, text, label)
        if args.out:
            out = Path(args.out)
        else:
            stamp = datetime.now(timezone.utc).strftime("%Y%m%d-%H%M%S")
            out = BOT_DIR / "drafts" / f"draft-{stamp}.json"
        save_draft(out, draft)
        print(f"Zapisano draft: {out}")
        print(f"PL: {draft['pl']['title']}")
        print(f"EN: {draft['en']['title']}")
        print("Sprawdź i popraw plik JSON. Publikacja posta odbywa się ręcznie na Reddicie.")
        return 0
    except (ConfigError, SourceError, DraftError, ProxyError, OSError) as exc:
        print(f"Błąd: {exc}", file=sys.stderr)
        return 1
