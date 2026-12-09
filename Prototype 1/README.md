# CivicLoop v1 — Web Dashboard & Mobile Share-Companion PWA

**CivicLoop** turns everyday social media posts about local neighborhood problems into **grouped, routed, and crowd-verified civic action plans**.

## Architecture (Built on the 52-Paper Research Blueprint)
- **Stage 1 — Post-API Capture, PII Scrubbing & Geo-LLM Geoparsing** (`backend/services/nlp_geo.py`, `backend/services/privacy.py`):
  - Accepts Instagram Reels, X posts, Reddit links, WhatsApp forwards, or direct camera uploads.
  - Filters spam/memes, classifies defect domain (`Roads & Drainage`, `Sanitation & Solid Waste`, `Water Supply & Sewage`, `Streetlight & Power`, `Construction & Encroachment`), estimates hazard severity, computes equity-calibrated priority (weighting underserved neighborhoods and school/clinic proximity), strips EXIF metadata, and runs OpenCV Haar face/license-plate blurring.
- **Stage 2 — Lifecycle-Aware Multimodal Clustering** (`backend/services/clustering.py`):
  - Evaluates $Match(r_i, r_j)$ using Haversine spatial gating ($D_{\max}=180\text{m}$), temporal lifecycle gating, and cosine similarity over domain-normalized text + RGB visual signatures. Merges duplicate social reports into canonical Master Issues (e.g. `#CL-2041`).
- **Stage 3 — GIS Ward Routing & Dual-Track Action Plan** (`backend/services/routing.py`, `backend/geo_data.py`):
  - Intersects ward polygons, connects strictly to verified institutional roles (Anti-Doxxing safeguard), synthesizes Track A (Institutional Open311 GeoReport v2 + Email Brief + Printable HTML Dossier) and Track B (Community Safety & Volunteer Checklist).
- **Stage 4 — Canonical 8-State Progress Ledger & Proof-of-Fix** (`backend/services/ledger.py`):
  - Enforces transitions across `Collected -> Clustered -> ActionPlanReady -> Dispatched -> Acknowledged / Escalated -> InProgress -> PendingVerification -> Resolved` (+ `Reopened`), with SLA breach escalation and geofenced community verification.

## Quick Start (Windows PowerShell)

```powershell
cd "c:\Users\HP\Desktop\Antigravity Projects\Project Exhibition 2\Prototype 1"
.\.venv\Scripts\python.exe run.py
```

Then open:
- **Web Command Center:** `http://127.0.0.1:8000`
- **Mobile Share-Companion PWA:** `http://127.0.0.1:8000/mobile`

## Run Automated Tests

```powershell
cd "c:\Users\HP\Desktop\Antigravity Projects\Project Exhibition 2\Prototype 1"
.\.venv\Scripts\pytest.exe -v
```
