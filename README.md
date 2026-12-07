# Imdaad Engine (`imdaad-engine`)

> **HackShpere 2026 — Flood Relief Camp & Supply Distribution Agent**
> 5-day disaster relief planning system covering **Shelter, Food, Transport, Medical, Budget, and Volunteer Shifts** from messy bilingual (English & Roman Urdu) message packs.

**Live Demo:** https://imdaad-engine.vercel.app

---

## Core Principle: *A model reads. Code plans. Twelve rules check.*

1. **Single Unified CLI (`run.py`)**: Reads raw `.txt` message files with zero hardcoded facts and zero CLI flags (`python run.py <file>`). Automatically builds a fresh 5-day relief plan on a multi-message pack or incrementally updates the existing plan (`outputs/state.json`) when a single live message arrives.
2. **Bilingual LLM Language Reader (`backend/extractor.py` & `backend/llm_client.py`)**:
   - **Token-optimized extraction:** Uses **1 single LLM call** (`area="reading"`) to extract structured facts, dates, sender roles, constraints, stale rates, and irrelevant messages from English + Roman Urdu text.
   - **Targeted incremental updates:** Sends a compact single-line context summary (`_compact_context_summary`) so live updates make **1 call** tagged only with the affected area (`food`, `transport`, `shelter`, `medical`, `budget`, `shifts`, or `reading`).
   - **Multi-provider support:** Official `google-genai` SDK (**Gemini**: `gemini-3.5-flash-lite` default, `gemini-3.1-flash-lite`, `gemini-2.5-flash`) + `openai`-compatible client (**OpenRouter** free models, **OpenAI**, and local **Ollama**), with automatic retry backoff and JSON recovery (`RECOVERED` status).
3. **Deterministic Constraint & Planning Engine (`backend/planner.py`)**:
   - **Zero LLM tokens on arithmetic or validation:** Computes camp allocations, ration quantities, vehicle routing, cold-chain assignments, isolated donor pool cashflows/tranches, volunteer shift schedules, and **Life-Safety & Critical Need Priority** shortfalls in pure Python.
   - **12 Enforced Rules (`R-01` – `R-12`):** Isolated donor pools (`R-01`), camp capacity limits (`R-02`), separate women & children sections (`R-03`), vehicle weight limits (`R-04`), closed-road/bridge restrictions (`R-05`), powered cold-box transport (`R-06`), doctor availability window (`R-07`), volunteer max daily hours (`R-08`), min volunteers per camp/shift (`R-09`), higher-count family resolution (`R-10`), latest supplier price superseding stale rates (`R-11`), and tranche cashflow limits (`R-12`).
4. **Honest Verbatim Token Tracing (`backend/trace_logger.py`)**:
   - Token counts are read strictly from provider API responses (`usage_metadata` / `resp.usage`) — never estimated.
   - Logs every model call numbered with model name, single area tag, input, output, and exact token breakdown, ending with separate subtotals for `Initial Full Run`, each `Update #N`, and `GRAND TOTAL`.
5. **Interactive Web Dashboard (`frontend/` + `backend/server.py`)**:
   - Built with **React 19, Vite, Tailwind CSS v4**, and **FastAPI**.
   - Includes animated Splash screen, Start screen with 4-step interactive tour modal, model selector dropdown (Gemini & OpenRouter), 6-area Plan breakdown, **3D Operations Board** with live/bad-message tester, Messages triage view, Trace & Token ledger, and Light/Dark mode.

---

## Project Structure

```text
imdaad-engine/
├── api/index.py              # Vercel Python Serverless entrypoint (FastAPI app)
├── backend/
│   ├── extractor.py          # Bilingual LLM JSON extraction & compact update summaries
│   ├── llm_client.py         # Unified Gemini + OpenRouter/OpenAI/Ollama client + retry
│   ├── models.py             # Strict Pydantic v2 schemas (PlanOutput, TraceOutput)
│   ├── parser.py             # Multi-format .txt message parser (zero hardcoding)
│   ├── pipeline.py           # Unified initial/incremental execution orchestrator
│   ├── planner.py            # Pure Python deterministic planner & 12-rule validator
│   ├── server.py             # FastAPI REST endpoints & optional static dist serving
│   ├── state_models.py       # WorldState incremental persistence schema
│   └── trace_logger.py       # Rich trace formatter & outputs/ (/tmp/outputs on Vercel)
├── data/
│   ├── sample_pack.txt       # 12 sample messages (English + Roman Urdu)
│   ├── practice_change.txt   # Live ration rate update test message
│   └── practice_wrong.txt    # Live rule-violation test message (R-04 weight limit)
├── frontend/                 # React + Vite + Tailwind web dashboard
├── tests/                    # Automated unit & API smoke tests (pytest)
├── run.py                    # Single unified CLI entrypoint
├── requirements.txt          # Python dependencies
└── vercel.json               # Full-stack Vercel SPA + FastAPI serverless config
```

---

## Local Setup

```powershell
# 1. Configure environment variables
copy .env.example .env
# Add your GEMINI_API_KEY and/or OPENROUTER_API_KEY to .env

# 2. Install Python dependencies
pip install -r requirements.txt

# 3. Install & run Frontend (for UI development)
cd frontend
npm install
npm run dev
```

---

## Usage (One Command Rule)

```powershell
# Run initial 12-message pack
python run.py data/sample_pack.txt

# Apply incremental live updates with the exact same command
python run.py data/practice_change.txt
python run.py data/practice_wrong.txt
```

Launch the FastAPI server locally:

```powershell
python -m uvicorn backend.server:app --reload --port 8000
```

Run automated tests:

```powershell
python -m pytest -v
```

---

## REST API Endpoints

- `GET /api/health` — Backend health & active plan timestamp
- `GET /api/dashboard` — Current `plan` and `trace` payload
- `GET /api/plan` — Latest validated `PlanOutput`
- `GET /api/trace` — Latest `TraceOutput`
- `GET /api/models` — Available configured Gemini & OpenRouter models
- `POST /api/run-file` — Run pipeline on a workspace `.txt` file (`{ "file_path": "...", "provider": "...", "model": "..." }`)
- `POST /api/run-text` — Run live message update directly from pasted text

---

## Deployment (Vercel Full-Stack)

Both the **React/Vite frontend** and **FastAPI Python backend** deploy together on Vercel:
- [vercel.json](vercel.json) builds `frontend/dist` (`cd frontend && npm install && npm run build`) and routes `/api/*` requests to [api/index.py](api/index.py).
- Set `LLM_PROVIDER`, `LLM_MODEL`, `GEMINI_API_KEY`, and `OPENROUTER_API_KEY` as Environment Variables on Vercel (`.env` is gitignored).
- When `VERCEL` is set, runtime artifacts write to `/tmp/outputs` cleanly.

---

## Generated Outputs (Gitignored)

- `outputs/plan.json` — Latest validated 5-day relief plan across all 6 areas
- `outputs/trace.json` — Machine-readable numbered model trace & token totals
- `outputs/trace.txt` — Human-readable trace & final plan ready for submission
- `outputs/state.json` — Active incremental `WorldState`
