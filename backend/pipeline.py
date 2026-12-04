"""Unified execution pipeline for Imdaad Engine.

Automatically detects whether an input file is:
- An initial multi-message pack -> resets state and builds a fresh relief plan.
- A single incremental live message -> loads outputs/state.json and updates safely.
"""

from __future__ import annotations

from pathlib import Path

from backend.extractor import extract_live_update, extract_pack_facts
from backend.models import PlanOutput, TokenSubtotal, TraceOutput, UpdateTokenSubtotal
from backend.parser import parse_messages_file
from backend.planner import (
    apply_live_update_to_state,
    build_state_from_extraction,
    generate_plan,
)
from backend.state_models import WorldState
from backend.trace_logger import (
    OUTPUT_DIR,
    STATE_PATH,
    print_trace_console,
    save_outputs,
)


def _sum_tokens(calls) -> TokenSubtotal:
    return TokenSubtotal(
        input_tokens=sum(c.input_tokens for c in calls),
        output_tokens=sum(c.output_tokens for c in calls),
        total_tokens=sum(c.total_tokens for c in calls),
        model_calls=len(calls),
    )


def _recompute_grand_total(trace: TraceOutput) -> None:
    init = trace.totals.initial_run
    upds = trace.totals.updates
    trace.totals.grand_total = TokenSubtotal(
        input_tokens=init.input_tokens + sum(u.input_tokens for u in upds),
        output_tokens=init.output_tokens + sum(u.output_tokens for u in upds),
        total_tokens=init.total_tokens + sum(u.total_tokens for u in upds),
        model_calls=init.model_calls + sum(u.model_calls for u in upds),
    )


def _save_state(state: WorldState) -> None:
    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    STATE_PATH.write_text(state.model_dump_json(indent=2), encoding="utf-8")


def _load_state() -> WorldState | None:
    if not STATE_PATH.exists():
        return None
    return WorldState.model_validate_json(STATE_PATH.read_text(encoding="utf-8"))


def run_pipeline(
    file_path: str | Path,
    print_console: bool = True,
    provider: str | None = None,
    model: str | None = None,
) -> tuple[PlanOutput, TraceOutput]:
    """Run initial pack or incremental live update with zero CLI flags."""
    path = Path(file_path)
    if not path.exists():
        raise FileNotFoundError(f"Input file not found: {path}")

    existing_state = _load_state()
    next_msg_num = (len(existing_state.messages) + 1) if existing_state else 1
    parsed_msgs = parse_messages_file(path, start_msg_num=next_msg_num)

    is_incremental = existing_state is not None and len(parsed_msgs) == 1

    if not is_incremental:
        # Fresh initial run
        if next_msg_num != 1:
            parsed_msgs = parse_messages_file(path, start_msg_num=1)

        extracted, calls = extract_pack_facts(
            parsed_msgs,
            call_number_start=1,
            provider=provider,
            model=model,
        )
        state = build_state_from_extraction(parsed_msgs, extracted)
        state.trace.run_mode = "INITIAL_RUN"
        state.trace.calls.extend(calls)
        state.trace.totals.initial_run = _sum_tokens(calls)
        _recompute_grand_total(state.trace)
    else:
        assert existing_state is not None
        state = existing_state
        new_msg = parsed_msgs[0]
        state.update_counter += 1
        phase = f"update_{state.update_counter}"
        call_start = len(state.trace.calls) + 1

        extracted_update, calls = extract_live_update(
            message=new_msg,
            state=state,
            phase=phase,
            call_number_start=call_start,
            provider=provider,
            model=model,
        )
        state = apply_live_update_to_state(
            state=state,
            new_msg=new_msg,
            extracted_update=extracted_update,
            phase=phase,
        )
        state.trace.run_mode = "INITIAL_AND_UPDATES"
        state.trace.calls.extend(calls)
        upd_sub = _sum_tokens(calls)
        state.trace.totals.updates.append(
            UpdateTokenSubtotal(
                update_index=state.update_counter,
                source_file=path.name,
                input_tokens=upd_sub.input_tokens,
                output_tokens=upd_sub.output_tokens,
                total_tokens=upd_sub.total_tokens,
                model_calls=upd_sub.model_calls,
            )
        )
        _recompute_grand_total(state.trace)

    plan = generate_plan(state)
    _save_state(state)
    save_outputs(plan, state.trace)
    if print_console:
        print_trace_console(plan, state.trace)
    return plan, state.trace
