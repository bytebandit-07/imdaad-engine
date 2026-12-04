"""FastAPI server serving the dashboard data and optional run trigger."""

from __future__ import annotations

import json
from pathlib import Path
from fastapi import FastAPI, HTTPException
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel

from backend.trace_logger import OUTPUT_DIR, PLAN_PATH, TRACE_JSON_PATH

app = FastAPI(title="Imdaad Engine API", version="0.1.0")
FRONTEND_DIST = Path("frontend/dist")

app.add_middleware(
    CORSMiddleware,
    allow_origins=["*"],
    allow_methods=["*"],
    allow_headers=["*"],
)


class RunFileRequest(BaseModel):
    file_path: str


class RunTextRequest(BaseModel):
    text: str
    label: str = "live_ui_message.txt"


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


@app.post("/api/run-file")
def run_file(req: RunFileRequest) -> dict:
    target = Path(req.file_path)
    if not target.exists():
        raise HTTPException(status_code=404, detail=f"File not found: {req.file_path}")
    from backend.pipeline import run_pipeline

    try:
        plan, trace = run_pipeline(target, print_console=False)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Pipeline error: {exc}") from exc
    return {
        "status": "ok",
        "plan": plan.model_dump(),
        "trace": trace.model_dump(),
    }


@app.post("/api/run-text")
def run_text(req: RunTextRequest) -> dict:
    content = (req.text or "").strip()
    if not content:
        raise HTTPException(status_code=400, detail="Message text cannot be empty")
    from backend.pipeline import run_pipeline

    OUTPUT_DIR.mkdir(parents=True, exist_ok=True)
    safe_name = Path(req.label or "live_ui_message.txt").name
    tmp_file = OUTPUT_DIR / safe_name
    tmp_file.write_text(content, encoding="utf-8")
    try:
        plan, trace = run_pipeline(tmp_file, print_console=False)
    except Exception as exc:
        raise HTTPException(status_code=500, detail=f"Pipeline error: {exc}") from exc
    return {
        "status": "ok",
        "plan": plan.model_dump(),
        "trace": trace.model_dump(),
    }


if FRONTEND_DIST.exists():
    assets_dir = FRONTEND_DIST / "assets"
    if assets_dir.exists():
        app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

    @app.get("/")
    def serve_frontend() -> FileResponse:
        return FileResponse(FRONTEND_DIST / "index.html")
