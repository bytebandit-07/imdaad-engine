"""FastAPI server serving the dashboard data and optional run trigger."""

from __future__ import annotations

import json
from pathlib import Path
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from pydantic import BaseModel

from backend.trace_logger import PLAN_PATH, TRACE_JSON_PATH

app = FastAPI(title="Imdaad Engine API", version="0.1.0")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class RunFileRequest(BaseModel):
    file_path: str


def _read_json_if_exists(path: Path) -> dict | None:
    if not path.exists():
        return None
    return json.loads(path.read_text(encoding="utf-8"))


@app.get("/api/health")
def health() -> dict:
    plan = _read_json_if_exists(PLAN_PATH)
    return {
        "status": "ok",
        "has_plan": plan is not None,
        "last_updated": plan.get("generated_at") if plan else None,
    }


@app.get("/api/plan")
def get_plan() -> dict:
    plan = _read_json_if_exists(PLAN_PATH)
    if plan is None:
        raise HTTPException(status_code=404, detail="No plan generated yet")
    return plan


@app.get("/api/trace")
def get_trace() -> dict:
    trace = _read_json_if_exists(TRACE_JSON_PATH)
    if trace is None:
        raise HTTPException(status_code=404, detail="No trace generated yet")
    return trace


@app.get("/api/dashboard")
def get_dashboard() -> dict:
    return {
        "plan": _read_json_if_exists(PLAN_PATH),
        "trace": _read_json_if_exists(TRACE_JSON_PATH),
    }
