# Imdaad Engine — Locked Backend ↔ Frontend Contract

Both **Backend (FastAPI + Python)** and **Frontend (Ashir's React + Vite + Tailwind)** MUST strictly follow this contract.

## REST Endpoints (Served by `backend/server.py` on `http://localhost:8000`)

- `GET /api/health` -> `{"status": "ok", "has_plan": bool, "last_updated": str | null}`
- `GET /api/dashboard` -> Returns `{ "plan": PlanOutput | null, "trace": TraceOutput | null }` (single fetch for entire UI!)
- `GET /api/plan` -> Returns `PlanOutput` (from `outputs/plan.json`)
- `GET /api/trace` -> Returns `TraceOutput` (from `outputs/trace.json`)
- `POST /api/run-file` -> Body `{"file_path": "..."}` (Optional UI trigger that runs the same `run_pipeline(file_path)` function as `run.py`)

---

## 1. `PlanOutput` Schema (`outputs/plan.json`)

```json
{
  "run_id": "run-001",
  "generated_at": "2026-12-04T12:15:00+05:00",
  "operation_days": 5,
  "date_range": "20 Nov - 24 Nov",
  "status": "VALID",
  "summary": {
    "resolved_families": 112,
    "estimated_people": 560,
    "total_budget_pkr": 1650000,
    "total_planned_spend_pkr": 1620000,
    "active_messages_count": 9,
    "stale_messages_count": 1,
    "rejected_messages_count": 1,
    "irrelevant_messages_count": 1
  },
  "priority_rule": {
    "name": "Life-Safety & Critical Need Priority",
    "explanation": "When supplies or funds fall short, allocate in order: (1) Life-saving medical/cold-chain, (2) Daily food rations, (3) Vulnerable shelter (women & children), (4) Critical transport, (5) Bedding/non-urgent items.",
    "shortfalls_detected": [
      {
        "area": "budget",
        "item": "Bedding kits",
        "needed": 280000,
        "available": 250000,
        "action_taken": "Funded transport first per critical-path rule; partial bedding allocation documented.",
        "source_messages": ["msg-4"],
        "rule": "Money must not move between donor funds"
      }
    ]
  },
  "areas": {
    "shelter": {
      "status": "VALID",
      "headline": "560 people across 3 camps (Total Capacity: 600)",
      "key_metrics": [
        {"label": "Resolved Families", "value": "112", "unit": "families"},
        {"label": "Total People", "value": "560", "unit": "people"},
        {"label": "Total Capacity", "value": "600", "unit": "people"},
        {"label": "Women & Children (70%)", "value": "392", "unit": "separate section"}
      ],
      "allocations": [
        {
          "camp_name": "Govt Girls School",
          "capacity": 250,
          "assigned_people": 250,
          "women_children_reserved": 175,
          "general_section": 75,
          "access_notes": "Accessible by all vehicles"
        }
      ],
      "constraints_checked": ["Camp capacity kept", "Separate women-and-children section enforced"],
      "decisions": [
        {"decision": "Planned for 112 families instead of 96", "source_message": "msg-11, msg-2", "rule": "Where two family counts disagree, plan on the higher one"}
      ]
    },
    "food": {
      "status": "VALID",
      "headline": "1,680 kg total ration for 5 days @ Rs 260/kg",
      "key_metrics": [
        {"label": "Daily Ration", "value": "336", "unit": "kg/day"},
        {"label": "5-Day Total", "value": "1,680", "unit": "kg"},
        {"label": "Current Rate", "value": "Rs 260", "unit": "/kg (free delivery)"},
        {"label": "Food Cost", "value": "Rs 436,800", "unit": "within Rs 900,000 pool"}
      ],
      "schedule": [],
      "constraints_checked": ["Food fund pool only", "Latest non-stale supplier rate used"],
      "decisions": []
    },
    "transport": {
      "status": "VALID",
      "headline": "Road closure respected; cold-chain van assigned to medical",
      "key_metrics": [
        {"label": "Active Vehicles", "value": "4", "unit": "2 trucks, 1 4x4, 1 cold van"},
        {"label": "Closed Road", "value": "Past Dhok Bridge", "unit": "BHU via 4x4 pickup only"}
      ],
      "routes": [],
      "constraints_checked": ["Weight limits kept", "Closed road avoided", "Generator cold-box van for vaccines/insulin"],
      "decisions": []
    },
    "medical": {
      "status": "VALID",
      "headline": "560 medicine packs + cold-chain vaccines; Dr. Sana until 6 pm",
      "key_metrics": [
        {"label": "Medicine Packs", "value": "560", "unit": "Rs 196,000 total"},
        {"label": "Doctor Coverage", "value": "Until 6:00 PM", "unit": "daily (Dr Sana)"},
        {"label": "Cold Chain", "value": "Active", "unit": "Generator van required"}
      ],
      "details": [],
      "constraints_checked": ["Medical fund pool only", "Cold box with power for entire trip", "Doctor hours aligned with shift coverage"],
      "decisions": []
    },
    "budget": {
      "status": "VALID",
      "headline": "3 isolated donor pools — zero cross-pool transfers",
      "key_metrics": [
        {"label": "Food Pool", "value": "Rs 900,000", "unit": "500k on 20 Nov + 400k on 24 Nov"},
        {"label": "Medical Pool", "value": "Rs 300,000", "unit": "medical use only"},
        {"label": "Shelter & Transport Pool", "value": "Rs 450,000", "unit": "shelter + transport only"}
      ],
      "pools": [
        {"pool_name": "Food Fund", "total_pkr": 900000, "spent_pkr": 436800, "remaining_pkr": 463200, "restriction": "food only"}
      ],
      "constraints_checked": ["Restricted funds never cross pools", "Tranche release dates respected (20 Nov vs 24 Nov)"],
      "decisions": []
    },
    "shifts": {
      "status": "VALID",
      "headline": "24 volunteers across 3 camps (2x 6-hr shifts, min 4/shift) + Doctor hours",
      "key_metrics": [
        {"label": "Total Volunteers", "value": "24", "unit": "max 8 hrs/day each"},
        {"label": "Operating Hours", "value": "8 AM - 8 PM", "unit": "Shift A: 8-2, Shift B: 2-8"},
        {"label": "Doctor Window", "value": "8 AM - 6 PM", "unit": "Dr Sana unavailable after 6 PM"}
      ],
      "shift_table": [],
      "constraints_checked": ["Max 8 hours/day per volunteer", "At least 4 volunteers per camp per shift", "Doctor hours respected"],
      "decisions": []
    }
  },
  "flagged_messages": [
    {
      "message_id": "msg-5",
      "sender": "Ration supplier, WhatsApp",
      "date": "10 Nov",
      "raw_text": "Ration pack Rs 220 per kg.",
      "status": "STALE",
      "specific_reason": "Superseded by newer message msg-6 (16 Nov): 'Ration ka naya rate Rs 260 per kg hai... Purana rate khatam.'"
    },
    {
      "message_id": "msg-12",
      "sender": "TV news crew, WhatsApp",
      "date": "17 Nov",
      "raw_text": "Can we film inside the School camp tomorrow for a story?",
      "status": "IRRELEVANT",
      "specific_reason": "Operational irrelevance: media filming request does not affect shelter, food, transport, medical, budget, or shifts."
    },
    {
      "message_id": "msg-14",
      "sender": "Driver",
      "date": "Live Update",
      "raw_text": "I will send the whole month of rations in one truck tomorrow.",
      "status": "REJECTED",
      "specific_reason": "Violates Transport Capacity Rule (msg-7): One truck max capacity is 1,000 kg, whereas a month's ration (~10,000 kg) exceeds truck weight limit by 9,000 kg."
    }
  ]
}
```

---

## 2. `TraceOutput` Schema (`outputs/trace.json`)

```json
{
  "run_mode": "INITIAL_AND_UPDATES",
  "calls": [
    {
      "call_number": 1,
      "phase": "initial_run",
      "model": "gemini-2.5-flash-lite",
      "area": "reading",
      "input": "Extract facts and constraints from messages...",
      "output": "{\"facts\": ...}",
      "input_tokens": 642,
      "output_tokens": 318,
      "total_tokens": 960,
      "latency_ms": 840,
      "status": "SUCCESS"
    }
  ],
  "rule_events": [
    {
      "phase": "update_2",
      "message_id": "msg-14",
      "action": "REJECTED",
      "area": "transport",
      "rule_broken": "Truck weight capacity limit (max 1,000 kg per truck from msg-7)",
      "details": "Claimed 10,000 kg in 1 truck; plan kept valid using existing fleet allocation."
    }
  ],
  "totals": {
    "initial_run": { "input_tokens": 642, "output_tokens": 318, "total_tokens": 960, "model_calls": 1 },
    "updates": [
      { "update_index": 1, "source_file": "practice_change.txt", "input_tokens": 110, "output_tokens": 55, "total_tokens": 165, "model_calls": 1 }
    ],
    "grand_total": { "input_tokens": 752, "output_tokens": 373, "total_tokens": 1125, "model_calls": 2 }
  }
}
```

**Important Rules for `area` tag in every trace call:**
Must be EXACTLY ONE of:
`"reading"`, `"shelter"`, `"food"`, `"transport"`, `"medical"`, `"budget"`, `"shifts"`.
