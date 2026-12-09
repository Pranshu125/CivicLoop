# CivicLoop v1.2 GovTech Multi-Role UI & Local AI Copilot Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use `superpowers:subagent-driven-development` to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Deliver three genuinely distinct IRCTC-inspired GovTech role sites (`Public`, `Municipal Corporator`, `Contractor`) with full WCAG 2.2 AA polish, SVG data visualizations, and a zero-API-key Local AI Civic Copilot backed by local Ollama (`qwen2.5:3b`/`7b`) + deterministic fallback.

**Architecture:** Modular ES modules on the frontend (`js/charts.js`, `js/role_views.js`, `js/copilot.js`, `js/app.js`) styled with three-layer CSS variables from `design-system/civicloop-govtech/MASTER.md` inside `css/styles.css`, backed by a dedicated FastAPI service `backend/services/ai_copilot.py` exposing `/api/ai/status` and `/api/ai/copilot`. Zero existing routes or tests break; all inputs remain sanitized via `esc()` and role guards enforce RBAC.

**Tech Stack:** FastAPI, Pydantic v2, SQLite, httpx, HTML5 + Vanilla ES Modules, MapLibre GL JS 3D, Custom Accessible SVG Charts, Local Ollama (`http://127.0.0.1:11434`), Pytest + Chrome CDP.

**Spec:** `Prototype 1/docs/superpowers/specs/2026-12-09-civicloop-govtech-ui-ai-design.md`

## Global Constraints
- Zero external/paid API keys anywhere in code or tests; Ollama calls target only `http://127.0.0.1:11434` (configurable via `CIVICLOOP_OLLAMA_URL`, default localhost) with graceful fallback.
- Strictly preserve all existing CivicLoop features (`#captureModal`, `#splitInspectModal`, `#directionsModal`, `#problemContextMenu`, MapLibre 3D Buildings/Satellite/Blueprint modes, daily progress upload, mandatory citizen write-off rating + suggestion + solved proof photo, cookie RBAC).
- Zero orphaned inputs (`label[for]` or `aria-label` on every `input`, `select`, `textarea`), minimum `36px–44px` button/chip height, visible focus outlines, crisp inline SVGs (no emoji icons), single-row non-wrapping desktop topbar at `1440px`.

## Review Focus
- Ollama unreachable/stopped on laptop must return `used_fallback: true` cleanly within `<1.5s` without 500 errors or blocking the UI.
- Switching roles (`Public` -> `Municipal Corporator` -> `Contractor`) must re-render `#roleHeroStage`, `<h1>`, KPI telemetry, and `#issueDetailPanel` deterministically with zero stale event handlers or XSS risks.
- Citizen (`Public`) role must NEVER render internal contractor assignment dropdowns, Open311 dispatch triggers, or writable daily-log forms; `Contractor` & `MC` must NEVER render citizen write-off closure forms.
- Responsive views (`1440px` desktop & `375px` mobile) must have zero horizontal scroll (`scrollWidth <= clientWidth`) and zero orphaned form fields.
- All backend endpoints (all 9 existing tests + new AI status & copilot tests) must pass cleanly in `pytest`.

---

### Task 1: Local Ollama + Deterministic AI Civic Copilot Backend & TDD Tests

**Files:**
- Create: `Prototype 1/backend/services/ai_copilot.py`
- Modify: `Prototype 1/backend/models.py` (append `AICopilotRequest`, `AICopilotResponse`, `AIStatusResponse`)
- Modify: `Prototype 1/backend/main.py` (add `GET /api/ai/status` and `POST /api/ai/copilot`)
- Test: `Prototype 1/tests/test_civicloop.py`

**Interfaces:**
- Produces:
  - `check_ollama_status(ollama_url: str | None = None) -> dict[str, Any]` returning `{"ollama_reachable": bool, "models": list[str], "active_model": str | None, "api_key_required": False, "engine_label": str}`
  - `generate_role_copilot(role: str, prompt: str, issues: list[dict], selected_issue: dict | None, contractors: list[dict], draft_caption: str | None, use_ollama: bool = True, ollama_url: str | None = None) -> dict[str, Any]`
  - HTTP `GET /api/ai/status` and `POST /api/ai/copilot`

- [ ] **Step 1: Write failing pytest tests in `tests/test_civicloop.py`** for `/api/ai/status` (checking `api_key_required is False`, deterministic mode when Ollama unreachable) and `/api/ai/copilot` across `Public` (draft/duplicate check), `Municipal Corporator` (contractor recommendation & SLA summary), and `Contractor` (daily progress draft).
- [ ] **Step 2: Run focused pytest test to confirm FAIL before implementation.**
- [ ] **Step 3: Implement `AICopilotRequest` / `AICopilotResponse` / `AIStatusResponse` in `backend/models.py`, `backend/services/ai_copilot.py`, and endpoints in `backend/main.py`.**
  - Auto-pick preferred model (`qwen2.5:3b` first for fast local latency, else `qwen2.5:7b`, else first available tag).
  - Never raise unhandled exceptions if Ollama is stopped/unreachable; catch `httpx` errors cleanly and set `used_fallback=True`.
- [ ] **Step 4: Run `pytest -v` and confirm all 11+ tests pass cleanly.**

---

### Task 2: GovTech Design System CSS (`styles.css`), Accessible SVG Icon/Chart Module (`js/charts.js`), & Role Portals HTML (`index.html`, `login.html`)

**Files:**
- Create: `Prototype 1/frontend/js/charts.js`
- Modify: `Prototype 1/frontend/index.html`
- Modify: `Prototype 1/frontend/login.html`
- Modify: `Prototype 1/frontend/css/styles.css`

**Interfaces:**
- Produces in `charts.js`:
  - `svgIcon(name, size = 18)` (inline crisp SVG icons: `shield`, `map`, `clipboard`, `sparkles`, `truck`, `check`, `alert`, `camera`, `compass`, `users`, `gauge`)
  - `renderBulletChartSvg({ title, value, target, max, statusText })` (WCAG accessible SVG Bullet chart with text value & target marker)
  - `renderWaffleChartSvg({ title, segments })` (10x10 CSS/SVG Waffle grid with accessible text legend)
  - `renderSlaGaugeSvg({ pct, label, sublabel })`
- Modifies in `index.html`:
  - Google Fonts (`Atkinson Hyperlegible`, `Fira Sans`, `Fira Code`), single-row desktop `.topbar`, `<section id="roleHeroStage"></section>`, accessible `<label>` / `aria-label` on all filters, collapsible `#mapSectionWrap` toggle header button, `#copilotDrawer` + `#btnOpenCopilot` trigger button.
- Modifies in `login.html`:
  - IRCTC Gov-Tech deep navy card polish, SVG icons in role cards, `>=44px` controls, consistent token styling.

- [ ] **Step 1: Create `frontend/js/charts.js` with inline SVG icon library and accessible SVG Bullet, Waffle, and Gauge charts.**
- [ ] **Step 2: Update `frontend/css/styles.css` importing `design-system/civicloop-govtech/MASTER.md` semantics + Gov-Tech IRCTC Sovereign Navy & high-contrast Saffron CTAs, fixing topbar wrapping (`flex-wrap: nowrap` on `>=1080px`), `>=40px` role pills, `>=36px` map buttons, `@media (prefers-reduced-motion: reduce)`, distinct role hero cards (`hero-stage`), Matrix table styling, Field Job Deck grid, and `#copilotDrawer` styles.**
- [ ] **Step 3: Update `frontend/index.html` & `frontend/login.html` preserving all required IDs/test selectors (`maplibre-gl`, `Satellite 3D`, `Municipal Corporator`, `Contractor`, `Keep My Identity Private`, `#captureModal`, `#splitInspectModal`, `#directionsModal`, `#problemContextMenu`) while adding `#roleHeroStage`, `<h1 id="roleHeroTitle">`, map collapse button, labeled `#searchInput`, and `#copilotDrawer`.**

---

### Task 3: Distinct Role-Specific Above-the-Fold Workbenches (`js/role_views.js`) & AI Civic Copilot Frontend (`js/copilot.js`) + Main Integration (`js/app.js`)

**Files:**
- Create: `Prototype 1/frontend/js/role_views.js`
- Create: `Prototype 1/frontend/js/copilot.js`
- Modify: `Prototype 1/frontend/js/app.js`

**Interfaces:**
- Produces in `role_views.js`:
  - `renderRoleHeroStage({ role, session, issues, analytics, daily, contractors, esc, helpers })` rendering `#roleHeroStage`:
    - **Public:** Gov-Tech Saffron/Navy Search & Instant AI Grievance Analyzer card + Pending Citizen Write-Off Spotlight cards + Daily Progress indicator bar.
    - **Municipal Corporator:** Sovereign Governance Hero + SVG Bullet/Waffle/Gauge telemetry + Ward & Contractor Workload Matrix with 1-click Select / Quick Assign buttons.
    - **Contractor:** Industrial Amber/Slate Field Crew Deck (`My Crew` filter toggle + priority work order cards with 1-click GPS route, Mobilize/Handover status step, and Jump to Daily Log).
- Produces in `copilot.js`:
  - `initCopilotDrawer({ getRole, getSelectedIssue, getContractors, onRefresh, onOpenCaptureWithDraft, showToast, apiJson, esc })` wiring `/api/ai/status` + `/api/ai/copilot`, role-specific suggestion chips, live Ollama/Deterministic indicator badge, and 1-click "Apply Draft to Capture" / "Apply to Daily Log".
- Modifies `app.js`:
  - Integrates `renderRoleHeroStage`, `initCopilotDrawer`, SVG charts in KPIs & `#viewAnalytics`, `aria-pressed` updates on `#statusFilterChips`, labeled inspector inputs (`<label for="...">` on every dynamic field), and Role-specific map visibility toggle (`Expand/Collapse Map`).

- [ ] **Step 1: Write `frontend/js/role_views.js` cleanly with zero HTML injection vectors (`esc()` everywhere) and labeled inputs.**
- [ ] **Step 2: Write `frontend/js/copilot.js` handling drawer open/close (`Escape` + Close button), Ollama status badge, quick prompts per role, and form-apply callbacks.**
- [ ] **Step 3: Update `frontend/js/app.js` cleanly to mount `role_views.js`, `charts.js`, and `copilot.js`, add `<label for="...">` to all dynamically rendered controls (`mcContractorSelect`, `mcSlaSelect`, `trActor`, `trConstraint`, `trNote`, `trProofFile`, `dprPct`, `dprWork`, `dprNext`, `dprBlockers`, `dprPhoto`, `verName`, `verDist`, `verSuggestion`), and ensure `aria-pressed` updates cleanly.**

---

### Task 4: Full Verification — Pytest, Chrome CDP 1440px/375px Visual & A11y Audit, TestMu AI / Code Review

- [ ] **Step 1: Run complete `pytest -v` test suite and confirm 100% PASS with 0 failures.**
- [ ] **Step 2: Run comprehensive Chrome CDP script verifying `/login` + all 3 role portals (`Public`, `Municipal Corporator`, `Contractor`) + AI Copilot drawer interaction at `1440x960` and `375x812` with WebGL map verification, checking `0` uncaught JS exceptions, `0` orphaned inputs, `>=1` `H1`, `role-pill` target sizes, horizontal overflow = `false`, and distinct hero headings/DOM.**
- [ ] **Step 3: Visually inspect every captured screenshot via `read_file` to catch any layout/contrast/overlap defects and fix if found.**
- [ ] **Step 4: Run CodeRabbit/Superpowers self-review + `testmu-ai` local/cloud check if reachable, then re-verify final pass counts.**
