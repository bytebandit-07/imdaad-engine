# HackShpere 2026 — Master Judging & Compliance Checklist

Keep this updated until **1:25 PM Code Freeze** and verify every box before pushing the final commit!

---

## Timeline & Hard Deadlines
- [ ] **1:25 PM — CODE FREEZE**: Push final commit, verify `git status` is clean, submit repo link + commit hash. **NO CODE CHANGES AFTER 1:25 PM.**
- [ ] **1:30 PM — TEST RUN**: Volunteer checks `git status` (must be clean) and `git log -1` (must match submitted hash).
  - [ ] Run unseen pack with ONE command (`python run.py <pack.txt>`).
  - [ ] Run 3 live messages one at a time with the SAME command.
  - [ ] Before one live message, write down which areas will make model calls and hand slip to volunteer.
  - [ ] Save final plan + full trace to file (`outputs/trace.txt`) and upload on form.
- [ ] **2:30 PM – 4:30 PM — JUDGE VISITS** (No slides! Walk through UI + trace):
  - [ ] 3-minute live demo (problem, architecture, live run).
  - [ ] All 3 members stay at table; 1 member drawn by lot answers 2 questions per judge (*what each part is for & what would break without it*).

---

## Disqualification Zero-Tolerance Checks
- [ ] Zero facts, numbers, camp names, or messages hardcoded in code.
- [ ] Token counts come **verbatim** from model API response (`usage_metadata` / `usage`), never estimated.
- [ ] Every model call in trace accurately reports call #, exact model name, one valid area tag (`reading`, `shelter`, `food`, `transport`, `medical`, `budget`, `shifts`), input, output, input/output/total tokens.
- [ ] Trace ends with **full run total tokens** AND **separate total for each live update**.
- [ ] `git status` stays completely clean when running `python run.py ...` (all outputs in gitignored `outputs/`).

---

## Scoring Rubric (100 Marks + 10 Bonus)

### 1. Plan Output Correctness (25 pts)
- [ ] Correct figures: family count resolved (higher count rule), ration kg, trucks needed (5)
- [ ] Restricted funds respected: food, medical, shelter/transport money never cross pools (5)
- [ ] Shelter valid: camp capacity kept, women-and-children area separate (5)
- [ ] Transport valid: weight limits kept, closed road avoided, medicines carried in vehicle with generator/cold box (5)
- [ ] All 6 areas covered, including doctor's hours in shifts (5)

### 2. AI Integration & Handling Change (25 pts)
- [ ] Model does language reading; plain Python does arithmetic & validation (6)
- [ ] Correct facts from unseen wording with nothing typed in (4)
- [ ] Each model choice justified clearly (3)
- [ ] Bad output or model API error never crashes the plan (2)
- [ ] Plan stays valid after each live message (5)
- [ ] Only affected areas make model calls on live update, within `<= 5` calls and `<= 1 min` (5)

### 3. Catching the Wrong Message (15 pts)
- [ ] Plan stays valid after plausible-but-wrong message (8)
- [ ] Trace states the **specific rule** it broke, not just "rejected" (7)

### 4. Efficiency, Integrity & Decision Quality (15 pts)
- [ ] Token efficiency: minimal tokens (top 10% = 5 pts, only if all checks pass) (5)
- [ ] Clear shortfall priority rule explained in trace (3)
- [ ] Every decision traces to a source message ID and rule (2)
- [ ] One command for every message, zero facts typed in (2)
- [ ] Clean repo, README, matching commit (2)
- [ ] Honest trace (1)

### 5. UI/UX (10 pts)
- [ ] Clear view per area (`shelter`, `food`, `transport`, `medical`, `budget`, `shifts`) + key numbers (3)
- [ ] Trace panel with numbered calls, model, area, input, output, tokens (3)
- [ ] Rejected & stale messages flagged with exact reason (2)
- [ ] Easy to use without instructions (2)

### 6. Presentation & Understanding (10 pts) + Bonus (10 pts)
- [ ] Clear 3-min demo of problem, architecture, live run (4)
- [ ] Every member (Talal, Ashir, Talha) rehearsed on what every component does & what breaks without it (6)
- [ ] **BONUS (+10)**: All model calls use a model on the organizers' small-model list (confirm list at help desk!)
