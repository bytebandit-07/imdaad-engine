"""Single unified CLI command for Imdaad Engine.

Usage:
    python run.py <path_to_messages_file>

No flags, hints, or edits required:
- Multi-message packs initialize a fresh 5-day relief plan.
- Single-message files incrementally update the existing plan in outputs/state.json.
"""

from __future__ import annotations

import sys
from pathlib import Path


def main() -> int:
    if len(sys.argv) != 2:
        print("Usage: python run.py <path_to_messages_file>", file=sys.stderr)
        return 1

    input_path = Path(sys.argv[1])
    if not input_path.exists():
        print(f"Error: File not found: {input_path}", file=sys.stderr)
        return 1

    # Lazy import so CLI startup stays fast
    try:
        from backend.pipeline import run_pipeline
    except ImportError:
        print(
            "Backend pipeline not yet integrated (backend/pipeline.py). "
            "Drop in Claude's extractor + planner module next.",
            file=sys.stderr,
        )
        return 2

    run_pipeline(input_path)
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
