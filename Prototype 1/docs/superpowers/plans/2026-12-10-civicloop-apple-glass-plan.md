# CivicLoop Minimalist Apple Liquid Glass Redesign & Clean-Slate Implementation Plan

> **For agentic execution:** Implement task-by-task using TDD (`pytest`), modular separation (`api_client.js` / `map_glass.js` / role pages), and Apple Liquid Glass styling from `ui-ux-pro-max` + Canva emblem `DAHdRWdg2Fk`.

**Goal:** Rebuild CivicLoop into **3 genuinely separate role web apps** (`/citizen`, `/corporator`, `/contractor`) entered via `/login`, styled in **Minimalist Apple Liquid Glass** (Frosted Light default + Dark Obsidian Glass toggle), backed by **zero fake/proxy demo data** (real complaints, real SQLite profiles & contractor registry, live browser GPS + OSM Nominatim geocoding, real social URL metadata preview, and local Ollama AI), using the Canva squircle emblem (`DAHdRWdg2Fk`).

---

### Brand & Visual Spec (Canva Brand Check + `ui-ux-pro-max` Liquid Glass)
- **Canva Design `DAHdRWdg2Fk` Brand Audit:**
  - `list-brand-kits` returned empty (`[]`), so palette & font tokens anchor directly on the Canva squircle emblem extracted to `frontend/assets/civicloop-icon.png` (mirrored cleanly in `frontend/logo.svg`): `#163244` Deep Navy Squircle + `#3EE0A5 -> #18B8D8` Emerald-to-Cyan Civic Loop & Pin.
  - Smoky grey brush wordmark in Canva draft is replaced cleanly in UI by high-contrast `Plus Jakarta Sans` (`600`/`700`, `-0.025em`) + `-apple-system, BlinkMacSystemFont, "SF Pro Display", sans-serif` paired with `JetBrains Mono` for coordinates, ticket IDs, and tabular metrics.
- **Apple Liquid Glass Tokens:**
  - Light Frosted default: radial atmospheric mist `#eef3fa` -> `#f8fafd`, floating glass `rgba(255,255,255,0.72)`, `backdrop-filter: blur(28px) saturate(185%)`, `1px solid rgba(255,255,255,0.78)` specular edge, Apple Blue `#007AFF`, Emerald `#34C759`, Amber `#FF9F0A`, Crimson `#FF3B30`.
  - Dark Obsidian Glass toggle: `#0b111c` canvas, `rgba(22,30,46,0.68)` translucent panels, `1px solid rgba(255,255,255,0.13)` specular rim.

---

### Task 1: Clean-Slate Backend, Real Profiles, Contractors & OSM/Social APIs
**Files:**
- Modify: `backend/database.py`, `backend/models.py`, `backend/services/auth.py`, `backend/main.py`
- Modify / Expand Tests: `tests/test_civicloop.py`

1. **Zero Proxy Data by Default:**
   - Update `CivicDatabase` and `create_app(db_path=None, upload_dir=None, seed_demo: bool = False)` so `seed_demo=False` is the default when running `run.py` (`seed_demo_data_if_empty()` and sample-media/log backfills run **only** when `seed_demo=True`).
   - Delete stale `data/civicloop.db` so live app starts completely clean (`0` fake complaints, `0` fake logs, `0` fake names).
   - Remove hardcoded fake names (`Ward 14 Civic Office`, `MetroRoads Infra Crew #B`, `Sector 14 Community Resident`) from `auth.py` defaults -> clean role defaults (`Municipal Ward Office`, `Field Contractor`, `Public Citizen`).
2. **Real SQLite Profiles, Settings & Contractors Registry:**
   - Add SQLite tables in `_init_schema()`:
     - `user_profiles` (`profile_key` PK, `role`, `display_name`, `department_or_ward`, `phone`, `email`, `home_ward`, `bio`, `keep_private`, `theme_mode`, `default_exif_strip`, `default_face_blur`, `use_ollama_ai`, `updated_at`)
     - `contractors` (`id` PK, `name` UNIQUE, `code` UNIQUE, `specialty`, `ward_ids_json`, `contact_phone`, `contact_email`, `created_by`, `active`, `created_at`)
   - Add DB methods: `upsert_user_profile`, `get_user_profile`, `update_user_profile`, `register_contractor`, `list_contractors_with_work` (aggregates live assigned issues & status breakdown per contractor from `master_issues`).
3. **New Real-Data Endpoints & Separate Page Routes in `backend/main.py`:**
   - HTML Page Routes:
     - `GET /` -> Smart server redirect based on `civicloop_session` cookie (`/citizen`, `/corporator`, `/contractor`) or `/login` when unauthenticated.
     - `GET /login` -> `frontend/login.html`
     - `GET /citizen` -> `frontend/citizen.html`
     - `GET /corporator` -> `frontend/corporator.html`
     - `GET /contractor` -> `frontend/contractor.html`
     - `GET /mobile` -> Redirects to `/citizen`.
   - Auth + Profile + Contractor APIs:
     - `POST /api/auth/login`: Sets signed cookie, loads/creates `user_profiles` row, auto-registers contractor firm into `contractors` when `role == "Contractor"`, returns `redirect_url`.
     - `GET /api/profile` & `PUT /api/profile`: Real SQLite persistence for citizen/user profile & settings; refreshes cookie alias immediately when `keep_private` changes.
     - `GET /api/contractors` & `POST /api/contractors`: Real contractor roster + live `"what work is given to what contractor"` breakdown.
   - Real OpenStreetMap Geo & Social Link Metadata APIs:
     - `GET /api/geo/search?q=...` -> Nominatim live search (`httpx`, timeout 4s, graceful local gazetteer fallback if offline).
     - `GET /api/geo/reverse?lat=...&lon=...` -> Nominatim reverse lookup + GIS Ward resolution.
     - `POST /api/reports/fetch-link-meta` -> SSRF-safe public URL validation (blocks localhost/private/link-local CIDRs), detects social platform, fetches `<title>` / `og:title` / `og:description` best-effort for one-click social complaint intake.
4. **Verify TDD:** Add clean-slate (`seed_demo=False`) tests + update legacy fixture (`seed_demo=True`), run `pytest -v`.

---

### Task 2: Apple Liquid Glass CSS, Canva Logo & Decoupled Map/API Client
**Files:**
- Update: `frontend/logo.svg`
- Create: `frontend/css/apple-glass.css`, `frontend/js/api_client.js`, `frontend/js/map_glass.js`

1. Write `frontend/css/apple-glass.css` implementing Apple Liquid Glass light/dark variables, spatial floating navigation dock, edge-to-edge map viewport, slide-over glass detail inspector, clean table/card grids with `tabular-nums`, `>=44px` controls, and responsive mobile drawers (no cramped borders, no role-switcher pills).
2. Write `frontend/js/api_client.js` encapsulating typed `fetch` calls (`fetchJSON`, toast feedback, session guard `requireRolePage(expectedRole)`, theme sync, localStorage backup).
3. Write `frontend/js/map_glass.js` encapsulating MapLibre GL JS + OSM 3D extruded buildings (`fill-extrusion` pitch/bearing), custom liquid-glass map markers, full-screen toggle, double-click/context action menu (Directions, Problem Profile, Side-by-Side Zoom + Photos, Copy Coords), and click-to-drop-pin support for adding complaints anywhere.

---

### Task 3: Dedicated Separate Role Pages (`/login`, `/citizen`, `/corporator`, `/contractor`)
**Files:**
- Rewrite: `frontend/login.html`, `frontend/js/login.js`
- Create: `frontend/citizen.html`, `frontend/js/citizen.js`
- Create: `frontend/corporator.html`, `frontend/js/corporator.js`
- Create: `frontend/contractor.html`, `frontend/js/contractor.js`

1. **`/login`:** Three frosted Apple Glass entry cards (Citizen / Municipal Corporator / Contractor). Zero prefilled dummy names; choosing Contractor lets user enter firm name + specialty cleanly; redirects strictly to `/citizen`, `/corporator`, or `/contractor`.
2. **`/citizen`:** Spatial Apple Maps view + clean pill tabs (`Explore Map`, `Add Complaint`, `Link Social`, `My Complaints`, `Profile & Settings`). Supports real browser GPS, OSM address search, click-to-pin, photo EXIF/face scrub, real social URL intake, daily progress tracking, mandatory Citizen Write-Off (`rating` + `suggestion` + solved photo), real profile/settings saving, and Local Ollama Copilot help.
3. **`/corporator`:** Municipal Corporator Local Ward Desk (`Ward Queue & Map`, `Contractors & Work`, `Insights & AI`). Area filter, real counts, contractor roster + `+ Register Contractor` form + clear `"Work Assigned per Contractor"` breakdown table/cards, 1-click Assign + Open311 dispatch, and Ollama Governance brief.
4. **`/contractor`:** Scoped Contractor Field Workbench (`Assigned Contracts`, `Progress & Proof`). Filtered by signed-in contractor firm (with clean empty-state helper showing unassigned ward jobs only if none yet assigned), Start/Mobilize (`InProgress`), Google/Apple Maps directions, Daily Progress Report log (`%`, summary, next-day plan, blockers, site photo, optional Ollama draft), and Submit Solved Proof (`PendingVerification`).

---

### Task 4: Clean Database Restart, Full Verification & GitHub Push Prep
1. Delete stale `data/civicloop.db` so live app launches with zero proxy complaints.
2. Run full `.venv\Scripts\pytest.exe -v` after final edit.
3. Restart `run.py` on `http://127.0.0.1:8000` and test all 4 pages (`/login`, `/citizen`, `/corporator`, `/contractor`) at desktop (`1440x960`) and mobile (`375x812`) via headless Chrome CDP + visually inspect screenshots via `read_file`.
4. Initialize clean Git repository (`git init`) with `.gitignore` + `README.md`; check `gh auth status` and push to `Pranshu125/CivicLoop` if signed in, or output exact 1-command login + push steps if interactive browser auth is still pending.
