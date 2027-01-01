#!/usr/bin/env python3
"""Generowanie draftów postów (PL + EN) na PC. Użycie: python tools/draft.py --help"""

from __future__ import annotations

import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))

from bluety_drafts.cli import main  # noqa: E402

if __name__ == "__main__":
    raise SystemExit(main())
