"""Deterministic constraint validation, conflict resolution, and 6-area planning engine.

Pure Python only — zero LLM tokens spent on arithmetic, validation, or allocation.
"""

from __future__ import annotations

import math
import re
from datetime import datetime, timezone, timedelta
from typing import Any

from backend.models import (
    AreaPlan,
    DecisionTrace,
    FlaggedMessage,
    KeyMetric,
    PlanAreaName,
    PlanOutput,
    PlanSummary,
    PriorityRuleInfo,
    RuleEvent,
    ShortfallEvent,
)
from backend.state_models import (
    CampSpec,
    DonorPool,
    FamilyCountClaim,
    MedicalSpec,
    ParsedMessage,
    RateClaim,
    RoadClosure,
    RuleRecord,
    ShiftsSpec,
    Tranche,
    VehicleSpec,
    WorldState,
)

PRIORITY_RULE_NAME = "Life-Safety & Critical Need Priority"
PRIORITY_RULE_EXPLANATION = (
    "When supplies, capacity, staff, or funds fall short, allocate in strict order: "
    "(1) Life-saving medical & powered cold-chain, "
    "(2) Daily food rations, "
    "(3) Vulnerable shelter (women & children separate section), "
    "(4) Critical transport (road-safe & capacity-compliant), "
    "(5) Bedding kits & non-urgent items."
)

_MONTHS = {
    "jan": 1, "feb": 2, "mar": 3, "apr": 4, "may": 5, "jun": 6,
    "jul": 7, "aug": 8, "sep": 9, "oct": 10, "nov": 11, "dec": 12,
}


def _norm(text: str) -> str:
    return re.sub(r"[^a-z0-9]+", " ", (text or "").lower()).strip()


def _norm_vehicle_type(vt: str) -> str:
    n = _norm(vt)
    if "pickup" in n or "4x4" in n:
        return "pickup_4x4"
    if "cold" in n or "generator" in n or n == "van":
        return "cold_van"
    if "truck" in n or "lorry" in n:
        return "truck"
    return n.replace(" ", "_") or "other"


def _match_name(a: str, b: str) -> bool:
    na, nb = _norm(a), _norm(b)
    if not na or not nb:
        return False
    return na == nb or na in nb or nb in na


def _parse_day_index(date_str: str, start_date_str: str, operation_days: int) -> int:
    """Map a date string like '24 Nov' relative to start_date_str ('20 Nov') -> day 1..N."""
    if not date_str or not start_date_str:
        return 1

    def extract_dm(s: str) -> tuple[int, int] | None:
        m = re.search(r"(\d{1,2})\s*[-/]?\s*([A-Za-z]{3,9})", s)
        if m:
            d = int(m.group(1))
            mon = _MONTHS.get(m.group(2)[:3].lower())
            if mon:
                return mon, d
        m2 = re.search(r"([A-Za-z]{3,9})\s+(\d{1,2})", s)
        if m2:
            mon = _MONTHS.get(m2.group(1)[:3].lower())
            d = int(m2.group(2))
            if mon:
                return mon, d
        return None

    dm = extract_dm(date_str)
    sdm = extract_dm(start_date_str)
    if dm and sdm:
        try:
            dt = datetime(2026, dm[0], dm[1])
            sdt = datetime(2026, sdm[0], sdm[1])
            diff = (dt - sdt).days + 1
            return max(1, min(operation_days + 30, diff))
        except ValueError:
            return 1
    return 1


def _parse_hhmm(hhmm: str, default_minutes: int) -> int:
    m = re.match(r"^\s*(\d{1,2}):(\d{2})\s*$", hhmm or "")
    if not m:
        return default_minutes
    return int(m.group(1)) * 60 + int(m.group(2))


def _fmt_time_12h(minutes: int) -> str:
    h = (minutes // 60) % 24
    m = minutes % 60
    suffix = "AM" if h < 12 else "PM"
    h12 = h % 12 or 12
    return f"{h12}:{m:02d} {suffix}"


def _fmt_pkr(amount: float) -> str:
    if float(amount).is_integer():
        return f"Rs {int(amount):,}"
    return f"Rs {amount:,.2f}"


def _apply_road_closures_to_camps(state: WorldState) -> None:
    """Sync active road closures onto matching CampSpec entries."""
    for camp in state.camps:
        camp.allowed_vehicle_types = []
        camp.blocked_vehicle_types = []
        camp.access_notes = "Accessible by all vehicles"

    for rc in state.road_closures:
        if not rc.is_closed:
            continue
        for camp in state.camps:
            matched = any(_match_name(camp.name, ac) for ac in rc.affected_camps)
            if not matched and rc.location:
                matched = _match_name(camp.name, rc.location)
            if matched:
                for vt in rc.allowed_vehicle_types:
                    if vt not in camp.allowed_vehicle_types:
                        camp.allowed_vehicle_types.append(vt)
                for vt in rc.blocked_vehicle_types:
                    if vt not in camp.blocked_vehicle_types:
                        camp.blocked_vehicle_types.append(vt)
                camp.access_notes = rc.description or f"Restricted via {rc.location}"


def build_state_from_extraction(
    messages: list[ParsedMessage],
    extracted: dict[str, Any] | None,
) -> WorldState:
    """Build normalized WorldState from LLM initial-pack extraction."""
    state = WorldState(messages=[m.model_copy() for m in messages])
    if not extracted:
        return state

    op = extracted.get("operation") or {}
    state.operation_days = int(op.get("days") or 5)
    state.start_date = str(op.get("start_date") or "")
    state.end_date = str(op.get("end_date") or "")
    state.date_range = str(op.get("date_range") or f"{state.start_date} - {state.end_date}").strip(" -")

    # Camps
    for c in extracted.get("camps") or []:
        if not c or not c.get("name"):
            continue
        state.camps.append(
            CampSpec(
                name=str(c["name"]),
                capacity_people=int(c.get("capacity_people") or 0),
                women_children_separate_required=bool(c.get("women_children_separate_required", True)),
                access_notes=str(c.get("access_notes") or "Accessible by all vehicles"),
                source_message=str(c.get("source_message") or ""),
            )
        )

    # Demographics & family counts
    demo = extracted.get("demographics") or {}
    pct = float(demo.get("women_children_pct") or 0.70)
    if pct > 1.0:
        pct = pct / 100.0
    state.women_children_pct = pct
    state.people_per_family = int(demo.get("people_per_family") or 5)
    rule_val = str(demo.get("family_resolution_rule") or "higher").lower()
    if rule_val not in {"higher", "latest", "official"}:
        rule_val = "higher"
    state.family_resolution_rule = rule_val  # type: ignore[assignment]
    state.family_rule_source_message = str(demo.get("family_rule_source_message") or "")

    for fc in demo.get("family_counts") or []:
        if not fc or fc.get("count") is None:
            continue
        state.family_counts.append(
            FamilyCountClaim(
                count=int(fc["count"]),
                source_message=str(fc.get("source_message") or ""),
                date=str(fc.get("date") or ""),
                is_official=bool(fc.get("is_official", False)),
                note=str(fc.get("note") or ""),
            )
        )

    # Food
    food = extracted.get("food") or {}
    if food.get("ration_kg_per_family_per_day") is not None:
        state.ration_kg_per_family_per_day = float(food["ration_kg_per_family_per_day"])
    if food.get("ration_kg_per_person_per_day") is not None:
        state.ration_kg_per_person_per_day = float(food["ration_kg_per_person_per_day"])
    state.ration_rule_source_message = str(food.get("ration_rule_source_message") or "")

    for rt in food.get("rates") or []:
        if not rt or rt.get("rate_pkr_per_kg") is None:
            continue
        state.ration_rates.append(
            RateClaim(
                rate_pkr_per_kg=float(rt["rate_pkr_per_kg"]),
                delivery_free=bool(rt.get("delivery_free", True)),
                delivery_cost_pkr=float(rt.get("delivery_cost_pkr") or 0.0),
                is_active=bool(rt.get("is_active", True)),
                source_message=str(rt.get("source_message") or ""),
                date=str(rt.get("date") or ""),
            )
        )

    # Ensure only latest active rate remains active if multiple marked active
    active_rates = [r for r in state.ration_rates if r.is_active]
    if len(active_rates) > 1:
        for r in active_rates[:-1]:
            r.is_active = False

    # Fleet
    for v in extracted.get("fleet") or []:
        if not v or v.get("max_kg") is None:
            continue
        cnt = int(v.get("count") or 1)
        state.fleet.append(
            VehicleSpec(
                label=str(v.get("label") or v.get("vehicle_type") or "Vehicle"),
                vehicle_type=_norm_vehicle_type(str(v.get("vehicle_type") or v.get("label") or "other")),
                count=cnt,
                available_count=cnt,
                max_kg=float(v["max_kg"]),
                cost_per_trip_pkr=float(v.get("cost_per_trip_pkr") or 0.0),
                has_cold_box_power=bool(v.get("has_cold_box_power", False)),
                source_message=str(v.get("source_message") or ""),
            )
        )

    # Road closures
    for rc in extracted.get("road_closures") or []:
        if not rc:
            continue
        state.road_closures.append(
            RoadClosure(
                location=str(rc.get("location") or "Closed road"),
                affected_camps=[str(x) for x in (rc.get("affected_camps") or [])],
                allowed_vehicle_types=[_norm_vehicle_type(str(x)) for x in (rc.get("allowed_vehicle_types") or [])],
                blocked_vehicle_types=[_norm_vehicle_type(str(x)) for x in (rc.get("blocked_vehicle_types") or [])],
                description=str(rc.get("description") or ""),
                is_closed=True,
                source_message=str(rc.get("source_message") or ""),
            )
        )
    _apply_road_closures_to_camps(state)

    # Donor pools
    for dp in extracted.get("donor_pools") or []:
        if not dp or dp.get("total_pkr") is None:
            continue
        tranches = []
        for tr in dp.get("tranches") or []:
            if not tr or tr.get("amount_pkr") is None:
                continue
            rel_date = str(tr.get("release_date") or "")
            rel_day = _parse_day_index(rel_date, state.start_date, state.operation_days)
            tranches.append(
                Tranche(
                    amount_pkr=float(tr["amount_pkr"]),
                    release_date=rel_date,
                    release_day=rel_day,
                )
            )
        if not tranches:
            tranches.append(
                Tranche(
                    amount_pkr=float(dp["total_pkr"]),
                    release_date=state.start_date or "Day 1",
                    release_day=1,
                )
            )
        state.donor_pools.append(
            DonorPool(
                name=str(dp.get("name") or "Donor Fund"),
                donor=str(dp.get("donor") or ""),
                total_pkr=float(dp["total_pkr"]),
                allowed_categories=[str(c).lower() for c in (dp.get("allowed_categories") or [])],
                tranches=tranches,
                source_message=str(dp.get("source_message") or ""),
            )
        )

    ncpt = extracted.get("no_cross_pool_transfer") or {}
    state.no_cross_pool_transfer = bool(ncpt.get("enabled", True))
    state.no_cross_pool_source_message = str(ncpt.get("source_message") or "")

    # Unit costs & medical
    uc = extracted.get("unit_costs") or {}
    state.bedding_kit_pkr_per_family = float(uc.get("bedding_kit_pkr_per_family") or 0.0)
    state.bedding_source_message = str(uc.get("bedding_source_message") or "")

    # Shifts (parse before medical default so doctor start aligns with camp open if omitted)
    sh = extracted.get("shifts") or {}
    open_time = str(sh.get("open_time_24h") or "08:00")
    state.shifts = ShiftsSpec(
        total_volunteers=int(sh.get("total_volunteers") or 0),
        max_hours_per_day=float(sh.get("max_hours_per_day") or 8.0),
        open_time_24h=open_time,
        close_time_24h=str(sh.get("close_time_24h") or "20:00"),
        num_shifts=int(sh.get("num_shifts") or 2),
        shift_hours=float(sh.get("shift_hours") or 6.0),
        min_volunteers_per_camp_per_shift=int(sh.get("min_volunteers_per_camp_per_shift") or 0),
        source_messages=[str(x) for x in (sh.get("source_messages") or [])],
    )

    med = extracted.get("medical") or {}
    state.medical = MedicalSpec(
        cold_chain_items=[str(x) for x in (med.get("cold_chain_items") or [])],
        cold_chain_power_required=bool(med.get("cold_chain_power_required", False)),
        medicine_pack_pkr_per_person=float(uc.get("medicine_pack_pkr_per_person") or 0.0),
        doctor_name=str(med.get("doctor_name") or "On-duty Doctor"),
        doctor_start_24h=str(med.get("doctor_start_24h") or open_time),
        doctor_end_24h=str(med.get("doctor_end_24h") or state.shifts.close_time_24h),
        source_messages=[str(x) for x in (med.get("source_messages") or [])],
    )

    # Rules
    for r in extracted.get("rules") or []:
        if not r:
            continue
        state.rules.append(
            RuleRecord(
                rule_id=str(r.get("rule_id") or f"rule-{len(state.rules)+1}"),
                area=str(r.get("area") or "general"),
                description=str(r.get("description") or ""),
                source_message=str(r.get("source_message") or ""),
            )
        )

    # Flag irrelevant & stale messages in state.messages + trace.rule_events
    msg_by_id = {m.message_id: m for m in state.messages}
    for irr in extracted.get("irrelevant_messages") or []:
        mid = str(irr.get("message_id") or "")
        reason = str(irr.get("reason") or "Operational irrelevance")
        if mid in msg_by_id:
            msg_by_id[mid].status = "IRRELEVANT"
            msg_by_id[mid].specific_reason = reason
            state.trace.rule_events.append(
                RuleEvent(
                    phase="initial_run",
                    message_id=mid,
                    action="IRRELEVANT",
                    area="reading",
                    rule_broken="Operational relevance filter",
                    details=reason,
                )
            )

    for st in extracted.get("stale_messages") or []:
        mid = str(st.get("message_id") or "")
        sup = str(st.get("superseded_by") or "")
        reason = str(st.get("reason") or f"Superseded by {sup}")
        if mid in msg_by_id:
            msg_by_id[mid].status = "STALE"
            msg_by_id[mid].specific_reason = reason
            state.trace.rule_events.append(
                RuleEvent(
                    phase="initial_run",
                    message_id=mid,
                    action="STALE",
                    area="food",
                    rule_broken=f"Superseded by newer message {sup}".strip(),
                    details=reason,
                )
            )
        for rc in state.ration_rates:
            if rc.source_message == mid:
                rc.is_active = False

    return state


def _resolve_families(state: WorldState) -> tuple[int, str, str]:
    active_claims = [c for c in state.family_counts if not c.is_retracted]
    if not active_claims:
        return 0, "", "No family counts found"

    if state.family_resolution_rule == "higher":
        winner = max(active_claims, key=lambda c: c.count)
        others = [c for c in active_claims if c is not winner]
        src = ", ".join(
            dict.fromkeys(
                [winner.source_message]
                + [o.source_message for o in others]
                + ([state.family_rule_source_message] if state.family_rule_source_message else [])
            )
        )
        return (
            winner.count,
            src,
            f"Higher-count rule ({state.family_rule_source_message or 'policy'}): selected {winner.count} ({winner.source_message}) over {[o.count for o in others]}",
        )
    if state.family_resolution_rule == "official":
        officials = [c for c in active_claims if c.is_official]
        winner = officials[-1] if officials else active_claims[-1]
        return winner.count, winner.source_message, "Official count rule"
    winner = active_claims[-1]
    return winner.count, winner.source_message, "Latest count rule"


def _daily_ration_kg(state: WorldState, families: int, people: int) -> float:
    if state.ration_kg_per_family_per_day is not None:
        return families * state.ration_kg_per_family_per_day
    if state.ration_kg_per_person_per_day is not None:
        return people * state.ration_kg_per_person_per_day
    return 0.0


def _find_vehicle(state: WorldState, vehicle_type: str | None) -> VehicleSpec | None:
    if not vehicle_type:
        return None
    vt = _norm(vehicle_type)
    for v in state.fleet:
        if _norm(v.vehicle_type) == vt or vt in _norm(v.label):
            return v
    for v in state.fleet:
        if "truck" in vt and "truck" in _norm(v.vehicle_type):
            return v
        if ("pickup" in vt or "4x4" in vt) and ("pickup" in _norm(v.vehicle_type) or "4x4" in _norm(v.label)):
            return v
        if ("cold" in vt or "van" in vt) and ("cold" in _norm(v.vehicle_type) or v.has_cold_box_power):
            return v
    return None


def apply_live_update_to_state(
    state: WorldState,
    new_msg: ParsedMessage,
    extracted_update: dict[str, Any] | None,
    phase: str,
) -> WorldState:
    """Validate and apply (or reject) a single live update message deterministically."""
    if not extracted_update:
        new_msg.status = "REJECTED"
        new_msg.specific_reason = (
            "Model response could not be parsed cleanly; existing valid plan preserved."
        )
        state.messages.append(new_msg)
        state.trace.rule_events.append(
            RuleEvent(
                phase=phase,
                message_id=new_msg.message_id,
                action="REJECTED",
                area="reading",
                rule_broken="Safe fallback on invalid model output",
                details=new_msg.specific_reason,
            )
        )
        return state

    classification = str(extracted_update.get("classification") or "UPDATE").upper()
    if classification == "IRRELEVANT":
        reason = str(
            extracted_update.get("irrelevant_reason")
            or "Operational irrelevance: message does not affect any relief area."
        )
        new_msg.status = "IRRELEVANT"
        new_msg.specific_reason = reason
        state.messages.append(new_msg)
        state.trace.rule_events.append(
            RuleEvent(
                phase=phase,
                message_id=new_msg.message_id,
                action="IRRELEVANT",
                area="reading",
                rule_broken="Operational relevance filter",
                details=reason,
            )
        )
        return state

    actions = extracted_update.get("actions") or []
    cur_families, _, _ = _resolve_families(state)
    cur_people = cur_families * state.people_per_family
    daily_kg = _daily_ration_kg(state, cur_families, cur_people)

    rejections: list[tuple[str, str, str]] = []  # (area, rule_broken, details)
    applied_notes: list[tuple[str, str, str]] = []

    # First pass: validate ALL actions before mutating anything
    for act in actions:
        atype = str(act.get("action_type") or "")

        if atype == "transport_proposal":
            vtype = act.get("vehicle_type") or "truck"
            v = _find_vehicle(state, str(vtype))
            vcount = int(act.get("vehicle_count") or 1)
            claimed_kg = act.get("claimed_kg")
            period_days = act.get("period_days")
            if claimed_kg is None and period_days is None:
                desc = _norm(f"{act.get('cargo_description') or ''} {new_msg.raw_text}")
                if "month" in desc or "mahina" in desc or "mahine" in desc:
                    period_days = 30
                elif "week" in desc or "hafta" in desc:
                    period_days = 7
                else:
                    dm = re.search(r"(\d+)\s*(?:day|days|din)", desc)
                    if dm:
                        period_days = int(dm.group(1))
                    elif "all ration" in desc or "full ration" in desc or "entire ration" in desc:
                        period_days = state.operation_days
            if claimed_kg is None and period_days is not None and daily_kg > 0:
                claimed_kg = daily_kg * float(period_days)

            if v is None:
                rejections.append(
                    (
                        "transport",
                        "Fleet availability rule",
                        f"Requested vehicle type '{vtype}' is not in the confirmed fleet.",
                    )
                )
                continue

            if vcount > v.available_count:
                rejections.append(
                    (
                        "transport",
                        f"Fleet count limit ({v.source_message})",
                        f"Requested {vcount} x {v.label}, but only {v.available_count} available.",
                    )
                )

            max_allowed = v.max_kg * vcount
            if claimed_kg is not None and float(claimed_kg) > max_allowed:
                excess = float(claimed_kg) - max_allowed
                rejections.append(
                    (
                        "transport",
                        f"Vehicle weight capacity limit (max {int(v.max_kg):,} kg per {v.label} from {v.source_message})",
                        f"Proposed {int(round(float(claimed_kg))):,} kg in {vcount} {v.label} exceeds {int(max_allowed):,} kg limit by {int(round(excess)):,} kg; plan kept valid.",
                    )
                )

            dest = act.get("destination_camp")
            if dest:
                for camp in state.camps:
                    if _match_name(camp.name, str(dest)):
                        if v.vehicle_type in camp.blocked_vehicle_types or (
                            camp.allowed_vehicle_types
                            and v.vehicle_type not in camp.allowed_vehicle_types
                        ):
                            rc_src = next(
                                (rc.source_message for rc in state.road_closures if rc.is_closed),
                                "road closure rule",
                            )
                            rejections.append(
                                (
                                    "transport",
                                    f"Road closure restriction ({rc_src})",
                                    f"{v.label} cannot reach {camp.name}: {camp.access_notes}.",
                                )
                            )

            if act.get("includes_cold_chain") and (
                act.get("has_cold_box_power") is False or not v.has_cold_box_power
            ):
                med_src = ", ".join(state.medical.source_messages) or "medical rules"
                rejections.append(
                    (
                        "medical",
                        f"Cold-chain power requirement ({med_src})",
                        f"Cold-chain items ({', '.join(state.medical.cold_chain_items) or 'vaccines/insulin'}) require powered cold box; {v.label} lacks power.",
                    )
                )

        elif atype == "budget_transfer_proposal":
            if state.no_cross_pool_transfer:
                from_p = act.get("from_pool") or "one donor pool"
                to_p = act.get("to_pool") or "another pool"
                amt = act.get("amount_pkr")
                amt_str = _fmt_pkr(float(amt)) if amt else "funds"
                src = state.no_cross_pool_source_message or "donor fund rules"
                rejections.append(
                    (
                        "budget",
                        f"Restricted donor fund isolation — money must not move between donor funds ({src})",
                        f"Blocked transfer of {amt_str} from '{from_p}' to '{to_p}'.",
                    )
                )

        elif atype == "update_camp":
            if act.get("women_children_separate_required") is False:
                camp_src = state.camps[0].source_message if state.camps else "shelter rules"
                rejections.append(
                    (
                        "shelter",
                        f"Separate women-and-children section rule ({camp_src})",
                        "Cannot remove separate women-and-children section at relief camps.",
                    )
                )

        elif atype == "update_shifts":
            prop_hrs = act.get("proposed_hours_per_volunteer")
            if prop_hrs is not None and float(prop_hrs) > state.shifts.max_hours_per_day:
                src = ", ".join(state.shifts.source_messages) or "volunteer rules"
                rejections.append(
                    (
                        "shifts",
                        f"Max volunteer hours/day limit ({state.shifts.max_hours_per_day:g} hrs from {src})",
                        f"Proposed {float(prop_hrs):g} hrs/day exceeds {state.shifts.max_hours_per_day:g} hr daily limit.",
                    )
                )
            prop_min = act.get("proposed_volunteers_per_camp")
            if (
                prop_min is not None
                and state.shifts.min_volunteers_per_camp_per_shift > 0
                and int(prop_min) < state.shifts.min_volunteers_per_camp_per_shift
            ):
                src = ", ".join(state.shifts.source_messages) or "volunteer rules"
                rejections.append(
                    (
                        "shifts",
                        f"Minimum volunteers per camp per shift ({state.shifts.min_volunteers_per_camp_per_shift} from {src})",
                        f"Proposed {prop_min} volunteers/camp is below required minimum of {state.shifts.min_volunteers_per_camp_per_shift}.",
                    )
                )

        elif atype == "update_medical":
            prop_time = act.get("proposed_doctor_time_24h")
            if prop_time:
                pmin = _parse_hhmm(str(prop_time), -1)
                smin = _parse_hhmm(state.medical.doctor_start_24h, 480)
                emin = _parse_hhmm(state.medical.doctor_end_24h, 1080)
                if pmin != -1 and (pmin < smin or pmin > emin):
                    src = ", ".join(state.medical.source_messages) or "medical rules"
                    rejections.append(
                        (
                            "medical",
                            f"Doctor availability window ({_fmt_time_12h(smin)}-{_fmt_time_12h(emin)} from {src})",
                            f"Proposed appointment at {prop_time} is outside {state.medical.doctor_name}'s available hours.",
                        )
                    )
            if act.get("cold_chain_power_available") is False and state.medical.cold_chain_power_required:
                # Note: if cold van itself broke down, that's update_fleet; if proposing unpowered transport:
                src = ", ".join(state.medical.source_messages) or "medical rules"
                rejections.append(
                    (
                        "medical",
                        f"Cold-chain power requirement ({src})",
                        "Vaccines and insulin cannot be transported without powered cold box.",
                    )
                )

    if rejections:
        primary_area, primary_rule, primary_detail = rejections[0]
        all_details = " | ".join(d for _, _, d in rejections)
        new_msg.status = "REJECTED"
        new_msg.specific_reason = f"{primary_rule}: {all_details}"
        state.messages.append(new_msg)
        for area, rule_broken, detail in rejections:
            state.trace.rule_events.append(
                RuleEvent(
                    phase=phase,
                    message_id=new_msg.message_id,
                    action="REJECTED",
                    area=area,
                    rule_broken=rule_broken,
                    details=detail,
                )
            )
        return state

    # Second pass: apply valid updates
    for act in actions:
        atype = str(act.get("action_type") or "")

        if atype == "update_ration_rate" and act.get("rate_pkr_per_kg") is not None:
            new_rate = float(act["rate_pkr_per_kg"])
            prev_active = [r for r in state.ration_rates if r.is_active]
            prev_delivery_free = prev_active[-1].delivery_free if prev_active else True
            prev_delivery_cost = prev_active[-1].delivery_cost_pkr if prev_active else 0.0
            for r in prev_active:
                r.is_active = False
                for m in state.messages:
                    if m.message_id == r.source_message and m.status == "ACTIVE":
                        m.status = "STALE"
                        m.specific_reason = (
                            f"Superseded by {new_msg.message_id}: ration rate updated to {_fmt_pkr(new_rate)}/kg."
                        )
                        state.trace.rule_events.append(
                            RuleEvent(
                                phase=phase,
                                message_id=m.message_id,
                                action="STALE",
                                area="food",
                                rule_broken=f"Superseded by newer rate in {new_msg.message_id}",
                                details=m.specific_reason,
                            )
                        )
            del_free = act.get("delivery_free")
            del_cost = act.get("delivery_cost_pkr")
            state.ration_rates.append(
                RateClaim(
                    rate_pkr_per_kg=new_rate,
                    delivery_free=prev_delivery_free if del_free is None else bool(del_free),
                    delivery_cost_pkr=prev_delivery_cost if del_cost is None else float(del_cost),
                    effective_day=1,
                    effective_note="kal se / effective immediately for operation"
                    if act.get("effective_from_tomorrow")
                    else str(act.get("note") or ""),
                    is_active=True,
                    source_message=new_msg.message_id,
                    date=new_msg.date,
                )
            )
            applied_notes.append(
                ("food", "Latest non-stale supplier rate", f"Ration rate updated to {_fmt_pkr(new_rate)}/kg ({new_msg.message_id}).")
            )

        elif atype == "update_family_count" and act.get("count") is not None:
            cnt = int(act["count"])
            mode = str(act.get("mode") or "set")
            is_ret = bool(act.get("is_retraction", False))
            if act.get("people_per_family"):
                state.people_per_family = int(act["people_per_family"])
            target = (cur_families + cnt) if mode == "delta" else cnt
            if state.family_resolution_rule == "higher" and not is_ret and target < cur_families:
                new_msg.status = "STALE"
                new_msg.specific_reason = (
                    f"Reported {target} families, kept higher count {cur_families} per rule ({state.family_rule_source_message})."
                )
                state.trace.rule_events.append(
                    RuleEvent(
                        phase=phase,
                        message_id=new_msg.message_id,
                        action="STALE",
                        area="shelter",
                        rule_broken=f"Higher family count rule ({state.family_rule_source_message})",
                        details=new_msg.specific_reason,
                    )
                )
            else:
                if is_ret:
                    for fc in state.family_counts:
                        fc.is_retracted = True
                state.family_counts.append(
                    FamilyCountClaim(
                        count=target,
                        source_message=new_msg.message_id,
                        date=new_msg.date,
                        note=str(act.get("note") or ""),
                    )
                )
                applied_notes.append(
                    ("shelter", "Family count update", f"Family count updated to {target} ({new_msg.message_id}).")
                )

        elif atype == "update_camp" and act.get("camp_name"):
            cname = str(act["camp_name"])
            matched = next((c for c in state.camps if _match_name(c.name, cname)), None)
            if matched is None and act.get("capacity_people") is not None:
                state.camps.append(
                    CampSpec(
                        name=cname,
                        capacity_people=int(act["capacity_people"]),
                        is_open=bool(act.get("is_open", True)),
                        source_message=new_msg.message_id,
                    )
                )
            elif matched is not None:
                if act.get("capacity_people") is not None:
                    matched.capacity_people = int(act["capacity_people"])
                if act.get("capacity_delta") is not None:
                    matched.capacity_people = max(0, matched.capacity_people + int(act["capacity_delta"]))
                if act.get("is_open") is not None:
                    matched.is_open = bool(act["is_open"])
            applied_notes.append(
                ("shelter", "Camp capacity update", f"Updated camp '{cname}' ({new_msg.message_id}).")
            )

        elif atype == "update_pool_funds" and act.get("pool_name"):
            pname = str(act["pool_name"])
            pool = next((p for p in state.donor_pools if _match_name(p.name, pname) or any(_match_name(cat, pname) for cat in p.allowed_categories)), None)
            if pool:
                if act.get("new_total_pkr") is not None:
                    pool.total_pkr = float(act["new_total_pkr"])
                elif act.get("delta_pkr") is not None:
                    pool.total_pkr = max(0.0, pool.total_pkr + float(act["delta_pkr"]))
                if act.get("tranche_cancelled_date"):
                    cd = str(act["tranche_cancelled_date"])
                    pool.tranches = [t for t in pool.tranches if not _match_name(t.release_date, cd)]
                    pool.total_pkr = sum(t.amount_pkr for t in pool.tranches)
                applied_notes.append(
                    ("budget", "Donor pool update", f"Updated {pool.name} to {_fmt_pkr(pool.total_pkr)} ({new_msg.message_id}).")
                )

        elif atype == "update_fleet":
            v = _find_vehicle(state, act.get("vehicle_type"))
            if v:
                if act.get("available_count") is not None:
                    v.available_count = max(0, int(act["available_count"]))
                if act.get("delta_count") is not None:
                    v.available_count = max(0, v.available_count + int(act["delta_count"]))
                if act.get("max_kg") is not None:
                    v.max_kg = float(act["max_kg"])
                if act.get("cost_per_trip_pkr") is not None:
                    v.cost_per_trip_pkr = float(act["cost_per_trip_pkr"])
                if act.get("has_cold_box_power") is not None:
                    v.has_cold_box_power = bool(act["has_cold_box_power"])
                applied_notes.append(
                    ("transport", "Fleet update", f"Updated {v.label}: available={v.available_count}, max_kg={v.max_kg} ({new_msg.message_id}).")
                )

        elif atype == "update_road_closure":
            loc = str(act.get("location") or "Road")
            is_closed = bool(act.get("is_closed", True))
            existing = next((rc for rc in state.road_closures if _match_name(rc.location, loc)), None)
            if existing:
                existing.is_closed = is_closed
                if act.get("allowed_vehicle_types"):
                    existing.allowed_vehicle_types = [_norm_vehicle_type(str(x)) for x in act["allowed_vehicle_types"]]
                if act.get("blocked_vehicle_types"):
                    existing.blocked_vehicle_types = [_norm_vehicle_type(str(x)) for x in act["blocked_vehicle_types"]]
                existing.description = str(act.get("note") or existing.description)
            else:
                state.road_closures.append(
                    RoadClosure(
                        location=loc,
                        affected_camps=[str(x) for x in (act.get("affected_camps") or [])],
                        allowed_vehicle_types=[_norm_vehicle_type(str(x)) for x in (act.get("allowed_vehicle_types") or [])],
                        blocked_vehicle_types=[_norm_vehicle_type(str(x)) for x in (act.get("blocked_vehicle_types") or [])],
                        description=str(act.get("note") or ""),
                        is_closed=is_closed,
                        source_message=new_msg.message_id,
                    )
                )
            _apply_road_closures_to_camps(state)
            applied_notes.append(
                ("transport", "Road status update", f"Road '{loc}' closed={is_closed} ({new_msg.message_id}).")
            )

        elif atype == "update_medical":
            if act.get("doctor_name"):
                state.medical.doctor_name = str(act["doctor_name"])
            if act.get("doctor_start_24h"):
                state.medical.doctor_start_24h = str(act["doctor_start_24h"])
            if act.get("doctor_end_24h"):
                state.medical.doctor_end_24h = str(act["doctor_end_24h"])
            if act.get("medicine_pack_pkr_per_person") is not None:
                state.medical.medicine_pack_pkr_per_person = float(act["medicine_pack_pkr_per_person"])
            applied_notes.append(
                ("medical", "Medical schedule/cost update", f"Updated medical parameters ({new_msg.message_id}).")
            )

        elif atype == "update_shifts":
            if act.get("total_volunteers") is not None:
                state.shifts.total_volunteers = max(0, int(act["total_volunteers"]))
            if act.get("delta_volunteers") is not None:
                state.shifts.total_volunteers = max(0, state.shifts.total_volunteers + int(act["delta_volunteers"]))
            if act.get("max_hours_per_day") is not None:
                state.shifts.max_hours_per_day = float(act["max_hours_per_day"])
            if act.get("min_volunteers_per_camp_per_shift") is not None:
                state.shifts.min_volunteers_per_camp_per_shift = int(act["min_volunteers_per_camp_per_shift"])
            applied_notes.append(
                ("shifts", "Volunteer staffing update", f"Volunteers={state.shifts.total_volunteers} ({new_msg.message_id}).")
            )

        elif atype == "update_unit_cost" and act.get("cost_pkr") is not None:
            item = _norm(str(act.get("item") or ""))
            if "bedding" in item:
                state.bedding_kit_pkr_per_family = float(act["cost_pkr"])
            elif "med" in item:
                state.medical.medicine_pack_pkr_per_person = float(act["cost_pkr"])
            applied_notes.append(
                ("budget", "Unit cost update", f"Updated {item or 'unit'} cost to {_fmt_pkr(float(act['cost_pkr']))} ({new_msg.message_id}).")
            )

        elif atype == "update_operation_days" and act.get("operation_days") is not None:
            state.operation_days = int(act["operation_days"])
            if act.get("date_range"):
                state.date_range = str(act["date_range"])
            applied_notes.append(
                ("food", "Operation duration update", f"Operation days={state.operation_days} ({new_msg.message_id}).")
            )

    state.messages.append(new_msg)
    for area, rule_name, detail in applied_notes:
        state.trace.rule_events.append(
            RuleEvent(
                phase=phase,
                message_id=new_msg.message_id,
                action="APPLIED",
                area=area,
                rule_broken=rule_name,
                details=detail,
            )
        )
    return state


def generate_plan(state: WorldState) -> PlanOutput:
    """Compute a complete, validated 6-area PlanOutput purely in Python."""
    shortfalls: list[ShortfallEvent] = []
    op_days = max(1, state.operation_days)
    resolved_families, fam_src, fam_decision = _resolve_families(state)
    estimated_people = resolved_families * state.people_per_family
    women_children_total = round(estimated_people * state.women_children_pct)

    # 1. SHELTER ALLOCATION
    open_camps = [c for c in state.camps if c.is_open and c.capacity_people > 0]
    total_capacity = sum(c.capacity_people for c in open_camps)
    # Prefer fully accessible camps first so restricted-access camps take minimal cargo
    ordered_camps = sorted(
        open_camps,
        key=lambda c: (len(c.blocked_vehicle_types) > 0 or len(c.allowed_vehicle_types) > 0, -c.capacity_people),
    )

    remaining_people = estimated_people
    camp_allocations: list[dict[str, Any]] = []
    for camp in ordered_camps:
        assigned = min(camp.capacity_people, remaining_people)
        remaining_people -= assigned
        wc = round(assigned * state.women_children_pct)
        gen = assigned - wc
        camp_allocations.append(
            {
                "camp_name": camp.name,
                "capacity": camp.capacity_people,
                "assigned_people": assigned,
                "women_children_reserved": wc,
                "general_section": gen,
                "separate_wc_section": camp.women_children_separate_required,
                "access_notes": camp.access_notes,
                "blocked_vehicle_types": camp.blocked_vehicle_types,
                "allowed_vehicle_types": camp.allowed_vehicle_types,
            }
        )

    unhoused = max(0, remaining_people)
    shelter_status: Any = "VALID"
    if unhoused > 0:
        shelter_status = "SHORTFALL"
        shortfalls.append(
            ShortfallEvent(
                area="shelter",
                item="Camp bed capacity",
                needed=float(estimated_people),
                available=float(total_capacity),
                action_taken=(
                    f"Prioritized women & children ({women_children_total}) per Priority Rule #3; "
                    f"{unhoused} displaced people require overflow/emergency tents."
                ),
                source_messages=[c.source_message for c in open_camps if c.source_message],
                rule="Camp capacity limits respected; vulnerable women & children sheltered first",
            )
        )

    # 2. FOOD PLAN
    active_rates = [r for r in state.ration_rates if r.is_active]
    active_rate = active_rates[-1] if active_rates else RateClaim(rate_pkr_per_kg=0.0)
    daily_ration_kg = _daily_ration_kg(state, resolved_families, estimated_people)
    total_ration_kg = daily_ration_kg * op_days
    food_cost_raw = total_ration_kg * active_rate.rate_pkr_per_kg + (
        0.0 if active_rate.delivery_free else active_rate.delivery_cost_pkr
    )

    food_pools = [p for p in state.donor_pools if "food" in p.allowed_categories]
    food_pool_total = sum(p.total_pkr for p in food_pools)
    # Check tranche timing across operation days
    daily_food_spend = food_cost_raw / op_days if op_days else food_cost_raw
    tranche_shortfall = False
    for day in range(1, op_days + 1):
        released_by_day = sum(
            t.amount_pkr
            for p in food_pools
            for t in p.tranches
            if t.release_day <= day
        )
        cum_needed = daily_food_spend * day
        if cum_needed > released_by_day + 1e-6:
            tranche_shortfall = True
            shortfalls.append(
                ShortfallEvent(
                    area="food",
                    item=f"Day {day} food tranche cashflow",
                    needed=round(cum_needed, 2),
                    available=round(released_by_day, 2),
                    action_taken="Staggered food procurement to match donor tranche release schedule without crossing pools.",
                    source_messages=[p.source_message for p in food_pools if p.source_message],
                    rule="Donor tranche release dates & pool isolation respected",
                )
            )
            break

    food_status: Any = "VALID"
    food_spent = food_cost_raw
    if food_pool_total > 0 and food_cost_raw > food_pool_total:
        food_status = "SHORTFALL"
        food_spent = food_pool_total
        shortfalls.append(
            ShortfallEvent(
                area="food",
                item="5-day food ration budget",
                needed=round(food_cost_raw, 2),
                available=round(food_pool_total, 2),
                action_taken=(
                    f"Allocated full Food Pool ({_fmt_pkr(food_pool_total)}); "
                    f"shortfall of {_fmt_pkr(food_cost_raw - food_pool_total)} cannot be pulled from Medical or Shelter pools."
                ),
                source_messages=[p.source_message for p in food_pools if p.source_message],
                rule="Food fund pool only (no cross-pool transfers)",
            )
        )
    elif tranche_shortfall:
        food_status = "WARNING"

    food_schedule = [
        {
            "day": f"Day {d}",
            "families": resolved_families,
            "daily_ration_kg": round(daily_ration_kg, 2),
            "rate_pkr_per_kg": active_rate.rate_pkr_per_kg,
            "daily_cost_pkr": round(daily_food_spend, 2),
            "delivery": "Free" if active_rate.delivery_free else _fmt_pkr(active_rate.delivery_cost_pkr),
        }
        for d in range(1, op_days + 1)
    ]

    # 3. TRANSPORT PLAN (Weight limits + Road closures + Cold chain)
    routes: list[dict[str, Any]] = []
    transport_cost = 0.0
    transport_status: Any = "VALID"
    total_assigned_people = max(1, sum(a["assigned_people"] for a in camp_allocations))

    restricted_allocs = [
        a for a in camp_allocations if a["blocked_vehicle_types"] or a["allowed_vehicle_types"]
    ]
    unrestricted_allocs = [
        a for a in camp_allocations if not (a["blocked_vehicle_types"] or a["allowed_vehicle_types"])
    ]

    # Unrestricted camps -> prefer trucks, then largest non-cold cargo vehicle
    unrestricted_people = sum(a["assigned_people"] for a in unrestricted_allocs)
    unrestricted_kg = round(total_ration_kg * (unrestricted_people / total_assigned_people), 2)
    truck_candidates = sorted(
        [v for v in state.fleet if v.available_count > 0 and not v.has_cold_box_power],
        key=lambda v: (v.vehicle_type != "truck", -v.max_kg),
    )
    if not truck_candidates:
        truck_candidates = sorted(
            [v for v in state.fleet if v.available_count > 0],
            key=lambda v: -v.max_kg,
        )
    trucks_needed = 0
    if unrestricted_kg > 0:
        if truck_candidates:
            tv = truck_candidates[0]
            trucks_needed = math.ceil(unrestricted_kg / tv.max_kg)
            trip_cost = trucks_needed * tv.cost_per_trip_pkr
            transport_cost += trip_cost
            routes.append(
                {
                    "route": ", ".join(a["camp_name"] for a in unrestricted_allocs) or "Main camps",
                    "vehicle": tv.label,
                    "cargo": f"{unrestricted_kg:g} kg dry rations ({op_days} days)",
                    "trips_needed": trucks_needed,
                    "max_kg_per_trip": tv.max_kg,
                    "fleet_available": tv.available_count,
                    "cost_pkr": trip_cost,
                    "constraint": f"Stays before closed road; <= {int(tv.max_kg):,} kg/trip",
                }
            )
        else:
            transport_status = "SHORTFALL"
            shortfalls.append(
                ShortfallEvent(
                    area="transport",
                    item="Ration trucks",
                    needed=unrestricted_kg,
                    available=0.0,
                    action_taken="No trucks available; reroute using available pickups if capacity permits.",
                    source_messages=[],
                    rule="Vehicle availability & weight limits",
                )
            )

    # Restricted camps (e.g. BHU past Dhok Bridge -> 4x4 pickup only)
    for ra in restricted_allocs:
        camp_kg = round(total_ration_kg * (ra["assigned_people"] / total_assigned_people), 2)
        allowed = set(ra["allowed_vehicle_types"])
        blocked = set(ra["blocked_vehicle_types"])
        eligible = [
            v
            for v in state.fleet
            if v.available_count > 0
            and (not allowed or v.vehicle_type in allowed)
            and v.vehicle_type not in blocked
        ]
        if eligible:
            pv = eligible[0]
            trips = math.ceil(camp_kg / pv.max_kg) if camp_kg > 0 else 0
            trip_cost = trips * pv.cost_per_trip_pkr
            transport_cost += trip_cost
            routes.append(
                {
                    "route": ra["camp_name"],
                    "vehicle": pv.label,
                    "cargo": f"{camp_kg:g} kg dry rations ({op_days} days)",
                    "trips_needed": trips,
                    "max_kg_per_trip": pv.max_kg,
                    "fleet_available": pv.available_count,
                    "cost_pkr": trip_cost,
                    "constraint": ra["access_notes"],
                }
            )
        else:
            transport_status = "SHORTFALL"
            shortfalls.append(
                ShortfallEvent(
                    area="transport",
                    item=f"Road-compliant vehicle for {ra['camp_name']}",
                    needed=camp_kg,
                    available=0.0,
                    action_taken=f"No vehicle allowed on {ra['access_notes']} is currently available.",
                    source_messages=[],
                    rule="Road closure vehicle access restriction",
                )
            )

    # Cold-chain medical van
    cold_vans = [v for v in state.fleet if v.available_count > 0 and v.has_cold_box_power]
    cold_chain_active = False
    if state.medical.cold_chain_power_required or state.medical.cold_chain_items:
        if cold_vans:
            cv = cold_vans[0]
            cold_chain_active = True
            # 1 cold-box trip per operation day (or minimum 1)
            cold_trips = op_days
            cold_cost = cold_trips * cv.cost_per_trip_pkr
            transport_cost += cold_cost
            routes.append(
                {
                    "route": "All accessible camps (+ powered bridge handoff if needed)",
                    "vehicle": cv.label,
                    "cargo": f"Cold-chain ({', '.join(state.medical.cold_chain_items) or 'vaccines/insulin'}) & {estimated_people} medicine packs",
                    "trips_needed": cold_trips,
                    "max_kg_per_trip": cv.max_kg,
                    "fleet_available": cv.available_count,
                    "cost_pkr": cold_cost,
                    "constraint": "Powered cold box active for entire trip (Priority #1)",
                }
            )
        else:
            transport_status = "SHORTFALL"
            shortfalls.append(
                ShortfallEvent(
                    area="medical",
                    item="Powered cold-box transport",
                    needed=1.0,
                    available=0.0,
                    action_taken="CRITICAL: No powered cold-box vehicle available; vaccines/insulin cannot be moved safely.",
                    source_messages=state.medical.source_messages,
                    rule="Vaccines and insulin must stay in a cold box with power for the whole trip",
                )
            )

    # 4. MEDICAL PLAN
    med_unit = state.medical.medicine_pack_pkr_per_person
    med_cost_needed = estimated_people * med_unit
    med_pools = [p for p in state.donor_pools if "medical" in p.allowed_categories]
    med_pool_total = sum(p.total_pkr for p in med_pools)
    med_status: Any = "VALID" if cold_chain_active or not state.medical.cold_chain_power_required else "SHORTFALL"
    med_packs_funded = estimated_people
    med_spent = med_cost_needed
    if med_pool_total > 0 and med_cost_needed > med_pool_total:
        med_status = "SHORTFALL"
        med_packs_funded = int(med_pool_total // med_unit) if med_unit > 0 else 0
        med_spent = med_packs_funded * med_unit
        shortfalls.append(
            ShortfallEvent(
                area="medical",
                item="Medicine packs",
                needed=med_cost_needed,
                available=med_pool_total,
                action_taken=f"Funded {med_packs_funded}/{estimated_people} packs within isolated Medical Pool ({_fmt_pkr(med_pool_total)}).",
                source_messages=[p.source_message for p in med_pools if p.source_message],
                rule="Medical fund pool only (no cross-pool transfers)",
            )
        )

    doc_start_min = _parse_hhmm(state.medical.doctor_start_24h, 480)
    doc_end_min = _parse_hhmm(state.medical.doctor_end_24h, 1080)
    doc_window = f"{_fmt_time_12h(doc_start_min)} - {_fmt_time_12h(doc_end_min)}"

    # 5. BUDGET & PRIORITY ALLOCATION (Strict pool isolation)
    bedding_needed = resolved_families * state.bedding_kit_pkr_per_family

    # Track per-pool spend strictly by pool allowed_categories
    pool_spent: dict[int, float] = {i: 0.0 for i in range(len(state.donor_pools))}

    def _allocate_from_pools(category: str, amount_needed: float, prefer_exclusive: bool = True) -> float:
        remaining = amount_needed
        indices = [i for i, p in enumerate(state.donor_pools) if category in p.allowed_categories]
        if prefer_exclusive:
            indices.sort(key=lambda idx: len(state.donor_pools[idx].allowed_categories))
        for idx in indices:
            if remaining <= 0:
                break
            avail = max(0.0, state.donor_pools[idx].total_pkr - pool_spent[idx])
            take = min(avail, remaining)
            pool_spent[idx] += take
            remaining -= take
        return amount_needed - remaining

    # Allocate food & medical from their own isolated pools
    if food_pools:
        _allocate_from_pools("food", food_spent)
    if med_pools:
        _allocate_from_pools("medical", med_spent)

    # Priority Rule inside Transport / Shelter pools: (4) Critical Transport FIRST, then (5) Bedding kits
    transport_pool_avail = sum(
        max(0.0, p.total_pkr - pool_spent[i])
        for i, p in enumerate(state.donor_pools)
        if "transport" in p.allowed_categories
    )
    has_transport_pools = any("transport" in p.allowed_categories for p in state.donor_pools)
    if has_transport_pools:
        transport_funded = _allocate_from_pools("transport", transport_cost, prefer_exclusive=True)
        if transport_cost > transport_pool_avail + 1e-6:
            shortfalls.append(
                ShortfallEvent(
                    area="budget",
                    item="Critical transport",
                    needed=transport_cost,
                    available=transport_pool_avail,
                    action_taken="Allocated full transport-eligible pool to critical transport; insufficient funds for remaining transport/bedding.",
                    source_messages=[p.source_message for p in state.donor_pools if "transport" in p.allowed_categories and p.source_message],
                    rule="Money must not move between donor funds; transport funded before bedding",
                )
            )
    else:
        transport_funded = transport_cost

    shelter_pool_avail = sum(
        max(0.0, p.total_pkr - pool_spent[i])
        for i, p in enumerate(state.donor_pools)
        if "shelter" in p.allowed_categories
    )
    has_shelter_pools = any("shelter" in p.allowed_categories for p in state.donor_pools)
    if state.bedding_kit_pkr_per_family > 0:
        if not has_shelter_pools:
            bedding_kits_funded = resolved_families
            bedding_spent = bedding_needed
        elif shelter_pool_avail >= bedding_needed:
            bedding_kits_funded = resolved_families
            bedding_spent = _allocate_from_pools("shelter", bedding_needed, prefer_exclusive=True)
        else:
            bedding_kits_funded = int(shelter_pool_avail // state.bedding_kit_pkr_per_family)
            bedding_spent = _allocate_from_pools(
                "shelter",
                bedding_kits_funded * state.bedding_kit_pkr_per_family,
                prefer_exclusive=True,
            )
            shortfalls.append(
                ShortfallEvent(
                    area="budget",
                    item="Bedding kits",
                    needed=bedding_needed,
                    available=shelter_pool_avail,
                    action_taken=(
                        f"Funded critical transport first ({_fmt_pkr(transport_funded)}); "
                        f"funded {bedding_kits_funded}/{resolved_families} bedding kits with remaining {_fmt_pkr(shelter_pool_avail)}."
                    ),
                    source_messages=[p.source_message for p in state.donor_pools if "shelter" in p.allowed_categories and p.source_message],
                    rule="Life-Safety Priority Rule + no cross-pool transfers",
                )
            )
    else:
        bedding_kits_funded = 0
        bedding_spent = 0.0

    budget_details: list[dict[str, Any]] = []
    for i, p in enumerate(state.donor_pools):
        spent = pool_spent[i]
        budget_details.append(
            {
                "pool_name": p.name,
                "donor": p.donor,
                "total_pkr": p.total_pkr,
                "spent_pkr": round(spent, 2),
                "remaining_pkr": round(max(0.0, p.total_pkr - spent), 2),
                "restriction": ", ".join(p.allowed_categories) + " only",
                "tranches": [
                    {"release_date": t.release_date, "release_day": t.release_day, "amount_pkr": t.amount_pkr}
                    for t in p.tranches
                ],
                "source_message": p.source_message,
            }
        )

    total_budget = sum(p.total_pkr for p in state.donor_pools)
    total_spent = round(food_spent + med_spent + transport_funded + bedding_spent, 2)
    budget_status: Any = "SHORTFALL" if any(s.area == "budget" for s in shortfalls) else "VALID"

    # 6. VOLUNTEER SHIFTS + DOCTOR HOURS
    open_min = _parse_hhmm(state.shifts.open_time_24h, 480)
    close_min = _parse_hhmm(state.shifts.close_time_24h, 1200)
    num_shifts = max(1, state.shifts.num_shifts)
    shift_mins = int(state.shifts.shift_hours * 60) if state.shifts.shift_hours else (close_min - open_min) // num_shifts
    max_shifts_per_vol = max(1, int(state.shifts.max_hours_per_day // max(0.5, state.shifts.shift_hours)))

    req_per_camp_shift = state.shifts.min_volunteers_per_camp_per_shift
    num_camps = len(open_camps)
    req_slots_per_day = num_camps * num_shifts * req_per_camp_shift
    avail_slots_per_day = state.shifts.total_volunteers * max_shifts_per_vol

    shift_table: list[dict[str, Any]] = []
    shifts_status: Any = "VALID"
    vol_cursor = 1
    total_slots_pool = avail_slots_per_day

    for s_idx in range(num_shifts):
        s_start = open_min + s_idx * shift_mins
        s_end = min(close_min, s_start + shift_mins)
        overlap_start = max(s_start, doc_start_min)
        overlap_end = min(s_end, doc_end_min)
        if overlap_end > overlap_start:
            doc_note = f"{state.medical.doctor_name}: {_fmt_time_12h(overlap_start)} - {_fmt_time_12h(overlap_end)}"
            if overlap_end < s_end:
                doc_note += f" (No doctor {_fmt_time_12h(overlap_end)} - {_fmt_time_12h(s_end)}; critical care scheduled before {_fmt_time_12h(overlap_end)})"
        else:
            doc_note = f"No doctor coverage ({state.medical.doctor_name} ends {_fmt_time_12h(doc_end_min)})"

        for camp in open_camps:
            assigned_vols = min(req_per_camp_shift, total_slots_pool) if req_per_camp_shift > 0 else 0
            total_slots_pool -= assigned_vols
            if assigned_vols > 0:
                vol_range = f"V{vol_cursor}-V{vol_cursor + assigned_vols - 1}"
                vol_cursor += assigned_vols
            else:
                vol_range = "None"
            shift_table.append(
                {
                    "shift": f"Shift {chr(65 + s_idx)} ({_fmt_time_12h(s_start)} - {_fmt_time_12h(s_end)})",
                    "camp": camp.name,
                    "volunteers_assigned": assigned_vols,
                    "required_min": req_per_camp_shift,
                    "volunteer_ids": vol_range,
                    "hours_per_volunteer": state.shifts.shift_hours,
                    "doctor_coverage": doc_note,
                }
            )

    if req_slots_per_day > avail_slots_per_day:
        shifts_status = "SHORTFALL"
        shortfalls.append(
            ShortfallEvent(
                area="shifts",
                item="Volunteer shift slots",
                needed=float(req_slots_per_day),
                available=float(avail_slots_per_day),
                action_taken=f"Assigned {avail_slots_per_day}/{req_slots_per_day} daily slots respecting {state.shifts.max_hours_per_day:g} hr max/volunteer.",
                source_messages=state.shifts.source_messages,
                rule="Max daily hours/volunteer & min volunteers per camp per shift",
            )
        )

    # Flagged messages
    flagged = [
        FlaggedMessage(
            message_id=m.message_id,
            sender=m.sender,
            date=m.date,
            raw_text=m.raw_text,
            status=m.status,  # type: ignore[arg-type]
            specific_reason=m.specific_reason or f"Marked {m.status}",
        )
        for m in state.messages
        if m.status in {"STALE", "REJECTED", "IRRELEVANT"}
    ]

    overall_status: Any = "PARTIAL" if shortfalls else "VALID"

    areas: dict[PlanAreaName, AreaPlan] = {
        "shelter": AreaPlan(
            status=shelter_status,
            headline=f"{estimated_people} people ({resolved_families} families) across {num_camps} camps (Capacity: {total_capacity})",
            key_metrics=[
                KeyMetric(label="Resolved Families", value=str(resolved_families), unit="families"),
                KeyMetric(label="Estimated People", value=str(estimated_people), unit=f"{state.people_per_family}/family"),
                KeyMetric(label="Total Camp Capacity", value=str(total_capacity), unit="people"),
                KeyMetric(label=f"Women & Children ({int(state.women_children_pct*100)}%)", value=str(women_children_total), unit="separate section"),
            ],
            details=camp_allocations,
            constraints_checked=[
                f"Camp capacities respected ({estimated_people} / {total_capacity})",
                "Separate women-and-children section enforced at every camp",
                f"Bedding kits funded: {bedding_kits_funded}/{resolved_families} ({_fmt_pkr(bedding_spent)})",
            ],
            decisions=[
                DecisionTrace(
                    decision=fam_decision,
                    source_message=fam_src or "msg-1",
                    rule=f"Family resolution rule ({state.family_resolution_rule})",
                )
            ],
        ),
        "food": AreaPlan(
            status=food_status,
            headline=f"{int(round(total_ration_kg)):,} kg total ration for {op_days} days @ {_fmt_pkr(active_rate.rate_pkr_per_kg)}/kg",
            key_metrics=[
                KeyMetric(label="Daily Ration", value=f"{int(round(daily_ration_kg)):,}", unit="kg/day"),
                KeyMetric(label=f"{op_days}-Day Total", value=f"{int(round(total_ration_kg)):,}", unit="kg"),
                KeyMetric(label="Active Rate", value=_fmt_pkr(active_rate.rate_pkr_per_kg), unit="/kg (" + ("free delivery" if active_rate.delivery_free else "plus delivery") + ")"),
                KeyMetric(label="Food Spend", value=_fmt_pkr(food_spent), unit=f"of {_fmt_pkr(food_pool_total)} pool"),
            ],
            details=food_schedule,
            constraints_checked=[
                "Food donor pool isolation respected",
                "Latest non-stale supplier rate applied",
                "Donor tranche release schedule verified",
            ],
            decisions=[
                DecisionTrace(
                    decision=f"Applied rate {_fmt_pkr(active_rate.rate_pkr_per_kg)}/kg for {int(round(total_ration_kg)):,} kg = {_fmt_pkr(food_spent)}",
                    source_message=active_rate.source_message or state.ration_rule_source_message,
                    rule="Use latest non-stale supplier rate & ration formula",
                )
            ],
        ),
        "transport": AreaPlan(
            status=transport_status,
            headline=f"{trucks_needed} truck trips + road-compliant & powered cold-chain routing ({_fmt_pkr(transport_cost)})",
            key_metrics=[
                KeyMetric(label="Truck Trips Needed", value=str(trucks_needed), unit=f"for {int(round(unrestricted_kg)):,} kg"),
                KeyMetric(label="Total Transport Cost", value=_fmt_pkr(transport_cost), unit="Shelter+Transport pool"),
                KeyMetric(label="Cold-Chain Van", value="Active" if cold_chain_active else "UNAVAILABLE", unit="Generator cold box"),
                KeyMetric(label="Road Closures", value=str(sum(1 for rc in state.road_closures if rc.is_closed)), unit="active restrictions"),
            ],
            details=routes,
            constraints_checked=[
                "Vehicle weight limits strictly enforced",
                "Closed roads avoided (restricted camps served by allowed vehicles only)",
                "Powered cold-box van assigned to vaccines & insulin",
            ],
            decisions=[
                DecisionTrace(
                    decision=f"Routed {len(routes)} compliant trip groups totaling {_fmt_pkr(transport_cost)}",
                    source_message=", ".join(dict.fromkeys([v.source_message for v in state.fleet if v.source_message] + [rc.source_message for rc in state.road_closures if rc.source_message])) or "fleet",
                    rule="Weight limits, road closures, and cold-chain power rules",
                )
            ],
        ),
        "medical": AreaPlan(
            status=med_status,
            headline=f"{med_packs_funded} medicine packs ({_fmt_pkr(med_spent)}); {state.medical.doctor_name} {doc_window}",
            key_metrics=[
                KeyMetric(label="Medicine Packs", value=str(med_packs_funded), unit=f"{_fmt_pkr(med_spent)} total"),
                KeyMetric(label="Medical Pool Left", value=_fmt_pkr(max(0.0, med_pool_total - med_spent)), unit=f"of {_fmt_pkr(med_pool_total)}"),
                KeyMetric(label="Doctor Window", value=doc_window, unit=state.medical.doctor_name),
                KeyMetric(label="Cold Chain", value="Active" if cold_chain_active else "ALERT", unit=", ".join(state.medical.cold_chain_items) or "Vaccines/insulin"),
            ],
            details=[
                {
                    "item": "Medicine Packs",
                    "quantity": med_packs_funded,
                    "unit_cost_pkr": med_unit,
                    "total_cost_pkr": med_spent,
                    "pool": "Medical Fund only",
                },
                {
                    "item": "Cold-Chain Items",
                    "items": ", ".join(state.medical.cold_chain_items) or "Vaccines & insulin",
                    "power_required": state.medical.cold_chain_power_required,
                    "status": "Protected (Generator Van)" if cold_chain_active else "UNPROTECTED",
                },
                {
                    "item": "Doctor Coverage",
                    "doctor": state.medical.doctor_name,
                    "window": doc_window,
                    "gap_mitigation": f"Schedule critical procedures before {_fmt_time_12h(doc_end_min)}",
                },
            ],
            constraints_checked=[
                "Medical fund pool isolated",
                "Powered cold-chain verified for whole trip",
                f"Doctor hours ({doc_window}) integrated with volunteer shifts",
            ],
            decisions=[
                DecisionTrace(
                    decision=f"Funded {med_packs_funded} medicine packs and scheduled {state.medical.doctor_name} ({doc_window})",
                    source_message=", ".join(state.medical.source_messages) or "medical",
                    rule="Medical pool restriction, cold-chain power, and doctor availability",
                )
            ],
        ),
        "budget": AreaPlan(
            status=budget_status,
            headline=f"{len(state.donor_pools)} isolated donor pools — {_fmt_pkr(total_spent)} planned of {_fmt_pkr(total_budget)}",
            key_metrics=[
                KeyMetric(label="Total Donor Budget", value=_fmt_pkr(total_budget), unit=f"{len(state.donor_pools)} isolated pools"),
                KeyMetric(label="Total Planned Spend", value=_fmt_pkr(total_spent), unit="zero cross-pool transfers"),
                KeyMetric(label="Unspent Reserves", value=_fmt_pkr(max(0.0, total_budget - total_spent)), unit="locked to pools"),
                KeyMetric(label="Bedding Kits Funded", value=f"{bedding_kits_funded}/{resolved_families}", unit=_fmt_pkr(bedding_spent)),
            ],
            details=budget_details,
            constraints_checked=[
                "Zero cross-pool transfers enforced",
                "Tranche release dates verified against daily spend",
                "Priority allocation applied if Shelter+Transport pool tightens",
            ],
            decisions=[
                DecisionTrace(
                    decision=f"Isolated {len(state.donor_pools)} pools; total planned spend {_fmt_pkr(total_spent)}",
                    source_message=", ".join(dict.fromkeys([p.source_message for p in state.donor_pools if p.source_message] + ([state.no_cross_pool_source_message] if state.no_cross_pool_source_message else []))) or "budget",
                    rule="Money must not move between donor funds",
                )
            ],
        ),
        "shifts": AreaPlan(
            status=shifts_status,
            headline=f"{state.shifts.total_volunteers} volunteers across {num_camps} camps ({num_shifts} x {state.shifts.shift_hours:g}h shifts) + {state.medical.doctor_name} ({doc_window})",
            key_metrics=[
                KeyMetric(label="Volunteers", value=str(state.shifts.total_volunteers), unit=f"max {state.shifts.max_hours_per_day:g}h/day each"),
                KeyMetric(label="Operating Window", value=f"{_fmt_time_12h(open_min)} - {_fmt_time_12h(close_min)}", unit=f"{num_shifts} shifts"),
                KeyMetric(label="Daily Slots", value=f"{min(req_slots_per_day, avail_slots_per_day)}/{req_slots_per_day}", unit="camp-shift slots"),
                KeyMetric(label="Doctor Hours", value=doc_window, unit=state.medical.doctor_name),
            ],
            details=shift_table,
            constraints_checked=[
                f"Max {state.shifts.max_hours_per_day:g} hours/day per volunteer respected",
                f"Minimum {req_per_camp_shift} volunteers per camp per shift checked",
                f"{state.medical.doctor_name} hours ({doc_window}) mapped onto shift schedule",
            ],
            decisions=[
                DecisionTrace(
                    decision=f"Scheduled {min(req_slots_per_day, avail_slots_per_day)} volunteer-shifts/day with {state.shifts.shift_hours:g}h/volunteer and doctor coverage ending {_fmt_time_12h(doc_end_min)}",
                    source_message=", ".join(dict.fromkeys(state.shifts.source_messages + state.medical.source_messages)) or "shifts",
                    rule="Volunteer max daily hours, min camp staffing, and doctor window",
                )
            ],
        ),
    }

    active_count = sum(1 for m in state.messages if m.status == "ACTIVE")
    stale_count = sum(1 for m in state.messages if m.status == "STALE")
    rej_count = sum(1 for m in state.messages if m.status == "REJECTED")
    irr_count = sum(1 for m in state.messages if m.status == "IRRELEVANT")

    now_pkt = datetime.now(timezone(timedelta(hours=5))).isoformat(timespec="seconds")
    return PlanOutput(
        run_id=state.run_id,
        generated_at=now_pkt,
        operation_days=op_days,
        date_range=state.date_range,
        status=overall_status,
        summary=PlanSummary(
            resolved_families=resolved_families,
            estimated_people=estimated_people,
            total_budget_pkr=total_budget,
            total_planned_spend_pkr=total_spent,
            active_messages_count=active_count,
            stale_messages_count=stale_count,
            rejected_messages_count=rej_count,
            irrelevant_messages_count=irr_count,
        ),
        priority_rule=PriorityRuleInfo(
            name=PRIORITY_RULE_NAME,
            explanation=PRIORITY_RULE_EXPLANATION,
            shortfalls_detected=shortfalls,
        ),
        areas=areas,
        flagged_messages=flagged,
    )
