# Imdaad Engine (`imdaad-engine`)

> **HackShpere 2026 — Flood Relief Camp & Supply Distribution Agent**
> 5-day disaster relief planning system covering **Shelter, Food, Transport, Medical, Budget, and Volunteer Shifts** from messy bilingual (English & Roman Urdu) message packs.

## Architecture Overview

1. **Single Unified CLI (`run.py`)**: Reads raw `.txt` message files with zero hardcoded facts and zero mode flags. Automatically starts a fresh plan on a message pack or incrementally updates the existing plan when a single new message arrives.
2. **LLM Language Reader (`reading` + targeted area interpretation)**: Uses a compact small-model call to extract structured facts, dates, sender roles, constraints, and unseen rules from messy English/Roman Urdu text. Token counts are recorded verbatim from the model API response.
3. **Deterministic Constraint & Planning Engine (Pure Python)**: Zero-token arithmetic, stale-message resolution, conflict detection (with exact rule citations), shortfall priority allocation, and full 6-area plan generation.
4. **Live Web Dashboard (`React + Vite + Tailwind` + `FastAPI`)**: Visualizes all 6 areas, key numbers, full numbered AI trace with token totals, and rejected/stale messages with explicit reasons.

## Setup

```powershell
# 1. Configure environment
copy .env.example .env
# Add your GEMINI_API_KEY (or OPENROUTER_API_KEY) to .env

# 2. Install Python dependencies (if not already installed globally)
pip install -r requirements.txt

# 3. Install & run Frontend (Ashir's UI)
cd frontend
npm install
npm run dev
```

## Usage (One Command Rule)

```powershell
# Run on a message pack (or an incremental live message)
python run.py data/sample_pack.txt

# Apply live updates one at a time using the exact same command
python run.py data/practice_change.txt
python run.py data/practice_wrong.txt
```

To launch the web dashboard API:
```powershell
uvicorn backend.server:app --reload --port 8000
```

## Generated Outputs (Gitignored)
- `outputs/plan.json` — Latest validated 5-day relief plan across all 6 areas
- `outputs/trace.json` — Machine-readable numbered model trace & token totals
- `outputs/trace.txt` — Human-readable trace & final plan ready for judging upload
- `outputs/state.json` — Active incremental plan state
