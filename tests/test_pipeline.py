"""Comprehensive tests for parser, deterministic planner, rule rejections, shortfalls, and pipeline."""

from __future__ import annotations

import json
from pathlib import Path
from unittest.mock import patch

import pytest

from backend.llm_client import LLMResponse
from backend.models import PlanOutput, TraceOutput
from backend.parser import parse_messages_file
from backend.pipeline import run_pipeline


SAMPLE_PACK_EXTRACTED = {
    "operation": {"days": 5, "start_date": "20 Nov", "end_date": "24 Nov", "date_range": "20 Nov - 24 Nov"},
    "camps": [
        {"name": "Govt Girls School", "capacity_people": 250, "women_children_separate_required": True, "access_notes": "All vehicles", "source_message": "msg-1"},
        {"name": "Community Hall", "capacity_people": 200, "women_children_separate_required": True, "access_notes": "All vehicles", "source_message": "msg-1"},
        {"name": "BHU grounds", "capacity_people": 150, "women_children_separate_required": True, "access_notes": "Pickup only", "source_message": "msg-1"},
    ],
    "demographics": {
        "women_children_pct": 0.70,
        "people_per_family": 5,
        "family_counts": [
            {"count": 96, "source_message": "msg-1", "date": "14 Nov", "is_official": True, "note": "Official"},
            {"count": 112, "source_message": "msg-11", "date": "17 Nov", "is_official": False, "note": "Self count"},
        ],
        "family_resolution_rule": "higher",
        "family_rule_source_message": "msg-2",
    },
    "food": {
        "ration_kg_per_family_per_day": 3,
        "ration_kg_per_person_per_day": None,
        "ration_rule_source_message": "msg-2",
        "rates": [
            {"rate_pkr_per_kg": 220, "delivery_free": False, "delivery_cost_pkr": 0, "is_active": False, "supersedes_msg": None, "source_message": "msg-5", "date": "10 Nov"},
            {"rate_pkr_per_kg": 260, "delivery_free": True, "delivery_cost_pkr": 0, "is_active": True, "supersedes_msg": "msg-5", "source_message": "msg-6", "date": "16 Nov"},
        ],
    },
    "fleet": [
        {"label": "Truck", "vehicle_type": "truck", "count": 2, "max_kg": 1000, "cost_per_trip_pkr": 18000, "has_cold_box_power": False, "source_message": "msg-7"},
        {"label": "4x4 Pickup", "vehicle_type": "pickup_4x4", "count": 1, "max_kg": 600, "cost_per_trip_pkr": 8000, "has_cold_box_power": False, "source_message": "msg-7"},
        {"label": "Cold Box Van", "vehicle_type": "cold_van", "count": 1, "max_kg": 300, "cost_per_trip_pkr": 10000, "has_cold_box_power": True, "source_message": "msg-7"},
    ],
    "road_closures": [
        {
            "location": "Past Dhok Bridge",
            "affected_camps": ["BHU grounds"],
            "allowed_vehicle_types": ["pickup_4x4"],
            "blocked_vehicle_types": ["truck"],
            "description": "Road past Dhok Bridge flooded; BHU grounds reachable by 4x4 pickup only",
            "source_message": "msg-8",
        }
    ],
    "donor_pools": [
        {
            "name": "Food Fund",
            "donor": "Noor Welfare Trust",
            "total_pkr": 900000,
            "allowed_categories": ["food"],
            "tranches": [
                {"amount_pkr": 500000, "release_date": "20 Nov"},
                {"amount_pkr": 400000, "release_date": "24 Nov"},
            ],
            "source_message": "msg-3",
        },
        {
            "name": "Medical Fund",
            "donor": "Finance",
            "total_pkr": 300000,
            "allowed_categories": ["medical"],
            "tranches": [{"amount_pkr": 300000, "release_date": "20 Nov"}],
            "source_message": "msg-4",
        },
        {
            "name": "Shelter & Transport Fund",
            "donor": "Finance",
            "total_pkr": 450000,
            "allowed_categories": ["shelter", "transport"],
            "tranches": [{"amount_pkr": 450000, "release_date": "20 Nov"}],
            "source_message": "msg-4",
        },
    ],
    "no_cross_pool_transfer": {"enabled": True, "source_message": "msg-2"},
    "unit_costs": {
        "bedding_kit_pkr_per_family": 2500,
        "bedding_source_message": "msg-4",
        "medicine_pack_pkr_per_person": 350,
        "medicine_source_message": "msg-4",
    },
    "medical": {
        "cold_chain_items": ["vaccines", "insulin"],
        "cold_chain_power_required": True,
        "doctor_name": "Dr Sana",
        "doctor_start_24h": "08:00",
        "doctor_end_24h": "18:00",
        "source_messages": ["msg-9"],
    },
    "shifts": {
        "total_volunteers": 24,
        "max_hours_per_day": 8,
        "open_time_24h": "08:00",
        "close_time_24h": "20:00",
        "num_shifts": 2,
        "shift_hours": 6,
        "min_volunteers_per_camp_per_shift": 4,
        "source_messages": ["msg-10"],
    },
    "irrelevant_messages": [
        {"message_id": "msg-12", "reason": "Media filming request has no operational impact."}
    ],
    "stale_messages": [
        {"message_id": "msg-5", "superseded_by": "msg-6", "reason": "Old Rs 220/kg rate superseded by Rs 260/kg in msg-6."}
    ],
    "rules": [],
}

UPDATE_CHANGE_EXTRACTED = {
    "primary_area": "food",
    "affected_areas": ["food", "budget"],
    "classification": "UPDATE",
    "irrelevant_reason": "",
    "actions": [
        {
            "action_type": "update_ration_rate",
            "rate_pkr_per_kg": 280,
            "delivery_free": None,
            "effective_from_tomorrow": True,
            "note": "New rate Rs 280/kg from tomorrow",
        }
    ],
}

UPDATE_WRONG_EXTRACTED = {
    "primary_area": "transport",
    "affected_areas": ["transport"],
    "classification": "PROPOSAL",
    "irrelevant_reason": "",
    "actions": [
        {
            "action_type": "transport_proposal",
            "vehicle_type": "truck",
            "vehicle_count": 1,
            "cargo_description": "whole month of rations",
            "claimed_kg": None,
            "period_days": 30,
            "includes_cold_chain": False,
        }
    ],
}

UPDATE_POOL_TRANSFER_EXTRACTED = {
    "primary_area": "budget",
    "affected_areas": ["budget"],
    "classification": "PROPOSAL",
    "irrelevant_reason": "",
    "actions": [
        {
            "action_type": "budget_transfer_proposal",
            "from_pool": "Food Fund",
            "to_pool": "Shelter & Transport Fund",
            "amount_pkr": 50000,
            "purpose": "Extra tents",
        }
    ],
}


def test_parse_sample_pack():
    msgs = parse_messages_file(Path("data/sample_pack.txt"))
    assert len(msgs) == 12
    assert msgs[0].message_id == "msg-1"
    assert msgs[11].message_id == "msg-12"


def test_full_pipeline_and_live_updates(tmp_path, monkeypatch):
    # Redirect outputs to tmp_path so workspace outputs/ stays clean during unit test
    out_dir = tmp_path / "outputs"
    monkeypatch.setattr("backend.trace_logger.OUTPUT_DIR", out_dir)
    monkeypatch.setattr("backend.trace_logger.PLAN_PATH", out_dir / "plan.json")
    monkeypatch.setattr("backend.trace_logger.TRACE_JSON_PATH", out_dir / "trace.json")
    monkeypatch.setattr("backend.trace_logger.TRACE_TXT_PATH", out_dir / "trace.txt")
    monkeypatch.setattr("backend.trace_logger.STATE_PATH", out_dir / "state.json")
    monkeypatch.setattr("backend.pipeline.OUTPUT_DIR", out_dir)
    monkeypatch.setattr("backend.pipeline.STATE_PATH", out_dir / "state.json")

    responses = iter([
        LLMResponse(model="gemini-2.5-flash-lite", text=json.dumps(SAMPLE_PACK_EXTRACTED), input_tokens=500, output_tokens=400, total_tokens=900, latency_ms=250),
        LLMResponse(model="gemini-2.5-flash-lite", text=json.dumps(UPDATE_CHANGE_EXTRACTED), input_tokens=200, output_tokens=60, total_tokens=260, latency_ms=120),
        LLMResponse(model="gemini-2.5-flash-lite", text=json.dumps(UPDATE_WRONG_EXTRACTED), input_tokens=210, output_tokens=70, total_tokens=280, latency_ms=130),
        LLMResponse(model="gemini-2.5-flash-lite", text=json.dumps(UPDATE_POOL_TRANSFER_EXTRACTED), input_tokens=205, output_tokens=65, total_tokens=270, latency_ms=110),
    ])

    with patch("backend.extractor.call_model", side_effect=lambda **kwargs: next(responses)):
        # 1. Initial pack
        plan1, trace1 = run_pipeline("data/sample_pack.txt", print_console=False)
        assert isinstance(plan1, PlanOutput)
        assert isinstance(trace1, TraceOutput)
        assert plan1.summary.resolved_families == 112
        assert plan1.summary.estimated_people == 560
        assert "1,680 kg" in plan1.areas["food"].headline
        assert "Rs 260" in plan1.areas["food"].headline
        assert trace1.totals.initial_run.total_tokens == 900
        assert trace1.calls[0].area == "reading"
        assert {m.message_id: m.status for m in plan1.flagged_messages} == {
            "msg-5": "STALE",
            "msg-12": "IRRELEVANT",
        }

        # 2. Live valid update: ration rate -> Rs 280/kg
        plan2, trace2 = run_pipeline("data/practice_change.txt", print_console=False)
        assert "Rs 280" in plan2.areas["food"].headline
        assert trace2.calls[-1].area == "food"
        assert len(trace2.totals.updates) == 1
        assert trace2.totals.updates[0].total_tokens == 260
        assert trace2.totals.grand_total.total_tokens == 1160
        # Old rate msg-6 now marked STALE!
        flagged_map2 = {m.message_id: m.status for m in plan2.flagged_messages}
        assert flagged_map2["msg-6"] == "STALE"

        # 3. Live wrong update: 1 month rations in 1 truck
        plan3, trace3 = run_pipeline("data/practice_wrong.txt", print_console=False)
        assert plan3.status == "VALID"
        assert trace3.calls[-1].area == "transport"
        assert trace3.totals.grand_total.total_tokens == 1440
        rejected = [m for m in plan3.flagged_messages if m.status == "REJECTED"]
        assert len(rejected) == 1
        assert "1,000 kg" in rejected[0].specific_reason
        assert "msg-7" in rejected[0].specific_reason

        # 4. Cross-pool transfer attempt -> REJECTED
        xfer_file = tmp_path / "xfer.txt"
        xfer_file.write_text("Finance: Move Rs 50,000 from Food Fund to Shelter Fund.", encoding="utf-8")
        plan4, trace4 = run_pipeline(xfer_file, print_console=False)
        assert trace4.calls[-1].area == "budget"
        assert any("money must not move between donor funds" in m.specific_reason.lower() for m in plan4.flagged_messages if m.status == "REJECTED")
        assert trace4.totals.grand_total.total_tokens == 1710


def test_resilience_on_bad_json_and_api_error(tmp_path, monkeypatch):
    out_dir = tmp_path / "outputs"
    monkeypatch.setattr("backend.trace_logger.OUTPUT_DIR", out_dir)
    monkeypatch.setattr("backend.trace_logger.PLAN_PATH", out_dir / "plan.json")
    monkeypatch.setattr("backend.trace_logger.TRACE_JSON_PATH", out_dir / "trace.json")
    monkeypatch.setattr("backend.trace_logger.TRACE_TXT_PATH", out_dir / "trace.txt")
    monkeypatch.setattr("backend.trace_logger.STATE_PATH", out_dir / "state.json")
    monkeypatch.setattr("backend.pipeline.OUTPUT_DIR", out_dir)
    monkeypatch.setattr("backend.pipeline.STATE_PATH", out_dir / "state.json")

    def fake_call(**kwargs):
        if "Fix into valid JSON" in kwargs["prompt"]:
            raise RuntimeError("Repair failed")
        if "context:" in kwargs["prompt"].lower():
            raise RuntimeError("Simulated API outage")
        return LLMResponse(model="gemini-2.5-flash-lite", text=json.dumps(SAMPLE_PACK_EXTRACTED), input_tokens=500, output_tokens=400, total_tokens=900, latency_ms=100)

    with patch("backend.extractor.call_model", side_effect=fake_call):
        plan1, _ = run_pipeline("data/sample_pack.txt", print_console=False)
        assert plan1.summary.resolved_families == 112

        # Bad update API error must not crash the plan!
        plan2, trace2 = run_pipeline("data/practice_wrong.txt", print_console=False)
        assert plan2.summary.resolved_families == 112
        assert trace2.calls[-1].status == "ERROR"


def test_shortfall_priority_and_run_file_endpoint(tmp_path, monkeypatch):
    from fastapi.testclient import TestClient
    from backend.server import app

    out_dir = tmp_path / "outputs"
    monkeypatch.setattr("backend.trace_logger.OUTPUT_DIR", out_dir)
    monkeypatch.setattr("backend.trace_logger.PLAN_PATH", out_dir / "plan.json")
    monkeypatch.setattr("backend.trace_logger.TRACE_JSON_PATH", out_dir / "trace.json")
    monkeypatch.setattr("backend.trace_logger.TRACE_TXT_PATH", out_dir / "trace.txt")
    monkeypatch.setattr("backend.trace_logger.STATE_PATH", out_dir / "state.json")
    monkeypatch.setattr("backend.pipeline.OUTPUT_DIR", out_dir)
    monkeypatch.setattr("backend.pipeline.STATE_PATH", out_dir / "state.json")
    monkeypatch.setattr("backend.server.PLAN_PATH", out_dir / "plan.json")
    monkeypatch.setattr("backend.server.TRACE_JSON_PATH", out_dir / "trace.json")

    spike_update = {
        "primary_area": "shelter",
        "affected_areas": ["shelter", "food", "medical", "budget"],
        "classification": "UPDATE",
        "irrelevant_reason": "",
        "actions": [
            {
                "action_type": "update_family_count",
                "count": 150,
                "mode": "set",
                "is_retraction": False,
                "note": "New displaced wave: 150 families total",
            }
        ],
    }

    responses = iter([
        LLMResponse(model="gemini-2.5-flash-lite", text=json.dumps(SAMPLE_PACK_EXTRACTED), input_tokens=500, output_tokens=400, total_tokens=900, latency_ms=100),
        LLMResponse(model="gemini-2.5-flash-lite", text=json.dumps(spike_update), input_tokens=200, output_tokens=60, total_tokens=260, latency_ms=100),
    ])

    with patch("backend.extractor.call_model", side_effect=lambda **kwargs: next(responses)):
        client = TestClient(app)
        res1 = client.post("/api/run-file", json={"file_path": "data/sample_pack.txt"})
        assert res1.status_code == 200
        assert res1.json()["plan"]["summary"]["resolved_families"] == 112

        spike_file = tmp_path / "spike.txt"
        spike_file.write_text("Village contact: Total 150 families have arrived now.", encoding="utf-8")
        res2 = client.post("/api/run-file", json={"file_path": str(spike_file)})
        assert res2.status_code == 200
        body = res2.json()
        assert body["plan"]["status"] == "PARTIAL"
        areas_with_shortfalls = {s["area"] for s in body["plan"]["priority_rule"]["shortfalls_detected"]}
        assert "shelter" in areas_with_shortfalls
        assert "budget" in areas_with_shortfalls
        # Pool budgets never exceeded
        for pool in body["plan"]["areas"]["budget"]["details"]:
            assert pool["spent_pkr"] <= pool["total_pkr"] + 1e-6


def test_unseen_synthetic_pack_zero_hardcoding(tmp_path, monkeypatch):
    """Prove zero hardcoding by running a completely different synthetic disaster pack."""
    out_dir = tmp_path / "outputs"
    monkeypatch.setattr("backend.trace_logger.OUTPUT_DIR", out_dir)
    monkeypatch.setattr("backend.trace_logger.PLAN_PATH", out_dir / "plan.json")
    monkeypatch.setattr("backend.trace_logger.TRACE_JSON_PATH", out_dir / "trace.json")
    monkeypatch.setattr("backend.trace_logger.TRACE_TXT_PATH", out_dir / "trace.txt")
    monkeypatch.setattr("backend.trace_logger.STATE_PATH", out_dir / "state.json")
    monkeypatch.setattr("backend.pipeline.OUTPUT_DIR", out_dir)
    monkeypatch.setattr("backend.pipeline.STATE_PATH", out_dir / "state.json")

    unseen_pack_file = tmp_path / "unseen_pack.txt"
    unseen_pack_file.write_text(
        "1 | Admin | 1 Dec | Two camps: Al-Falah Tent City (180) and Riverbank Hall (120). Women/children 60%, separate section required.\n"
        "2 | Ops | 1 Dec | 4 days operation (5 to 8 Dec). 40 families, 6 people per family. Ration 1.5 kg per person per day.\n"
        "3 | Donors | 2 Dec | Food fund Rs 500,000 (food only). Medical fund Rs 100,000 (medical only). Transport fund Rs 40,000 (transport only). Shelter fund Rs 80,000 (shelter only).\n"
        "4 | Logistics | 2 Dec | One cargo van (800 kg, Rs 5,000/trip). One rescue boat (400 kg, Rs 4,000/trip). Riverbank Hall reachable by boat only. Dr Tariq 9 am to 5 pm. 18 volunteers, 3 x 4h shifts, min 3/camp/shift, max 8h/day.",
        encoding="utf-8",
    )

    unseen_extracted = {
        "operation": {"days": 4, "start_date": "5 Dec", "end_date": "8 Dec", "date_range": "5 to 8 Dec"},
        "camps": [
            {"name": "Al-Falah Tent City", "capacity_people": 180, "women_children_separate_required": True, "access_notes": "All vehicles", "source_message": "msg-1"},
            {"name": "Riverbank Hall", "capacity_people": 120, "women_children_separate_required": True, "access_notes": "Boat only", "source_message": "msg-1"},
        ],
        "demographics": {
            "women_children_pct": 0.60,
            "people_per_family": 6,
            "family_counts": [{"count": 40, "source_message": "msg-2", "date": "1 Dec", "is_official": True, "note": ""}],
            "family_resolution_rule": "higher",
            "family_rule_source_message": "msg-2",
        },
        "food": {
            "ration_kg_per_family_per_day": None,
            "ration_kg_per_person_per_day": 1.5,
            "ration_rule_source_message": "msg-2",
            "rates": [{"rate_pkr_per_kg": 200, "delivery_free": True, "delivery_cost_pkr": 0, "is_active": True, "supersedes_msg": None, "source_message": "msg-2", "date": "1 Dec"}],
        },
        "fleet": [
            {"label": "Cargo Van", "vehicle_type": "cargo_van", "count": 1, "max_kg": 800, "cost_per_trip_pkr": 5000, "has_cold_box_power": False, "source_message": "msg-4"},
            {"label": "Rescue Boat", "vehicle_type": "boat", "count": 1, "max_kg": 400, "cost_per_trip_pkr": 4000, "has_cold_box_power": False, "source_message": "msg-4"},
        ],
        "road_closures": [
            {"location": "Flooded bank", "affected_camps": ["Riverbank Hall"], "allowed_vehicle_types": ["boat"], "blocked_vehicle_types": ["cargo_van"], "description": "Boat only", "source_message": "msg-4"}
        ],
        "donor_pools": [
            {"name": "Food Fund", "donor": "Donors", "total_pkr": 500000, "allowed_categories": ["food"], "tranches": [], "source_message": "msg-3"},
            {"name": "Medical Fund", "donor": "Donors", "total_pkr": 100000, "allowed_categories": ["medical"], "tranches": [], "source_message": "msg-3"},
            {"name": "Transport Fund", "donor": "Donors", "total_pkr": 40000, "allowed_categories": ["transport"], "tranches": [], "source_message": "msg-3"},
            {"name": "Shelter Fund", "donor": "Donors", "total_pkr": 80000, "allowed_categories": ["shelter"], "tranches": [], "source_message": "msg-3"},
        ],
        "no_cross_pool_transfer": {"enabled": True, "source_message": "msg-3"},
        "unit_costs": {"bedding_kit_pkr_per_family": 2000, "bedding_source_message": "msg-3", "medicine_pack_pkr_per_person": 250, "medicine_source_message": "msg-3"},
        "medical": {"cold_chain_items": [], "cold_chain_power_required": False, "doctor_name": "Dr Tariq", "doctor_start_24h": "09:00", "doctor_end_24h": "17:00", "source_messages": ["msg-4"]},
        "shifts": {"total_volunteers": 18, "max_hours_per_day": 8, "open_time_24h": "08:00", "close_time_24h": "20:00", "num_shifts": 3, "shift_hours": 4, "min_volunteers_per_camp_per_shift": 3, "source_messages": ["msg-4"]},
        "irrelevant_messages": [],
        "stale_messages": [],
        "rules": [],
    }

    with patch(
        "backend.extractor.call_model",
        return_value=LLMResponse(model="gemini-3.5-flash-lite", text=json.dumps(unseen_extracted), input_tokens=300, output_tokens=300, total_tokens=600, latency_ms=90),
    ):
        plan, _ = run_pipeline(unseen_pack_file, print_console=False)
        assert plan.operation_days == 4
        assert plan.summary.resolved_families == 40
        assert plan.summary.estimated_people == 240  # 40 * 6
        assert "1,440 kg" in plan.areas["food"].headline  # 240 * 1.5 * 4
        assert "Dr Tariq" in plan.areas["shifts"].headline
        assert "9:00 AM - 5:00 PM" in plan.areas["medical"].headline
        assert plan.areas["transport"].status == "VALID"
