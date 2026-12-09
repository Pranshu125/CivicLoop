# CivicLoop v1.2 — Role-Tailored GovTech Portals & Local Ollama AI Copilot Design Spec

**Date:** 2026-12-09  
**Approaches Considered:**
- *Option A:* Visual & WCAG 2.2 overhaul of the 3 role portals (`ui-ux-pro-max` + `ui-styling`) only.
- *Option B (Selected):* Distinct Indian Gov-Tech UI overhaul across **Public**, **Municipal Corporator (MC)**, and **Contractor** sites **plus** a Role-Aware **AI Civic Copilot** powered by local Ollama (`qwen2.5:3b` / `qwen2.5:7b` on `http://127.0.0.1:11434`) with a zero-key deterministic local AI fallback.

## Global Constraints
- **Zero External Paid API Keys:** Never read, request, or require paid cloud AI keys (e.g. `GEMINI_API_KEY`). Use local Ollama (`http://127.0.0.1:11434`) when running, falling back transparently to CivicLoop's local NLP, spatiotemporal clustering, and Open311 rule engine (`nlp_geo.py`, `clustering.py`, `routing.py`) with <2s probe timeout.
- **Design System Authority:** Inherit tokens and rules from `design-system/civicloop-govtech/MASTER.md` (`Accessible & Ethical`, `Atkinson Hyperlegible` + `Fira Sans` / `Fira Code`, SVG iconography only—no structural emoji icons, `>=4.5:1` contrast, `prefers-reduced-motion`) merged with India Gov-Tech visual clarity (IRCTC New-Gen e-Ticketing aesthetic: deep sovereign navy headers `#0F2942` / `#1E3A8A`, elevated pure `#FFFFFF` workbenches on `#F5F6F8` canvas, high-contrast saffron primary CTAs `#C2410C`/`#B45309`, tabular numeric badges).
- **Three Distinct Portals Above the Fold:** Switching between `Public`, `Municipal Corporator`, and `Contractor` changes the Hero `<h1>`, above-the-fold primary workbench, navigation destinations, telemetry visualizations, and detail inspector actions—preserving map fullscreen, left double-click 4-action context menu, split 3D map+images modal, daily progress logs, and mandatory Public closure (`rating` + `suggestion` + solved photo).
- **WCAG 2.2 AA & Security Hygiene:** Zero orphaned inputs (`label[for]` or `aria-label` on every interactive input/select/textarea), proper `<h1>` -> `<h2>` -> `<h3>` hierarchy, `>=44px` primary role/action touch targets (`>=28px` secondary pills), `aria-pressed` on toggle/filter chips, and strict XSS escaping via `esc()`.

## Architecture Breakdown
1. **Backend Local AI Copilot (`backend/services/ai_copilot.py`, `backend/models.py`, `backend/main.py`):**
   - `GET /api/ai/status`: Probes local Ollama (`127.0.0.1:11434/api/tags`, 1.2s timeout) and lists available local models + fallback engine status.
   - `POST /api/ai/copilot`: Role-aware assistant returning structured recommendations (`headline`, `summary`, `recommendations`, `suggested_contractor`, `suggested_daily_log`, `duplicate_check`, `engine_used`, `model_name`, `used_fallback`). Uses local Ollama when active and falls back deterministically otherwise.
2. **Design Tokens, Charts & Component Styling (`frontend/css/styles.css`, `frontend/js/charts.js`):**
   - Single-row responsive header (`role-pill` min-height 40–44px), Gov-Tech Hero banner (`<h1>` per role), elevated cards, SVG Gauge/Bullet/Waffle telemetry + clean status badges, zero horizontal overflow at `1440px` and `375px`.
3. **Distinct Role Stage + Copilot UI (`frontend/js/role_views.js`, `frontend/js/copilot.js`, `frontend/js/app.js`, `frontend/index.html`, `frontend/login.html`):**
   - `#roleHeroStage` renders tailored primary workbenches:
     - **Public:** IRCTC-style "Analyze & File Civic Issue" quick composer + "Write-Off Action Required" spotlight cards + daily repair progress strip + collapsible map & queue.
     - **Municipal Corporator:** Governance Command Hero + SVG SLA Compliance & Ward Equity Bullet/Waffle visuals + Ward & Contractor Load Matrix (1-click select & assign) + Open311 Triage controls.
     - **Contractor:** Field Crew Ops Hero + My Crew Work-Order Cards Grid (1-click Directions, Mobilize Crew, AI Draft Daily Log, After-Repair Proof submit).
   - **AI Civic Copilot Drawer (`#copilotDrawer`):** Accessible slide-over / anchored panel with role-specific quick actions and 1-click "Apply to Form" / "Assign Crew" hooks.
4. **QA, Automated Verification & Review (`tests/test_civicloop.py` + Chrome CDP A11y Audit + CodeRabbit/Superpowers Review):**
   - Full `pytest` TDD coverage (existing 9 tests + AI status/copilot local fallback + Ollama mock test) + headless Chrome CDP `1440px` & `375px` visual & WCAG verification (`0` JS errors, `0` orphaned inputs, `<h1>` present, `>=24px` interactive targets).
