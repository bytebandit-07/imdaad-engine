"""Strict Pydantic schemas matching CONTRACTS.md."""

from __future__ import annotations

from typing import Any, Literal
from pydantic import BaseModel, Field

AreaTag = Literal[
    "reading",
    "shelter",
    "food",
    "transport",
    "medical",
    "budget",
    "shifts",
]

PlanAreaName = Literal["shelter", "food", "transport", "medical", "budget", "shifts"]


class KeyMetric(BaseModel):
    label: str
    value: str
    unit: str = ""


class DecisionTrace(BaseModel):
    decision: str
    source_message: str
    rule: str


class AreaPlan(BaseModel):
    status: Literal["VALID", "SHORTFALL", "WARNING"] = "VALID"
    headline: str
    key_metrics: list[KeyMetric] = Field(default_factory=list)
    details: list[dict[str, Any]] = Field(default_factory=list)
    constraints_checked: list[str] = Field(default_factory=list)
    decisions: list[DecisionTrace] = Field(default_factory=list)


class ShortfallEvent(BaseModel):
    area: str
    item: str
    needed: float
    available: float
    action_taken: str
    source_messages: list[str] = Field(default_factory=list)
    rule: str


class PriorityRuleInfo(BaseModel):
    name: str
    explanation: str
    shortfalls_detected: list[ShortfallEvent] = Field(default_factory=list)


class PlanSummary(BaseModel):
    resolved_families: int = 0
    estimated_people: int = 0
    total_budget_pkr: float = 0
    total_planned_spend_pkr: float = 0
    active_messages_count: int = 0
    stale_messages_count: int = 0
    rejected_messages_count: int = 0
    irrelevant_messages_count: int = 0


class FlaggedMessage(BaseModel):
    message_id: str
    sender: str
    date: str
    raw_text: str
    status: Literal["STALE", "REJECTED", "IRRELEVANT"]
    specific_reason: str


class PlanOutput(BaseModel):
    run_id: str
    generated_at: str
    operation_days: int = 5
    date_range: str = ""
    status: Literal["VALID", "PARTIAL", "INVALID"] = "VALID"
    summary: PlanSummary = Field(default_factory=PlanSummary)
    priority_rule: PriorityRuleInfo
    areas: dict[PlanAreaName, AreaPlan]
    flagged_messages: list[FlaggedMessage] = Field(default_factory=list)


class ModelCallTrace(BaseModel):
    call_number: int
    phase: str
    model: str
    area: AreaTag
    input: str
    output: str
    input_tokens: int
    output_tokens: int
    total_tokens: int
    latency_ms: int
    status: Literal["SUCCESS", "ERROR", "RECOVERED"] = "SUCCESS"


class RuleEvent(BaseModel):
    phase: str
    message_id: str
    action: Literal["REJECTED", "STALE", "IRRELEVANT", "APPLIED"]
    area: str
    rule_broken: str
    details: str


class TokenSubtotal(BaseModel):
    input_tokens: int = 0
    output_tokens: int = 0
    total_tokens: int = 0
    model_calls: int = 0


class UpdateTokenSubtotal(TokenSubtotal):
    update_index: int
    source_file: str


class TraceTotals(BaseModel):
    initial_run: TokenSubtotal = Field(default_factory=TokenSubtotal)
    updates: list[UpdateTokenSubtotal] = Field(default_factory=list)
    grand_total: TokenSubtotal = Field(default_factory=TokenSubtotal)


class TraceOutput(BaseModel):
    run_mode: str = "INITIAL_RUN"
    calls: list[ModelCallTrace] = Field(default_factory=list)
    rule_events: list[RuleEvent] = Field(default_factory=list)
    totals: TraceTotals = Field(default_factory=TraceTotals)
