"""Trace formatter & persistence utilities for HackShpere compliance."""

from __future__ import annotations

import json
import os
from pathlib import Path
from rich.console import Console
from rich.panel import Panel

from backend.models import PlanOutput, TraceOutput

OUTPUT_DIR = Path("/tmp/outputs") if os.getenv("VERCEL") else Path("outputs")
PLAN_PATH = OUTPUT_DIR / "plan.json"
TRACE_JSON_PATH = OUTPUT_DIR / "trace.json"
TRACE_TXT_PATH = OUTPUT_DIR / "trace.txt"
STATE_PATH = OUTPUT_DIR / "state.json"

console = Console()


def save_outputs(plan: PlanOutput, trace: TraceOutput) -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    PLAN_PATH.write_text(plan.model_dump_json(indent=2), encoding="utf-8")
    TRACE_JSON_PATH.write_text(trace.model_dump_json(indent=2), encoding="utf-8")
    TRACE_TXT_PATH.write_text(format_trace_text(plan, trace), encoding="utf-8")


def format_trace_text(plan: PlanOutput, trace: TraceOutput) -> str:
    lines: list[str] = []
    lines.append("=" * 72)
    lines.append("IMDAAD ENGINE — EXECUTION TRACE & 5-DAY RELIEF PLAN")
    lines.append("=" * 72)
    lines.append("")
    lines.append("--- MODEL CALLS ---")

    for c in trace.calls:
        lines.append(
            f"[Call #{c.call_number}] Phase={c.phase} | Model={c.model} | "
            f"Area={c.area} | Status={c.status} | Latency={c.latency_ms}ms"
        )
        lines.append(
            f"  Tokens -> Input: {c.input_tokens} | Output: {c.output_tokens} | Total: {c.total_tokens}"
        )
        lines.append(f"  Input : {c.input}")
        lines.append(f"  Output: {c.output}")
        lines.append("-" * 72)

    if trace.rule_events:
        lines.append("")
        lines.append("--- RULE & CONFLICT EVENTS ---")
        for ev in trace.rule_events:
            lines.append(
                f"[{ev.phase}] {ev.action} ({ev.message_id} | {ev.area}) -> "
                f"Rule: {ev.rule_broken} | {ev.details}"
            )

    lines.append("")
    lines.append("--- TOKEN TOTALS (VERBATIM FROM MODEL API) ---")
    init = trace.totals.initial_run
    lines.append(
        f"Initial Full Run : {init.model_calls} calls | "
        f"In={init.input_tokens}, Out={init.output_tokens}, Total={init.total_tokens}"
    )
    for upd in trace.totals.updates:
        lines.append(
            f"Update #{upd.update_index} ({upd.source_file}): {upd.model_calls} calls | "
            f"In={upd.input_tokens}, Out={upd.output_tokens}, Total={upd.total_tokens}"
        )
    gt = trace.totals.grand_total
    lines.append(
        f"GRAND TOTAL      : {gt.model_calls} calls | "
        f"In={gt.input_tokens}, Out={gt.output_tokens}, Total={gt.total_tokens}"
    )

    lines.append("")
    lines.append("--- FINAL PLAN SUMMARY ---")
    lines.append(json.dumps(plan.model_dump(), indent=2))
    return "\n".join(lines)


def print_trace_console(plan: PlanOutput, trace: TraceOutput) -> None:
    console.print(Panel.fit("[bold green]Imdaad Engine Trace[/bold green]"))
    console.print(format_trace_text(plan, trace))
    console.print(
        f"\n[bold cyan]Saved outputs to:[/bold cyan] {PLAN_PATH}, {TRACE_JSON_PATH}, {TRACE_TXT_PATH}"
    )
