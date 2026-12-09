# CivicLoop — Turn Social Attention Into Tracked Local Action

**CivicLoop** converts scattered civic complaints from Instagram Reels, X, Reddit, WhatsApp, and camera uploads into deduplicated, geo-verified **Master Issues**, compiles dual-track institutional & community **Action Plans**, dispatches **Open311 GeoReport v2** work orders to empaneled contractors, and closes the feedback loop only after nearby citizens verify the solved repair with a **1–5 star rating, improvement suggestions, and final solved photo**.

> **Suggested GitHub About Description (<=350 chars):**  
> `Role-tailored civic action platform turning social media problem posts into grouped GIS Master Issues, Open311 contractor work orders, and crowd-verified repairs—powered by MapLibre 3D, local Ollama AI (zero API keys), and socio-spatial equity scoring.`
>
> **Suggested GitHub Topics:**  
> `civic-tech` · `fastapi` · `maplibre-gl` · `open311` · `ollama` · `spatial-clustering` · `urban-computing` · `govtech` · `pwa` · `python`

---

## Live Architecture & Closed Verification Loop

```mermaid
flowchart LR
    A["Social Share / Upload<br/>(IG, X, Reddit, PWA)"] --> B["Stage 1: Geo-Knowledge & Relevance Gate<br/>(Spam Filter, EXIF Scrub, Blur PII, Gazetteer)"]
    B --> C["Stage 2: Spatiotemporal Deduplication<br/>(Haversine <=180m + Cosine + Image Signature)"]
    C -->|"Merge Match"| D["Boost Master Issue Evidence"]
    C -->|"New Incident"| E["Generate 2-Track Action Plan + Equity Score"]
    D --> F["Stage 3: Role Portals & Open311 Dispatch"]
    E --> F
    F -->|"MC Governance"| G["Assign Empaneled Contractor + SLA Watchdog"]
    G -->|"Contractor Field Ops"| H["Mobilize Crew + Daily Progress Logs"]
    H -->|"Public Citizen Write-Off"| I["1-5 Rating + Suggestions + Final Solved Photo"]
    I -.->|"Feedback Loop (+57% Repeat Participation)"| A
```

---

## Three Purpose-Built Portals (Distinct Role Workbenches & RBAC)

| Role Portal | Primary Above-the-Fold Workbench | Core Functions & Permissions |
| :--- | :--- | :--- |
| **Public (Citizen)** | Quick Grievance Analyzer Card + Urgent **"Needs Write-Off"** Spotlight + Daily Progress Tracker | Share IG/X/Camera issues privately (`Keep My Identity Private` PII shield + OpenCV face/plate blur), watch contractor daily work logs, and close `PendingVerification` tickets only with mandatory rating + suggestions + solved photo. |
| **Municipal Corporator (MC)** | Ward Governance Header + Accessible SVG SLA/Waffle/Bullet Charts + **Ward & Contractor Load Matrix** | Assign/reassign empaneled institutional contractors (`24h–72h` SLA), authorize Open311 GeoReport v2 dispatches, audit socio-spatial ward equity, and run SLA escalation watchdogs—blocked (`403`) from self-closing contractor work. |
| **Contractor (Field Ops)** | High-Contrast Priority **Field Dispatch Deck** (`My Crew Only` toggle, GPS links, progress sliders) | Navigate via Google/Apple/OSM directions, open side-by-side 3D Map + Defect Evidence photos, advance `InProgress` -> `PendingVerification`, and publish daily progress percentage + blocker logs. |

---

## Zero-API-Key Local AI Civic Copilot (Ollama + Deterministic Engine)

CivicLoop requires **no paid cloud API keys**:
- Probes local **Ollama** on `http://127.0.0.1:11434` (`GET /api/ai/status`) and automatically selects installed models (`qwen2.5:3b`, `qwen2.5:7b`, or available tags).
- Injects **Geo-Knowledge Context** (landmark gazetteer, GIS ward boundaries, equity multipliers, and spatiotemporal clustering thresholds) into Ollama JSON chat prompts (`Hu et al., 2023`).
- Seamlessly falls back (`used_fallback: true`) to CivicLoop's instant **Deterministic Local AI Engine** (`POST /api/ai/copilot`) whenever Ollama is offline, providing:
  - **Public:** Real-time duplicate cluster checking + `RDD2022`/`TACO`/`CrisisMMD` classification before posting.
  - **Municipal Corporator:** Specialty- and ward-matched contractor recommendation + SLA breach triage.
  - **Contractor:** Schema-valid daily progress log & next-day plan 1-click drafting.

---

## Research Foundation & Empirical Benchmarks

CivicLoop operationalizes findings documented in [RESEARCH_REPORT.md](./Reports%20%26%20Slides/RESEARCH_REPORT.md):

| Pipeline Stage | Peer-Reviewed Basis | Implemented Mechanism & Reported Benchmark |
| :--- | :--- | :--- |
| **Post-API Ingestion & Privacy** | Zuckerman (2015); Freelon (2018) | Citizen share-sheet data donation (`PWA Share Target`) instead of fragile mass-scraping; EXIF GPS extraction + strip + Haar PII blurring. |
| **Classification & Geoparsing** | Munia et al. (*CVPRW 2025*); Hu et al. (*IJGIS 2023*); Arya et al. (*RDD2022*); Proença & Simões (*TACO*) | Relevance gate + category/severity taxonomy (`93.94%` CrisisMMD informativeness benchmark; `>76%` geo-knowledge extraction improvement over unguided GPT). |
| **Incident Deduplication** | Birant & Kut (2007); Reimers & Gurevych (*EMNLP 2019*); Pattnayak et al. (`arXiv:2601.04388`) | Haversine (`<=180m`) + 360h lifecycle gate + weighted word/trigram/image cosine (`tau=0.52`), eliminating duplicate queue clutter (`>100%` Silhouette / `-65.6%` DBI benchmark). |
| **Stakeholder Routing & Equity** | Patel et al. (*IEEE ISC2 2024*); Kontokosta & Hong (2021); Boxer et al. (*Ann. Appl. Stat. 2025*) | GIS ward lookup + empaneled directory + underserved ward fairness multiplier boosting severe issues in low-reporting tracts. |
| **Closed Loop & Trust Work** | Sjoberg et al. (*PAR 2017*, $n=399,364$); Corbett & Le Dantec (*CHI 2018*); Young (*PMR 2021/2022*) | 8-state ledger + SLA watchdog escalation + daily crew progress transparency + citizen proof-of-fix closure (`+57%` repeat participation). |

---

## Repository Structure

```text
Project Exhibition 2/
├── README.md                          # Project overview, research benchmarks & GitHub metadata
├── .gitignore                         # Ignores Python venvs, caches, local SQLite state
├── Prototype 1/                       # Full runnable FastAPI + MapLibre 3D + Local Ollama app
│   ├── run.py                         # Uvicorn entrypoint (http://127.0.0.1:8000)
│   ├── requirements.txt
│   ├── backend/
│   │   ├── main.py                    # FastAPI app, RBAC routes, /api/ai/*, /api/analytics
│   │   ├── database.py                # SQLite schema, migrations, contractor assignment, ledger
│   │   ├── geo_data.py                # Ward polygons, POIs, Landmark Gazetteer, Empaneled Contractors
│   │   ├── models.py                  # Pydantic v2 contracts
│   │   └── services/
│   │       ├── ai_copilot.py          # Local Ollama (qwen2.5) + deterministic role copilot
│   │       ├── clustering.py          # Spatiotemporal & multimodal deduplication engine
│   │       ├── nlp_geo.py             # Stage 1 relevance, geoparsing, severity & equity score
│   │       ├── routing.py             # Dual-track Action Plan & Open311 GeoReport v2 builder
│   │       ├── privacy.py             # EXIF GPS scrub + OpenCV face/plate anonymization
│   │       ├── auth.py                # Signed role sessions & identity shield aliasing
│   │       └── ledger.py              # 8-state canonical transitions & SLA breach evaluation
│   ├── frontend/
│   │   ├── index.html                 # Single-page portal shell with AI Copilot drawer
│   │   ├── login.html                 # 3-Role authentication gate & Privacy Shield switch
│   │   ├── mobile.html                # Mobile PWA Share-Target reporter
│   │   ├── css/styles.css             # UI/UX Pro Max WCAG 2.2 AA GovTech design tokens & layout
│   │   └── js/
│   │       ├── app.js                 # Core state, RBAC controls, detail inspector, analytics
│   │       ├── role_views.js          # Distinct Public / MC / Contractor hero workbenches
│   │       ├── copilot.js             # Local AI Civic Copilot drawer controller
│   │       ├── charts.js              # Inline crisp SVG icons + Bullet / Waffle / Gauge charts
│   │       └── map.js                 # MapLibre GL 3D Buildings, Satellite 3D & Blueprint GIS
│   ├── design-system/civicloop-govtech/ # Persisted UI/UX Pro Max tokens & MASTER.md
│   └── tests/
│       └── test_civicloop.py          # Integration & RBAC & Local AI pytest suite
├── Reports & Slides/
│   ├── CivicLoop_Research_Report.pdf
│   ├── CivicLoop_Presentation.pptx
│   └── RESEARCH_REPORT.md
└── Material/
    └── Report.pdf
```

---

## Local Quick Start (Windows / Linux / macOS)

```powershell
cd "Prototype 1"
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -r requirements.txt
python run.py
```

Open **`http://127.0.0.1:8000/`** (or **`http://127.0.0.1:8000/login`**) in any modern browser.

*(Optional Local LLM Mode)*: If [Ollama](https://ollama.com) is installed locally:
```powershell
ollama pull qwen2.5:3b
ollama serve
```
CivicLoop automatically detects Ollama on `http://127.0.0.1:11434` (`CIVICLOOP_OLLAMA_URL` override supported) with zero API keys required.

## Running Automated Tests

```powershell
cd "Prototype 1"
.\.venv\Scripts\pytest.exe -v
```
