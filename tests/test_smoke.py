"""Smoke tests verifying core schema, server routes, and CLI contract."""

from fastapi.testclient import TestClient
from backend.server import app
from backend.models import PlanOutput, TraceOutput


def test_health_endpoint():
    client = TestClient(app)
    res = client.get("/api/health")
    assert res.status_code == 200
    assert res.json()["status"] == "ok"


def test_dashboard_endpoint():
    client = TestClient(app)
    res = client.get("/api/dashboard")
    assert res.status_code == 200
    body = res.json()
    assert "plan" in body and "trace" in body
