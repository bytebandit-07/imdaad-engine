"""Internal normalized world-state models for Imdaad Engine.

All domain facts are extracted dynamically from input message packs with zero
hardcoded numbers, camp names, or constraints.
"""

from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field

from backend.models import TraceOutput


class ParsedMessage(BaseModel):
    message_id: str
    sender: str = "Unknown"
    date: str = ""
    raw_text: str
    status: Literal["ACTIVE", "STALE", "REJECTED", "IRRELEVANT"] = "ACTIVE"
    specific_reason: str = ""


class CampSpec(BaseModel):
    name: str
    capacity_people: int
    women_children_separate_required: bool = True
    allowed_vehicle_types: list[str] = Field(default_factory=list)
    blocked_vehicle_types: list[str] = Field(default_factory=list)
    access_notes: str = "Accessible by all vehicles"
    is_open: bool = True
    source_message: str = ""


class FamilyCountClaim(BaseModel):
    count: int
    source_message: str
    date: str = ""
    is_official: bool = False
    is_retracted: bool = False
    note: str = ""


class RateClaim(BaseModel):
    rate_pkr_per_kg: float
    delivery_free: bool = True
    delivery_cost_pkr: float = 0.0
    effective_day: int = 1
    effective_note: str = ""
    is_active: bool = True
    source_message: str = ""
    date: str = ""


class VehicleSpec(BaseModel):
    label: str
    vehicle_type: str  # normalized category e.g. "truck", "pickup_4x4", "cold_van"
    count: int = 1
    available_count: int = 1
    max_kg: float
    cost_per_trip_pkr: float = 0.0
    has_cold_box_power: bool = False
    source_message: str = ""


class RoadClosure(BaseModel):
    location: str
    affected_camps: list[str] = Field(default_factory=list)
    allowed_vehicle_types: list[str] = Field(default_factory=list)
    blocked_vehicle_types: list[str] = Field(default_factory=list)
    description: str = ""
    is_closed: bool = True
    source_message: str = ""


class Tranche(BaseModel):
    amount_pkr: float
    release_date: str = ""
    release_day: int = 1


class DonorPool(BaseModel):
    name: str
    donor: str = ""
    total_pkr: float
    allowed_categories: list[str] = Field(default_factory=list)
    tranches: list[Tranche] = Field(default_factory=list)
    source_message: str = ""


class MedicalSpec(BaseModel):
    cold_chain_items: list[str] = Field(default_factory=list)
    cold_chain_power_required: bool = False
    medicine_pack_pkr_per_person: float = 0.0
    doctor_name: str = "On-duty Doctor"
    doctor_start_24h: str = "08:00"
    doctor_end_24h: str = "18:00"
    source_messages: list[str] = Field(default_factory=list)


class ShiftsSpec(BaseModel):
    total_volunteers: int = 0
    max_hours_per_day: float = 8.0
    open_time_24h: str = "08:00"
    close_time_24h: str = "20:00"
    num_shifts: int = 2
    shift_hours: float = 6.0
    min_volunteers_per_camp_per_shift: int = 0
    source_messages: list[str] = Field(default_factory=list)


class RuleRecord(BaseModel):
    rule_id: str
    area: str
    description: str
    source_message: str


class WorldState(BaseModel):
    run_id: str = "run-001"
    operation_days: int = 5
    start_date: str = ""
    end_date: str = ""
    date_range: str = ""
    messages: list[ParsedMessage] = Field(default_factory=list)

    # Shelter & demographics
    camps: list[CampSpec] = Field(default_factory=list)
    women_children_pct: float = 0.70
    people_per_family: int = 5
    family_counts: list[FamilyCountClaim] = Field(default_factory=list)
    family_resolution_rule: Literal["higher", "latest", "official"] = "higher"
    family_rule_source_message: str = ""

    # Food
    ration_kg_per_family_per_day: float | None = None
    ration_kg_per_person_per_day: float | None = None
    ration_rates: list[RateClaim] = Field(default_factory=list)
    ration_rule_source_message: str = ""

    # Transport
    fleet: list[VehicleSpec] = Field(default_factory=list)
    road_closures: list[RoadClosure] = Field(default_factory=list)

    # Budget
    donor_pools: list[DonorPool] = Field(default_factory=list)
    no_cross_pool_transfer: bool = True
    no_cross_pool_source_message: str = ""
    bedding_kit_pkr_per_family: float = 0.0
    bedding_source_message: str = ""

    # Medical & Shifts
    medical: MedicalSpec = Field(default_factory=MedicalSpec)
    shifts: ShiftsSpec = Field(default_factory=ShiftsSpec)

    # Rules & Trace
    rules: list[RuleRecord] = Field(default_factory=list)
    trace: TraceOutput = Field(default_factory=TraceOutput)
    update_counter: int = 0
    extra_notes: dict[str, Any] = Field(default_factory=dict)
