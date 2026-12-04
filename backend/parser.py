"""Input file parser for Imdaad Engine.

Supports multi-message packs (pipe-delimited, numbered, or multi-block) and
single incremental live messages without requiring CLI mode flags.
"""

from __future__ import annotations

import re
from pathlib import Path

from backend.state_models import ParsedMessage

_PIPE_RE = re.compile(
    r"^\s*(?:msg-?)?(\d+)\s*\|\s*([^|]+?)\s*\|\s*([^|]+?)\s*\|\s*(.+?)\s*$"
)
_NUM_COLON_RE = re.compile(r"^\s*(?:msg-?)?(\d+)[.):]\s+(.+?)\s*$")
_SENDER_COLON_RE = re.compile(r"^\s*([A-Za-z][A-Za-z0-9 ,./_-]{1,45}):\s+(.+?)\s*$")


def parse_messages_file(path: Path, start_msg_num: int = 1) -> list[ParsedMessage]:
    """Parse raw .txt file into structured ParsedMessage objects."""
    raw = path.read_text(encoding="utf-8-sig").strip()
    if not raw:
        raise ValueError(f"Input file is empty: {path}")

    lines = [ln.strip() for ln in raw.splitlines() if ln.strip()]
    parsed: list[ParsedMessage] = []

    # Check if multi-line pipe-delimited or numbered pack
    pipe_matches = [_PIPE_RE.match(ln) for ln in lines]
    if len(lines) >= 2 and sum(1 for m in pipe_matches if m) >= 2:
        for idx, (ln, m) in enumerate(zip(lines, pipe_matches), start=start_msg_num):
            if m:
                msg_num, sender, date, body = m.groups()
                parsed.append(
                    ParsedMessage(
                        message_id=f"msg-{msg_num}",
                        sender=sender.strip(),
                        date=date.strip(),
                        raw_text=body.strip(),
                    )
                )
            else:
                parsed.append(
                    ParsedMessage(
                        message_id=f"msg-{idx}",
                        sender="Unknown",
                        date="",
                        raw_text=ln,
                    )
                )
        return parsed

    num_matches = [_NUM_COLON_RE.match(ln) for ln in lines]
    if len(lines) >= 2 and sum(1 for m in num_matches if m) >= 2:
        for idx, (ln, m) in enumerate(zip(lines, num_matches), start=start_msg_num):
            if m:
                msg_num, body = m.groups()
                sender = "Unknown"
                sm = _SENDER_COLON_RE.match(body)
                if sm:
                    sender, body = sm.groups()
                parsed.append(
                    ParsedMessage(
                        message_id=f"msg-{msg_num}",
                        sender=sender.strip(),
                        date="",
                        raw_text=body.strip(),
                    )
                )
            else:
                parsed.append(
                    ParsedMessage(
                        message_id=f"msg-{idx}",
                        sender="Unknown",
                        date="",
                        raw_text=ln,
                    )
                )
        return parsed

    # Multi-line non-numbered file where each line has "Sender: text"
    sender_matches = [_SENDER_COLON_RE.match(ln) for ln in lines]
    if len(lines) >= 2 and all(m is not None for m in sender_matches):
        for offset, m in enumerate(sender_matches):
            assert m is not None
            sender, body = m.groups()
            parsed.append(
                ParsedMessage(
                    message_id=f"msg-{start_msg_num + offset}",
                    sender=sender.strip(),
                    date="",
                    raw_text=body.strip(),
                )
            )
        return parsed

    # Blank-line separated multi-paragraph message pack
    blocks = [b.strip() for b in re.split(r"\r?\n\s*\r?\n", raw) if b.strip()]
    if len(blocks) >= 2:
        for offset, blk in enumerate(blocks):
            clean = " ".join(ln.strip() for ln in blk.splitlines() if ln.strip())
            sm = _SENDER_COLON_RE.match(clean)
            sender, body = sm.groups() if sm else ("Field Message", clean)
            parsed.append(
                ParsedMessage(
                    message_id=f"msg-{start_msg_num + offset}",
                    sender=sender.strip(),
                    date="",
                    raw_text=body.strip(),
                )
            )
        return parsed

    # Single message (possibly pipe-delimited or "Sender: body" or plain text)
    if len(lines) == 1:
        pm = _PIPE_RE.match(lines[0])
        if pm:
            msg_num, sender, date, body = pm.groups()
            return [
                ParsedMessage(
                    message_id=f"msg-{msg_num}",
                    sender=sender.strip(),
                    date=date.strip(),
                    raw_text=body.strip(),
                )
            ]

    joined = " ".join(lines)
    sm = _SENDER_COLON_RE.match(joined)
    if sm:
        sender, body = sm.groups()
        return [
            ParsedMessage(
                message_id=f"msg-{start_msg_num}",
                sender=sender.strip(),
                date="Live Update",
                raw_text=body.strip(),
            )
        ]

    return [
        ParsedMessage(
            message_id=f"msg-{start_msg_num}",
            sender="Field Update",
            date="Live Update",
            raw_text=joined,
        )
    ]
