"""LLM language-reading layer for Imdaad Engine.

Only performs bilingual (English + Roman Urdu) language extraction into structured JSON.
All arithmetic, validation, conflict resolution, and allocation happen in pure Python.
Token counts are recorded verbatim from the model API response.
"""

from __future__ import annotations

import json
import os
import re
from typing import Any

from backend.llm_client import LLMResponse, call_model
from backend.models import AreaTag, ModelCallTrace
from backend.state_models import ParsedMessage, WorldState

VALID_AREAS: set[str] = {
    "reading",
    "shelter",
    "food",
    "transport",
    "medical",
    "budget",
    "shifts",
}

_PACK_SYSTEM_PROMPT = (
    "You extract structured disaster-relief facts from English and Roman Urdu messages. "
    "Output ONLY valid JSON matching the requested schema. "
    "Never invent numbers or facts not stated in the messages; use null if absent. "
    "Cite exact message IDs (e.g. 'msg-1')."
)

_PACK_USER_TEMPLATE = """Extract all operational facts, numbers, rules, stale rates, and irrelevant messages from these messages into JSON with keys:
{{
  "operation": {{"days": int|null, "start_date": str, "end_date": str, "date_range": str}},
  "camps": [{{"name": str, "capacity_people": int, "women_children_separate_required": bool, "access_notes": str, "source_message": str}}],
  "demographics": {{
    "women_children_pct": float,
    "people_per_family": int|null,
    "family_counts": [{{"count": int, "source_message": str, "date": str, "is_official": bool, "note": str}}],
    "family_resolution_rule": "higher"|"latest"|"official",
    "family_rule_source_message": str
  }},
  "food": {{
    "ration_kg_per_family_per_day": float|null,
    "ration_kg_per_person_per_day": float|null,
    "ration_rule_source_message": str,
    "rates": [{{"rate_pkr_per_kg": float, "delivery_free": bool, "delivery_cost_pkr": float, "is_active": bool, "supersedes_msg": str|null, "source_message": str, "date": str}}]
  }},
  "fleet": [{{"label": str, "vehicle_type": "truck"|"pickup_4x4"|"cold_van"|"other", "count": int, "max_kg": float, "cost_per_trip_pkr": float, "has_cold_box_power": bool, "source_message": str}}],
  "road_closures": [{{"location": str, "affected_camps": [str], "allowed_vehicle_types": [str], "blocked_vehicle_types": [str], "description": str, "source_message": str}}],
  "donor_pools": [{{"name": str, "donor": str, "total_pkr": float, "allowed_categories": ["food"|"medical"|"shelter"|"transport"], "tranches": [{{"amount_pkr": float, "release_date": str}}], "source_message": str}}],
  "no_cross_pool_transfer": {{"enabled": bool, "source_message": str}},
  "unit_costs": {{"bedding_kit_pkr_per_family": float|null, "bedding_source_message": str, "medicine_pack_pkr_per_person": float|null, "medicine_source_message": str}},
  "medical": {{"cold_chain_items": [str], "cold_chain_power_required": bool, "doctor_name": str, "doctor_start_24h": str, "doctor_end_24h": str, "source_messages": [str]}},
  "shifts": {{"total_volunteers": int|null, "max_hours_per_day": float|null, "open_time_24h": str, "close_time_24h": str, "num_shifts": int|null, "shift_hours": float|null, "min_volunteers_per_camp_per_shift": int|null, "source_messages": [str]}},
  "irrelevant_messages": [{{"message_id": str, "reason": str}}],
  "stale_messages": [{{"message_id": str, "superseded_by": str, "reason": str}}],
  "rules": [{{"rule_id": str, "area": str, "description": str, "source_message": str}}]
}}

Messages:
{messages_block}"""

_UPDATE_SYSTEM_PROMPT = (
    "Interpret one live relief message (English or Roman Urdu) against current context. "
    "Return ONLY compact JSON; omit null/unused fields. Do not decide validity—extract proposed actions faithfully."
)

_UPDATE_USER_TEMPLATE = """Context: {context_summary}
Message ({message_id} | {sender} | {date}): {raw_text}

Areas:
- shelter: camp capacity/open/closed, family counts, women/children section
- food: ration rate/kg, delivery fee, ration per family/person, operation days
- transport: truck/pickup/van dispatches, cargo kg/period, fleet count/capacity, road closures
- medical: doctor hours, cold-chain vaccines/insulin, medicine packs
- budget: donor pools, cross-pool transfers, tranches, unit costs
- shifts: volunteer counts, shift hours, max daily hours, min per camp
- reading: irrelevant/non-operational message

Return JSON:
{{"primary_area":"shelter|food|transport|medical|budget|shifts|reading","classification":"UPDATE|PROPOSAL|IRRELEVANT","irrelevant_reason":"","actions":[{{"action_type":"..."}}]}}

Action types & fields (include only applicable fields):
- update_ration_rate: rate_pkr_per_kg, delivery_free, delivery_cost_pkr, effective_from_tomorrow, note
- update_family_count: count, mode("set"|"delta"), is_retraction(bool), people_per_family, note
- update_camp: camp_name, capacity_people, capacity_delta, is_open, women_children_separate_required, note
- transport_proposal: vehicle_type("truck"|"pickup_4x4"|"cold_van"), vehicle_count, destination_camp, cargo_description, claimed_kg, period_days(e.g. month=30,week=7), includes_cold_chain(bool), has_cold_box_power(bool)
- budget_transfer_proposal: from_pool, to_pool, amount_pkr, purpose
- update_pool_funds: pool_name, delta_pkr, new_total_pkr, tranche_cancelled_date, note
- update_fleet: vehicle_type, available_count, delta_count, max_kg, cost_per_trip_pkr, has_cold_box_power
- update_road_closure: location, affected_camps[], is_closed(bool), allowed_vehicle_types[], blocked_vehicle_types[], note
- update_medical: doctor_name, doctor_start_24h, doctor_end_24h, proposed_doctor_time_24h, cold_chain_power_available(bool), medicine_pack_pkr_per_person
- update_shifts: total_volunteers, delta_volunteers, max_hours_per_day, min_volunteers_per_camp_per_shift, proposed_hours_per_volunteer, proposed_volunteers_per_camp
- update_unit_cost: item, cost_pkr
- update_operation_days: operation_days, date_range"""


def parse_json_lenient(raw_text: str) -> dict[str, Any]:
    """Parse JSON from model text, stripping markdown fences and trailing commas."""
    text = raw_text.strip()
    if text.startswith("```"):
        text = re.sub(r"^```(?:json)?\s*", "", text, flags=re.IGNORECASE)
        text = re.sub(r"\s*```$", "", text)
    first = text.find("{")
    last = text.rfind("}")
    if first != -1 and last != -1 and last >= first:
        text = text[first : last + 1]
    try:
        data = json.loads(text)
    except json.JSONDecodeError:
        cleaned = re.sub(r",\s*([}\]])", r"\1", text)
        data = json.loads(cleaned)
    if not isinstance(data, dict):
        raise ValueError("Expected top-level JSON object")
    return data


def _safe_call_and_parse(
    prompt: str,
    system_instruction: str,
    phase: str,
    call_number_start: int,
    default_area: AreaTag,
    provider: str | None = None,
    model: str | None = None,
) -> tuple[dict[str, Any] | None, list[ModelCallTrace]]:
    """Invoke LLM safely, recording exact trace and recovering from bad JSON."""
    traces: list[ModelCallTrace] = []
    configured_model = (model or os.getenv("LLM_MODEL", "gemini-3.5-flash-lite")).strip()

    try:
        resp: LLMResponse = call_model(
            prompt=prompt,
            system_instruction=system_instruction,
            provider=provider,
            model=model,
            json_mode=True,
        )
    except Exception as exc:
        traces.append(
            ModelCallTrace(
                call_number=call_number_start,
                phase=phase,
                model=configured_model,
                area=default_area,
                input=prompt,
                output=f"API_ERROR: {type(exc).__name__}: {exc}",
                input_tokens=0,
                output_tokens=0,
                total_tokens=0,
                latency_ms=0,
                status="ERROR",
            )
        )
        return None, traces

    try:
        parsed = parse_json_lenient(resp.text)
        traces.append(
            ModelCallTrace(
                call_number=call_number_start,
                phase=phase,
                model=resp.model,
                area=default_area,
                input=prompt,
                output=resp.text,
                input_tokens=resp.input_tokens,
                output_tokens=resp.output_tokens,
                total_tokens=resp.total_tokens,
                latency_ms=resp.latency_ms,
                status="SUCCESS",
            )
        )
        return parsed, traces
    except Exception as parse_exc:
        # Log failed output honestly, then try one compact JSON repair call
        traces.append(
            ModelCallTrace(
                call_number=call_number_start,
                phase=phase,
                model=resp.model,
                area=default_area,
                input=prompt,
                output=resp.text or f"PARSE_ERROR: {parse_exc}",
                input_tokens=resp.input_tokens,
                output_tokens=resp.output_tokens,
                total_tokens=resp.total_tokens,
                latency_ms=resp.latency_ms,
                status="ERROR",
            )
        )
        repair_prompt = f"Fix into valid JSON only (no markdown):\n{resp.text[:3000]}"
        try:
            repair_resp = call_model(
                prompt=repair_prompt,
                system_instruction="Return only valid JSON.",
                provider=provider,
                model=model,
                json_mode=True,
            )
            repaired = parse_json_lenient(repair_resp.text)
            traces.append(
                ModelCallTrace(
                    call_number=call_number_start + 1,
                    phase=phase,
                    model=repair_resp.model,
                    area=default_area,
                    input=repair_prompt,
                    output=repair_resp.text,
                    input_tokens=repair_resp.input_tokens,
                    output_tokens=repair_resp.output_tokens,
                    total_tokens=repair_resp.total_tokens,
                    latency_ms=repair_resp.latency_ms,
                    status="RECOVERED",
                )
            )
            return repaired, traces
        except Exception as repair_exc:
            traces.append(
                ModelCallTrace(
                    call_number=call_number_start + 1,
                    phase=phase,
                    model=configured_model,
                    area=default_area,
                    input=repair_prompt,
                    output=f"REPAIR_ERROR: {repair_exc}",
                    input_tokens=0,
                    output_tokens=0,
                    total_tokens=0,
                    latency_ms=0,
                    status="ERROR",
                )
            )
            return None, traces


def extract_pack_facts(
    messages: list[ParsedMessage],
    call_number_start: int = 1,
    provider: str | None = None,
    model: str | None = None,
) -> tuple[dict[str, Any] | None, list[ModelCallTrace]]:
    """Run single compact language-reading call on an initial multi-message pack."""
    msg_lines = [
        f"{m.message_id} | {m.sender} | {m.date} | {m.raw_text}" for m in messages
    ]
    prompt = _PACK_USER_TEMPLATE.format(messages_block="\n".join(msg_lines))
    return _safe_call_and_parse(
        prompt=prompt,
        system_instruction=_PACK_SYSTEM_PROMPT,
        phase="initial_run",
        call_number_start=call_number_start,
        default_area="reading",
        provider=provider,
        model=model,
    )


def _compact_context_summary(state: WorldState) -> str:
    """Build a minimal-token context snapshot for interpreting a live message."""
    camps = ", ".join(f"{c.name}(cap={c.capacity_people})" for c in state.camps)
    fleet = ", ".join(
        f"{v.label}[type={v.vehicle_type},cnt={v.available_count},max_kg={v.max_kg},cold={v.has_cold_box_power}]"
        for v in state.fleet
    )
    pools = ", ".join(
        f"{p.name}(total={p.total_pkr},cats={','.join(p.allowed_categories)})"
        for p in state.donor_pools
    )
    closures = ", ".join(
        f"{r.location}(camps={','.join(r.affected_camps)},allowed={','.join(r.allowed_vehicle_types)},blocked={','.join(r.blocked_vehicle_types)})"
        for r in state.road_closures
        if r.is_closed
    )
    active_rates = [r for r in state.ration_rates if r.is_active]
    cur_rate = active_rates[-1].rate_pkr_per_kg if active_rates else "none"
    fam_counts = [f"{c.count}({c.source_message})" for c in state.family_counts if not c.is_retracted]
    return (
        f"op_days={state.operation_days} ({state.date_range}); "
        f"camps=[{camps}]; family_counts=[{', '.join(fam_counts)}] rule={state.family_resolution_rule}; "
        f"ration_rate={cur_rate}; fleet=[{fleet}]; closures=[{closures}]; pools=[{pools}]; "
        f"doctor={state.medical.doctor_name}({state.medical.doctor_start_24h}-{state.medical.doctor_end_24h}); "
        f"volunteers={state.shifts.total_volunteers}(max_h={state.shifts.max_hours_per_day},min_camp_shift={state.shifts.min_volunteers_per_camp_per_shift})"
    )


_ACTION_TO_AREA: dict[str, AreaTag] = {
    "update_ration_rate": "food",
    "update_operation_days": "food",
    "update_family_count": "shelter",
    "update_camp": "shelter",
    "transport_proposal": "transport",
    "update_fleet": "transport",
    "update_road_closure": "transport",
    "update_medical": "medical",
    "budget_transfer_proposal": "budget",
    "update_pool_funds": "budget",
    "update_unit_cost": "budget",
    "update_shifts": "shifts",
}


def extract_live_update(
    message: ParsedMessage,
    state: WorldState,
    phase: str,
    call_number_start: int,
    provider: str | None = None,
    model: str | None = None,
) -> tuple[dict[str, Any] | None, list[ModelCallTrace]]:
    """Run 1 compact model call to interpret a single live update message."""
    prompt = _UPDATE_USER_TEMPLATE.format(
        context_summary=_compact_context_summary(state),
        message_id=message.message_id,
        sender=message.sender,
        date=message.date,
        raw_text=message.raw_text,
    )
    parsed, traces = _safe_call_and_parse(
        prompt=prompt,
        system_instruction=_UPDATE_SYSTEM_PROMPT,
        phase=phase,
        call_number_start=call_number_start,
        default_area="reading",
        provider=provider,
        model=model,
    )
    # Tag the call with the canonical affected area
    if parsed and traces:
        actions = parsed.get("actions") or []
        raw_area = str(parsed.get("primary_area", "reading")).strip().lower()
        if str(parsed.get("classification", "")).upper() == "IRRELEVANT":
            resolved_area: AreaTag = "reading"
        elif actions and isinstance(actions[0], dict):
            atype = str(actions[0].get("action_type") or "")
            resolved_area = _ACTION_TO_AREA.get(atype, raw_area if raw_area in VALID_AREAS else "reading")  # type: ignore[assignment]
        elif raw_area in VALID_AREAS:
            resolved_area = raw_area  # type: ignore[assignment]
        else:
            resolved_area = "reading"
        for tr in traces:
            if tr.status in {"SUCCESS", "RECOVERED"}:
                tr.area = resolved_area
    return parsed, traces
