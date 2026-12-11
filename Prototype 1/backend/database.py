"""SQLite persistence layer and seeded Exhibition 2 dataset for CivicLoop v1."""

from __future__ import annotations

import json
import os
import sqlite3
import uuid
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Any, Iterator, Optional

from .geo_data import ORGANIZATIONS, WARDS, default_contractor_for_category, find_organization, resolve_ward_for_point


def utc_now_iso(offset_hours: float = 0.0) -> str:
    """Return ISO-8601 UTC timestamp with optional hour offset."""
    dt = datetime.now(timezone.utc) + timedelta(hours=offset_hours)
    return dt.isoformat().replace("+00:00", "Z")


class CivicDatabase:
    """Thread-safe SQLite storage manager encapsulating spatial/vector Master Issue state."""

    def __init__(self, db_path: str, seed_demo: bool = False) -> None:
        self.db_path = db_path
        self.seed_demo = seed_demo
        os.makedirs(os.path.dirname(db_path), exist_ok=True)
        self._init_schema()

    @contextmanager
    def connect(self) -> Iterator[sqlite3.Connection]:
        conn = sqlite3.connect(self.db_path, check_same_thread=False)
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA foreign_keys = ON;")
        try:
            yield conn
            conn.commit()
        finally:
            conn.close()

    def _init_schema(self) -> None:
        with self.connect() as conn:
            conn.executescript(
                """
                CREATE TABLE IF NOT EXISTS master_issues (
                    id TEXT PRIMARY KEY,
                    issue_code TEXT UNIQUE NOT NULL,
                    title TEXT NOT NULL,
                    summary TEXT NOT NULL,
                    category TEXT NOT NULL,
                    service_code TEXT NOT NULL,
                    status TEXT NOT NULL,
                    severity_score REAL NOT NULL,
                    severity_label TEXT NOT NULL,
                    equity_multiplier REAL NOT NULL,
                    equity_calibrated_priority REAL NOT NULL,
                    near_sensitive_poi TEXT,
                    lat REAL NOT NULL,
                    lon REAL NOT NULL,
                    landmark TEXT NOT NULL,
                    ward_id TEXT NOT NULL,
                    ward_name TEXT NOT NULL,
                    ticket_ref TEXT,
                    sla_hours INTEGER NOT NULL,
                    sla_deadline TEXT,
                    eta_hours INTEGER,
                    report_count INTEGER NOT NULL DEFAULT 1,
                    verification_confirmations INTEGER NOT NULL DEFAULT 0,
                    image_signature_json TEXT,
                    created_at TEXT NOT NULL,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS reports (
                    id TEXT PRIMARY KEY,
                    master_issue_id TEXT NOT NULL REFERENCES master_issues(id) ON DELETE CASCADE,
                    platform TEXT NOT NULL,
                    source_url TEXT,
                    author_handle TEXT NOT NULL,
                    caption TEXT NOT NULL,
                    image_url TEXT,
                    privacy_summary TEXT,
                    lat REAL NOT NULL,
                    lon REAL NOT NULL,
                    geo_source TEXT NOT NULL,
                    credibility_score REAL NOT NULL,
                    stance_signal TEXT NOT NULL,
                    merge_similarity REAL NOT NULL,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS action_plans (
                    master_issue_id TEXT PRIMARY KEY REFERENCES master_issues(id) ON DELETE CASCADE,
                    primary_org_id TEXT NOT NULL,
                    primary_org_name TEXT NOT NULL,
                    primary_org_handle TEXT NOT NULL,
                    official_email TEXT NOT NULL,
                    escalation_org TEXT NOT NULL,
                    civic_ngo TEXT NOT NULL,
                    sla_hours INTEGER NOT NULL,
                    official_steps_json TEXT NOT NULL,
                    community_steps_json TEXT NOT NULL,
                    dispatched_at TEXT
                );

                CREATE TABLE IF NOT EXISTS timeline_events (
                    id TEXT PRIMARY KEY,
                    master_issue_id TEXT NOT NULL REFERENCES master_issues(id) ON DELETE CASCADE,
                    status TEXT NOT NULL,
                    actor_name TEXT NOT NULL,
                    actor_role TEXT NOT NULL,
                    note TEXT NOT NULL,
                    constraint_disclosure TEXT,
                    proof_image_url TEXT,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS verifications (
                    id TEXT PRIMARY KEY,
                    master_issue_id TEXT NOT NULL REFERENCES master_issues(id) ON DELETE CASCADE,
                    verdict TEXT NOT NULL,
                    verifier_name TEXT NOT NULL,
                    comment TEXT NOT NULL,
                    rating INTEGER,
                    suggestion TEXT,
                    within_geofence_meters REAL NOT NULL,
                    proof_image_url TEXT,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS daily_progress_reports (
                    id TEXT PRIMARY KEY,
                    master_issue_id TEXT NOT NULL REFERENCES master_issues(id) ON DELETE CASCADE,
                    report_date TEXT NOT NULL,
                    day_number INTEGER NOT NULL,
                    author_name TEXT NOT NULL,
                    author_role TEXT NOT NULL,
                    progress_percent INTEGER NOT NULL,
                    work_completed TEXT NOT NULL,
                    next_day_plan TEXT NOT NULL,
                    blockers TEXT,
                    photo_url TEXT,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS user_profiles (
                    profile_key TEXT PRIMARY KEY,
                    role TEXT NOT NULL,
                    display_name TEXT NOT NULL,
                    department_or_ward TEXT,
                    phone TEXT DEFAULT '',
                    email TEXT DEFAULT '',
                    home_ward TEXT DEFAULT '',
                    bio TEXT DEFAULT '',
                    keep_private INTEGER NOT NULL DEFAULT 0,
                    theme_mode TEXT NOT NULL DEFAULT 'light',
                    default_exif_strip INTEGER NOT NULL DEFAULT 1,
                    default_face_blur INTEGER NOT NULL DEFAULT 1,
                    use_ollama_ai INTEGER NOT NULL DEFAULT 1,
                    updated_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS contractors (
                    id TEXT PRIMARY KEY,
                    name TEXT UNIQUE NOT NULL,
                    code TEXT UNIQUE NOT NULL,
                    specialty TEXT NOT NULL,
                    ward_ids_json TEXT NOT NULL DEFAULT '[]',
                    contact_phone TEXT DEFAULT '',
                    contact_email TEXT DEFAULT '',
                    created_by TEXT DEFAULT 'system',
                    active INTEGER NOT NULL DEFAULT 1,
                    created_at TEXT NOT NULL
                );

                CREATE TABLE IF NOT EXISTS accounts (
                    id TEXT PRIMARY KEY,
                    username TEXT UNIQUE NOT NULL COLLATE NOCASE,
                    role TEXT NOT NULL,
                    display_name TEXT NOT NULL,
                    department_or_ward TEXT DEFAULT '',
                    specialty TEXT DEFAULT '',
                    password_salt TEXT NOT NULL,
                    password_hash TEXT NOT NULL,
                    keep_private INTEGER NOT NULL DEFAULT 0,
                    provisioned_by TEXT NOT NULL DEFAULT 'self',
                    created_at TEXT NOT NULL
                );
                """
            )
            # Safe idempotent migration for pre-existing databases
            cols = {
                r["name"]
                for r in conn.execute("PRAGMA table_info(verifications)").fetchall()
            }
            if "rating" not in cols:
                conn.execute("ALTER TABLE verifications ADD COLUMN rating INTEGER")
            if "suggestion" not in cols:
                conn.execute("ALTER TABLE verifications ADD COLUMN suggestion TEXT")

            issue_cols = {
                r["name"]
                for r in conn.execute("PRAGMA table_info(master_issues)").fetchall()
            }
            if "assigned_contractor" not in issue_cols:
                conn.execute("ALTER TABLE master_issues ADD COLUMN assigned_contractor TEXT")

            self._ensure_head_office_accounts(conn)

    def _ensure_head_office_accounts(self, conn: sqlite3.Connection) -> None:
        """Provision official Municipal Head Office Corporator accounts idempotently."""
        from .services.auth import hash_password

        official_accounts = [
            ("mc.ward14", "Ward14@HO2026", "Ward 14 Commissioner", "Ward 14 Civic Desk"),
            ("mc.central", "Central@HO2026", "Central Municipal Commissioner", "Central Civic Office"),
        ]
        now = utc_now_iso()
        for uname, pwd, dname, dept in official_accounts:
            exists = conn.execute("SELECT 1 FROM accounts WHERE LOWER(username) = LOWER(?)", (uname,)).fetchone()
            if not exists:
                salt, p_hash = hash_password(pwd)
                conn.execute(
                    """
                    INSERT INTO accounts (
                        id, username, role, display_name, department_or_ward, specialty,
                        password_salt, password_hash, keep_private, provisioned_by, created_at
                    ) VALUES (?, ?, 'Municipal Corporator', ?, ?, '', ?, ?, 0, 'head_office', ?)
                    """,
                    (f"acc-{uuid.uuid4().hex[:8]}", uname.lower(), dname, dept, salt, p_hash, now),
                )

    def create_account(
        self,
        username: str,
        password: str,
        role: str,
        display_name: str,
        department_or_ward: str = "",
        specialty: str = "",
        keep_private: bool = False,
        provisioned_by: str = "self",
    ) -> dict[str, Any]:
        from .services.auth import hash_password

        clean_user = username.strip().lower()
        salt, p_hash = hash_password(password)
        now = utc_now_iso()
        acc_id = f"acc-{uuid.uuid4().hex[:8]}"
        with self.connect() as conn:
            existing = conn.execute("SELECT 1 FROM accounts WHERE LOWER(username) = LOWER(?)", (clean_user,)).fetchone()
            if existing:
                raise ValueError(f"Username '{clean_user}' is already registered.")
            conn.execute(
                """
                INSERT INTO accounts (
                    id, username, role, display_name, department_or_ward, specialty,
                    password_salt, password_hash, keep_private, provisioned_by, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    acc_id, clean_user, role, display_name.strip(),
                    department_or_ward.strip(), specialty.strip(),
                    salt, p_hash, 1 if keep_private else 0, provisioned_by, now,
                ),
            )
            row = conn.execute("SELECT * FROM accounts WHERE id = ?", (acc_id,)).fetchone()
            return dict(row)

    def authenticate_account(self, username: str, password: str) -> Optional[dict[str, Any]]:
        from .services.auth import verify_password

        clean_user = username.strip().lower()
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM accounts WHERE LOWER(username) = LOWER(?)", (clean_user,)).fetchone()
            if not row:
                return None
            acc = dict(row)
            if not verify_password(password, acc["password_salt"], acc["password_hash"]):
                return None
            return acc

    def ensure_daily_progress_and_media_seeded(self, upload_dir: str) -> None:
        """Backfill demo evidence photos and multi-day daily progress logs idempotently."""
        from .services.sample_media import ensure_seed_evidence_images

        media = ensure_seed_evidence_images(upload_dir)
        today = datetime.now(timezone.utc).date()
        d_day1 = (today - timedelta(days=2)).isoformat()
        d_day2 = (today - timedelta(days=1)).isoformat()
        d_today = today.isoformat()

        with self.connect() as conn:
            # Attach sample evidence photos to first 1-2 seeded reports if currently null
            image_bindings = [
                ("issue-2041-r-1", media["seed_cl2041_pothole.jpg"]),
                ("issue-2041-r-7", media["seed_cl2041_drain.jpg"]),
                ("issue-2042-r-1", media["seed_cl2042_waste.jpg"]),
                ("issue-2043-r-1", media["seed_cl2043_dark.jpg"]),
                ("issue-2044-r-1", media["seed_cl2044_pipe.jpg"]),
                ("issue-2045-r-1", media["seed_cl2045_before.jpg"]),
            ]
            for rep_id, url in image_bindings:
                conn.execute(
                    "UPDATE reports SET image_url = ? WHERE id = ? AND image_url IS NULL",
                    (url, rep_id),
                )
            conn.execute(
                """
                UPDATE verifications
                SET rating = COALESCE(rating, 5),
                    suggestion = COALESCE(suggestion, 'Install bollards along the hospital gate curb so construction lorries cannot block ambulance access again.'),
                    proof_image_url = COALESCE(proof_image_url, ?)
                WHERE id = 'issue-2045-v-1'
                """,
                (media["seed_cl2045_solved.jpg"],),
            )
            contractor_bindings = [
                ("issue-2041", "MetroRoads Infra Crew #B (CONTR-W14-089)"),
                ("issue-2042", "Swachhata Rapid Sanitation Ops (CONTR-W09-042)"),
                ("issue-2043", "Apex Electrical DISCOM Van #4 (CONTR-W11-118)"),
                ("issue-2044", "Metro Water Emergency Clamp Team (CONTR-W14-205)"),
                ("issue-2045", "Municipal Debris Loader Unit #2 (CONTR-W03-019)"),
            ]
            for mid, cname in contractor_bindings:
                conn.execute(
                    "UPDATE master_issues SET assigned_contractor = ? WHERE id = ? AND assigned_contractor IS NULL",
                    (cname, mid),
                )

            existing_logs = conn.execute("SELECT COUNT(*) FROM daily_progress_reports").fetchone()[0]
            if existing_logs == 0:
                seed_logs = [
                    ("dpr-2041-1", "issue-2041", d_day1, 1, "Ward 14 Road Repair Crew #B", "Contractor", 25,
                     "Deployed dewatering pump at Metro Pillar 42 and placed reflective cones on left lane.",
                     "Extract clogged storm silt & expose damaged culvert lintel.", "Heavy afternoon commuter bottleneck",
                     media["seed_cl2041_pothole.jpg"], utc_now_iso(-40.0)),
                    ("dpr-2041-2", "issue-2041", d_day2, 2, "Ward 14 Road Repair Crew #B", "Contractor", 55,
                     "Excavated shattered storm drain cover; installed steel rebar collar frame.",
                     "Cure rapid-set concrete curb & lay waterproof bituminous cold-mix base.", "Awaiting 4h dry cure window",
                     media["seed_cl2041_drain.jpg"], utc_now_iso(-18.0)),
                    ("dpr-2041-3", "issue-2041", d_today, 3, "Er. Meera Nair (Ward 14 Corporator Desk)", "Municipal Corporator", 78,
                     "Completed sub-base drainage pressure test & compacted asphalt patch over Pillar 42 depression.",
                     "Final thermoplastic lane paint & submit for citizen write-off photo verification.", None,
                     media["seed_cl2041_drain.jpg"], utc_now_iso(-2.0)),
                    ("dpr-2042-1", "issue-2042", d_day1, 1, "CivicLoop SLA Watchdog", "System", 15,
                     "Initial bin overflow documented outside Gandhi Nagar Govt School Gate (24h SLA triggered).",
                     "Assign compactor truck & disinfect perimeter.", "Awaiting Sanitation Contractor dispatch",
                     media["seed_cl2042_waste.jpg"], utc_now_iso(-25.0)),
                    ("dpr-2042-2", "issue-2042", d_today, 2, "Joint Commissioner Escalation Cell", "Municipal Corporator", 30,
                     "Escalated notice served on Ward 9 Sanitation Contractor; evening compactor unit earmarked.",
                     "Clear leachate mound before morning school assembly at 07:30.", "Primary truck under maintenance — backup assigned",
                     None, utc_now_iso(-1.5)),
                    ("dpr-2043-1", "issue-2043", d_day2, 1, "DISCOM Night Maintenance Van #4", "Contractor", 60,
                     "Replaced burned contactor relay inside IFFCO feeder pillar box and tested underground conduit.",
                     "Swap 3 damaged LED drivers on poles #112–#116.", None,
                     None, utc_now_iso(-20.0)),
                    ("dpr-2043-2", "issue-2043", d_today, 2, "DISCOM Night Maintenance Van #4", "Contractor", 95,
                     "All 7 corridor streetlights energized & tested at dusk; awaiting resident proof-of-fix closure.",
                     "Collect 1+ citizen rating, suggestion, and solved night photo to write off ticket.", None,
                     media["seed_cl2043_dark.jpg"], utc_now_iso(-2.0)),
                    ("dpr-2044-1", "issue-2044", d_today, 1, "Metro Water Emergency Clamp Team", "Contractor", 40,
                     "Marked main line rupture near Sector 14 Market Gate; scheduled 15:00 sub-valve shutdown.",
                     "Fit stainless-steel split repair collar and test household pressure.", "Coordinating shutoff window with DAV School",
                     media["seed_cl2044_pipe.jpg"], utc_now_iso(-3.0)),
                    ("dpr-2045-1", "issue-2045", d_day1, 1, "Municipal Debris Loader #2", "Contractor", 100,
                     "Cleared construction malba outside Civil Hospital Gate 2 and washed emergency bay.",
                     "Verified & closed by nearby public resident with 5-star rating and curb bollard suggestion.", None,
                     media["seed_cl2045_solved.jpg"], utc_now_iso(-52.0)),
                ]
                conn.executemany(
                    """
                    INSERT INTO daily_progress_reports (
                        id, master_issue_id, report_date, day_number, author_name, author_role,
                        progress_percent, work_completed, next_day_plan, blockers, photo_url, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    seed_logs,
                )

    def seed_demo_data_if_empty(self) -> None:
        """Populate realistic Exhibition 2 demo issues including #CL-2041 if database is empty."""
        from .geo_data import CONTRACTORS

        with self.connect() as conn:
            c_cnt = conn.execute("SELECT COUNT(*) FROM contractors").fetchone()[0]
            if c_cnt == 0:
                now = utc_now_iso()
                for c in CONTRACTORS:
                    conn.execute(
                        """
                        INSERT OR IGNORE INTO contractors (
                            id, name, code, specialty, ward_ids_json, created_by, active, created_at
                        ) VALUES (?, ?, ?, ?, ?, 'seed', 1, ?)
                        """,
                        (c["id"], c["name"], c["code"], c["specialty"], json.dumps(c["wards"]), now),
                    )
            count = conn.execute("SELECT COUNT(*) FROM master_issues").fetchone()[0]
            if count > 0:
                return

        # 1. Flagship Showcase Issue #CL-2041 (matches Research Report Section 2.2 & Slide 6!)
        cl2041_posts = [
            ("Instagram", "https://instagram.com/reel/C8pMetro42a", "@commuter_watch", "Knee-deep waterlogged pothole near Metro Pillar 42 on Sector 14 Main Rd — almost flipped my bike this morning!", 0.94, -46.0),
            ("Instagram", "https://instagram.com/p/C8pSec14b", "@sector14_residents", "Storm drain collapsed right outside Metro Pillar 42 junction. Buses splashing mud onto pedestrians.", 0.91, -44.0),
            ("X", "https://x.com/gurgaon_commute/status/1801201", "@gurgaon_commute", "Urgent @CityRoads_W14 Sector 14 Main Rd crater near Pillar 42 causing 25 min bottleneck #CivicAlert", 0.93, -41.0),
            ("Instagram", "https://instagram.com/reel/C8qDrn42c", "@daily_rider_ncr", "Two scooters skidded in the submerged pothole by Metro Pillar 42 today. Still zero barricades.", 0.89, -38.0),
            ("X", "https://x.com/rohit_sec14/status/1801299", "@rohit_sec14", "Waterlogging not clearing near Sector 14 Main Road Pillar 42 because storm drain grate caved in.", 0.90, -35.0),
            ("Instagram", "https://instagram.com/p/C8rFlood14d", "@walkable_city", "Collapsed drain edge near Sector 14 Main Rd feeder lane — hazardous for metro walkers.", 0.86, -32.0),
            ("Direct", None, "Ward Volunteer (PWA)", "Photo capture at Metro Pillar 42 crossing confirming 1.2m water-filled asphalt crater.", 0.95, -28.0),
            ("Instagram", "https://instagram.com/reel/C8sRain42e", "@riya_travels", "Morning office rush stuck outside Sector 14 Metro Feeder, deep pothole hidden under rainwater.", 0.88, -25.0),
            ("X", "https://x.com/safe_roads_in/status/1801410", "@safe_roads_in", "Pillar 42 pothole worsening every day. Needs pumping + asphalt hot-mix repair urgently.", 0.87, -22.0),
            ("Instagram", "https://instagram.com/p/C8tTraffic42f", "@rwa_sector14", "RWA placed 2 warning cones at Pillar 42 Sector 14 Main Rd while awaiting road crew.", 0.92, -19.0),
            ("Instagram", "https://instagram.com/reel/C8uCratersg", "@city_lens_ig", "Before-work reel from Sector 14 Main Rd: storm drain collapse eating half the left lane.", 0.85, -16.0),
            ("X", "https://x.com/ankit_blr_ncr/status/1801550", "@ankit_blr_ncr", "Still flooded at Pillar 42 Sector 14 Main Road. Hoping Ward 14 roads team reaches today.", 0.84, -14.0),
            ("Instagram", "https://instagram.com/p/C8vFixNow42h", "@civic_pulse14", "13th report on this Sector 14 Main Rd Pillar 42 pothole — emergency patching needed!", 0.90, -11.0),
            ("Instagram", "https://instagram.com/reel/C8wPillar42i", "@arjun_metro", "Huge pothole near Metro Pillar 42 flooding traffic again! Please route to authorities.", 0.91, -8.0),
        ]
        self._insert_seed_issue(
            issue_id="issue-2041",
            issue_code="#CL-2041",
            title="Waterlogged Pothole & Collapsed Storm Drain — Sector 14 Main Rd",
            summary="14 citizen social posts consolidated around Metro Pillar 42 showing a deep submerged road crater and caved-in storm drain obstructing the left lane.",
            category="Roads & Drainage",
            service_code="RD-POTHOLE-01",
            status="InProgress",
            severity_score=0.87,
            severity_label="Critical",
            lat=28.4595,
            lon=77.0266,
            landmark="Near Metro Pillar 42, Sector 14 Main Rd",
            ward_id="ward-14",
            near_poi="Sector 14 Metro Feeder Crossing (18m away)",
            ticket_ref="OPEN311-W14-8821",
            eta_hours=18,
            sla_offset_hours=22.0,
            posts=cl2041_posts,
            official_done=[True, True, True, False],
            community_done=[True, True, False, False],
            timeline=[
                ("Collected", "CivicLoop Ingestion Gateway", "System", "Captured initial Instagram Reel & stripped EXIF metadata.", -46.0, None),
                ("Clustered", "Lifecycle Clustering Engine", "System", "Merged 14 cross-platform social reports (9 IG, 4 X, 1 Direct) within 65m radius into canonical #CL-2041.", -28.0, None),
                ("ActionPlanReady", "CivicLoop Action Router", "System", "Matched Ward 14 polygon & built Dual-Track Action Plan for Municipal Roads & Drainage Dept.", -27.5, None),
                ("Dispatched", "CivicLoop Open311 Adapter", "System", "Submitted GeoReport ticket OPEN311-W14-8821 & dispatched official email brief (SLA: 48h).", -27.0, None),
                ("Acknowledged", "Er. Meera Nair (Ward 14 Executive Engineer)", "Authority", "Ticket acknowledged. Storm drain suction tanker + cold-mix crew scheduled after peak traffic.", -18.0, "Dry curing requires 4-hour pump drainage before asphalt compaction."),
                ("InProgress", "Ward 14 Road Repair Crew #B", "Authority", "Pumping unit deployed on-site; drain grate reinforcement underway (ETA completion: 18 hrs).", -4.0, "Traffic marshals holding left lane barriers until concrete collar sets."),
            ],
        )

        # 2. Equity Calibration Showcase Issue #CL-2042 (Ward 9 Underserved School — Escalated!)
        self._insert_seed_issue(
            issue_id="issue-2042",
            issue_code="#CL-2042",
            title="Overflowing Medical & Household Waste Mound Outside Govt School Gate",
            summary="Blocked waste collection point festering along Gandhi Nagar Canal Rd directly adjacent to Govt Sr. Sec. School entrance.",
            category="Sanitation & Solid Waste",
            service_code="SW-DUMP-02",
            status="Escalated",
            severity_score=0.84,
            severity_label="High",
            lat=28.4508,
            lon=77.0185,
            landmark="Gandhi Nagar Govt School Gate, Canal Rd",
            ward_id="ward-09",
            near_poi="Govt Sr. Sec. School (Gandhi Nagar) (12m away)",
            ticket_ref="OPEN311-W09-4410",
            eta_hours=None,
            sla_offset_hours=-10.0,  # SLA already breached -> Escalated!
            posts=[
                ("WhatsApp", None, "Parent Volunteer W09", "Garbage overflowing onto the school footpath on Canal Rd for 5 days, kids walking through leachate.", 0.90, -34.0),
                ("Instagram", "https://instagram.com/p/W09WasteAlert", "@gandhinagar_youth", "Ward 9 Canal Rd bin hasn't been cleared all week outside Govt School Gate.", 0.88, -29.0),
                ("X", "https://x.com/cleanward9/status/1802100", "@cleanward9", "Mosquito breeding & stench beside Govt Sr Sec School Ward 9. Equity priority needed!", 0.92, -26.0),
            ],
            official_done=[True, True, False, False],
            community_done=[True, True, False, False],
            timeline=[
                ("Collected", "CivicLoop Share Gateway", "System", "Received WhatsApp & Instagram report outside Gandhi Nagar Govt School.", -34.0, None),
                ("Clustered", "Lifecycle Clustering Engine", "System", "Grouped 3 citizen posts within 42m. Applied +38% Ward 9 Underserved Equity Calibration.", -26.0, None),
                ("ActionPlanReady", "CivicLoop Action Router", "System", "Assigned Municipal Solid Waste Directorate & GreenWard NGO.", -25.8, None),
                ("Dispatched", "CivicLoop Open311 Adapter", "System", "Dispatched urgent OPEN311-W09-4410 (24h SLA due to school gate proximity).", -25.5, None),
                ("Escalated", "CivicLoop SLA Watchdog", "System", "24h SLA expired without agency acknowledgement. Auto-escalated to Joint Commissioner & GreenWard NGO.", -1.5, None),
            ],
        )

        # 3. #CL-2043 Pending Verification (Waiting for Citizens to Confirm Fix!)
        self._insert_seed_issue(
            issue_id="issue-2043",
            issue_code="#CL-2043",
            title="Blackout Corridor: 7 Streetlights Out Along IFFCO Chowk Feeder",
            summary="120m industrial feeder walkway completely unlit at night near Udyog Vihar night bus stop, creating commuter safety hazard.",
            category="Streetlight & Power",
            service_code="SL-OUTAGE-04",
            status="PendingVerification",
            severity_score=0.78,
            severity_label="High",
            lat=28.4614,
            lon=77.0392,
            landmark="IFFCO Chowk Feeder / Udyog Vihar Edge",
            ward_id="ward-11",
            near_poi="IFFCO Chowk Night Bus Stop (22m away)",
            ticket_ref="OPEN311-W11-7704",
            eta_hours=0,
            sla_offset_hours=6.0,
            posts=[
                ("Reddit", "https://reddit.com/r/gurgaon/comments/w11dark", "u/nightshift_dev", "Walked past IFFCO feeder towards Udyog Vihar Phase 2 tonight — 7 LED poles dead in a row.", 0.89, -52.0),
                ("X", "https://x.com/women_safety_ncr/status/1800112", "@women_safety_ncr", "Pitch dark stretch near IFFCO Chowk Night Bus Stop. Needs immediate feeder breaker repair.", 0.93, -49.0),
                ("Instagram", "https://instagram.com/reel/C8DarkBusStop", "@commute_diary", "Night commuters using phone flashlights at Udyog Vihar feeder.", 0.87, -45.0),
                ("X", "https://x.com/w11_worker/status/1800540", "@w11_worker", "Same feeder timer box shorted since Tuesday near IFFCO bus bay.", 0.86, -40.0),
            ],
            official_done=[True, True, True, True],
            community_done=[True, True, True, False],
            timeline=[
                ("Collected", "CivicLoop Ingestion Gateway", "System", "Parsed Reddit & X posts highlighting pitch-dark feeder walkway.", -52.0, None),
                ("Clustered", "Lifecycle Clustering Engine", "System", "Consolidated 4 social reports along Udyog Vihar feeder corridor.", -40.0, None),
                ("ActionPlanReady", "CivicLoop Action Router", "System", "Routed to City Streetlight & Power DISCOM Safety Desk.", -39.5, None),
                ("Dispatched", "CivicLoop Open311 Adapter", "System", "Issued OPEN311-W11-7704 (36h SLA).", -39.0, None),
                ("Acknowledged", "DISCOM Maintenance Zone-E", "Authority", "Fault traced to tripped underground junction contactor near pole #114.", -30.0, "Replacement relay awaited from Sector 18 depot."),
                ("InProgress", "DISCOM Night Maintenance Van #4", "Authority", "Replacing feeder relay contactor and 3 damaged LED drivers.", -14.0, None),
                ("PendingVerification", "DISCOM Night Maintenance Van #4", "Authority", "All 7 LED poles energized & tested. Requesting nearby night commuters to crowd-verify lux restoration.", -2.0, "Relay housing sealed against moisture."),
            ],
        )

        # 4. #CL-2044 Burst Water Main (Acknowledged)
        self._insert_seed_issue(
            issue_id="issue-2044",
            issue_code="#CL-2044",
            title="Potable Water Main Rupture Flooding Sector 14 Market Approach",
            summary="Pressurized drinking water pipeline burst near Sector 14 Market Gate causing pavement erosion and low household tap pressure.",
            category="Water Supply & Sewage",
            service_code="WS-LEAK-03",
            status="Acknowledged",
            severity_score=0.83,
            severity_label="High",
            lat=28.4622,
            lon=77.0289,
            landmark="Sector 14 Market Gate / DAV School Rd",
            ward_id="ward-14",
            near_poi="DAV Public School Sector 14 (45m away)",
            ticket_ref="OPEN311-W14-8902",
            eta_hours=10,
            sla_offset_hours=14.0,
            posts=[
                ("X", "https://x.com/sec14_shopkeepers/status/1803321", "@sec14_shopkeepers", "Massive drinking water pipe burst at Sector 14 Market Gate near DAV School! Clean water gushing out.", 0.94, -15.0),
                ("Instagram", "https://instagram.com/reel/C8WaterBurst14", "@jal_watch", "Gallons of clean water wasted near Sector 14 Market Gate while colony taps run dry.", 0.91, -11.0),
            ],
            official_done=[True, True, False, False],
            community_done=[True, True, False, False],
            timeline=[
                ("Collected", "CivicLoop Share Gateway", "System", "Captured X report of burst water main at Sector 14 Market Gate.", -15.0, None),
                ("Clustered", "Lifecycle Clustering Engine", "System", "Grouped 2 overlapping reports within 30m.", -11.0, None),
                ("ActionPlanReady", "CivicLoop Action Router", "System", "Matched Metropolitan Water Supply & Sewage Board + JalMitra Alliance.", -10.8, None),
                ("Dispatched", "CivicLoop Open311 Adapter", "System", "Submitted OPEN311-W14-8902 (24h critical water loss SLA).", -10.5, None),
                ("Acknowledged", "Divisional Water Valve Control Room", "Authority", "Sub-valve isolation scheduled at 15:00 to avoid interrupting school hours; clamp team en route.", -3.0, "Two-hour supply shutoff required during collar weld."),
            ],
        )

        # 5. #CL-2045 Closed Loop Example (Resolved — demonstrates proof of complete CivicLoop!)
        self._insert_seed_issue(
            issue_id="issue-2045",
            issue_code="#CL-2045",
            title="Illegal Construction Rubble Blocking Ambulance Access — Civil Hospital Gate 2",
            summary="Unbarricaded excavation debris dumped along Civil Hospital Gate 2 sidewalk repaired and cleared after 6 citizen reports.",
            category="Construction & Encroachment",
            service_code="CS-DEBRIS-05",
            status="Resolved",
            severity_score=0.89,
            severity_label="Critical",
            lat=28.4516,
            lon=77.0314,
            landmark="District Civil Hospital Gate 2, Civil Lines",
            ward_id="ward-03",
            near_poi="District Civil Hospital Gate 2 (10m away)",
            ticket_ref="OPEN311-W03-3109",
            eta_hours=0,
            sla_offset_hours=12.0,
            posts=[
                ("X", "https://x.com/doc_civillines/status/1798801", "@doc_civillines", "Construction malba dumped right outside Civil Hospital Gate 2 delaying ambulance turns!", 0.96, -96.0),
                ("Instagram", "https://instagram.com/p/C8HospitalGate2", "@pedestrian_first", "Sidewalk blocked with concrete rubble at Civil Hospital Gate 2. Stretcher patients forced onto road.", 0.94, -92.0),
                ("Reddit", "https://reddit.com/r/ncr_civic/comments/hospital_debris", "u/med_volunteer", "6 residents photographed the illegal dump at Hospital Gate 2.", 0.90, -88.0),
            ],
            official_done=[True, True, True, True],
            community_done=[True, True, True, True],
            timeline=[
                ("Collected", "CivicLoop Ingestion Gateway", "System", "Captured hospital gate debris reports from X & Instagram.", -96.0, None),
                ("Clustered", "Lifecycle Clustering Engine", "System", "Grouped 3 verified reports at District Civil Hospital Gate 2.", -88.0, None),
                ("ActionPlanReady", "CivicLoop Action Router", "System", "Routed via BuildSafe Enforcement Cell + Pedestrian First Trust.", -87.5, None),
                ("Dispatched", "CivicLoop Open311 Adapter", "System", "Submitted priority ticket OPEN311-W03-3109.", -87.0, None),
                ("Acknowledged", "Town Planning Enforcement Squad", "Authority", "Contractor served 12h clearance notice and fine under Municipal Bye-laws.", -76.0, None),
                ("InProgress", "Municipal Debris Loader #2", "Authority", "Front-end loader clearing rubble and sweeping hospital emergency lane.", -64.0, None),
                ("PendingVerification", "Town Planning Enforcement Squad", "Authority", "Clearance completed; submitted after-repair gate photo for community check.", -56.0, None),
                ("Resolved", "2 Verified Nearby Residents (Hospital Staff)", "Citizen", "Confirmed full two-lane ambulance clearance & restored footpath at Civil Hospital Gate 2.", -52.0, None),
            ],
            verification_confirmations=2,
        )

    def _insert_seed_issue(
        self,
        issue_id: str,
        issue_code: str,
        title: str,
        summary: str,
        category: str,
        service_code: str,
        status: str,
        severity_score: float,
        severity_label: str,
        lat: float,
        lon: float,
        landmark: str,
        ward_id: str,
        near_poi: Optional[str],
        ticket_ref: str,
        eta_hours: Optional[int],
        sla_offset_hours: float,
        posts: list[tuple[str, Optional[str], str, str, float, float]],
        official_done: list[bool],
        community_done: list[bool],
        timeline: list[tuple[str, str, str, str, float, Optional[str]]],
        verification_confirmations: int = 0,
    ) -> None:
        ward = next((w for w in WARDS if w["id"] == ward_id), resolve_ward_for_point(lat, lon))
        org = find_organization(category, ward["id"])
        poi_bonus = 1.12 if near_poi else 1.0
        eq_mult = round(ward["equity_multiplier"] * poi_bonus, 2)
        eq_priority = round(min(1.0, severity_score * (0.78 + 0.22 * eq_mult)), 2)

        from .services.routing import build_dual_track_action_plan

        plan = build_dual_track_action_plan(
            issue_code=issue_code,
            title=title,
            category=category,
            ward_id=ward["id"],
            report_count=len(posts),
            near_poi=near_poi,
        )
        for idx, val in enumerate(official_done):
            if idx < len(plan["official_steps"]):
                plan["official_steps"][idx]["completed"] = val
        for idx, val in enumerate(community_done):
            if idx < len(plan["community_steps"]):
                plan["community_steps"][idx]["completed"] = val

        created_iso = utc_now_iso(posts[0][5])
        updated_iso = utc_now_iso(timeline[-1][4])
        sla_deadline = utc_now_iso(sla_offset_hours)

        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO master_issues (
                    id, issue_code, title, summary, category, service_code, status,
                    severity_score, severity_label, equity_multiplier, equity_calibrated_priority,
                    near_sensitive_poi, lat, lon, landmark, ward_id, ward_name, ticket_ref,
                    sla_hours, sla_deadline, eta_hours, report_count, verification_confirmations,
                    image_signature_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    issue_id, issue_code, title, summary, category, service_code, status,
                    severity_score, severity_label, eq_mult, eq_priority, near_poi,
                    lat, lon, landmark, ward["id"], ward["name"], ticket_ref,
                    org["sla_hours"], sla_deadline, eta_hours, len(posts),
                    verification_confirmations, None, created_iso, updated_iso,
                ),
            )

            conn.execute(
                """
                INSERT INTO action_plans (
                    master_issue_id, primary_org_id, primary_org_name, primary_org_handle,
                    official_email, escalation_org, civic_ngo, sla_hours,
                    official_steps_json, community_steps_json, dispatched_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    issue_id, org["id"], org["name"], org["official_handle"],
                    org["official_email"], org["escalation_org"], org["civic_ngo"],
                    org["sla_hours"], json.dumps(plan["official_steps"]),
                    json.dumps(plan["community_steps"]), utc_now_iso(posts[0][5] + 1.0),
                ),
            )

            for idx, (plat, url, author, cap, cred, hrs) in enumerate(posts):
                conn.execute(
                    """
                    INSERT INTO reports (
                        id, master_issue_id, platform, source_url, author_handle, caption,
                        image_url, privacy_summary, lat, lon, geo_source, credibility_score,
                        stance_signal, merge_similarity, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        f"{issue_id}-r-{idx+1}", issue_id, plat, url, author, cap,
                        None, "EXIF stripped · PII check passed", lat, lon,
                        "Geo-Knowledge Gazetteer + OSM Grid", cred,
                        "Corroborated location & incident details (+stance)",
                        0.91 if idx > 0 else 1.0, utc_now_iso(hrs),
                    ),
                )

            for idx, (st, actor, role, note, hrs, constraint) in enumerate(timeline):
                conn.execute(
                    """
                    INSERT INTO timeline_events (
                        id, master_issue_id, status, actor_name, actor_role,
                        note, constraint_disclosure, proof_image_url, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        f"{issue_id}-t-{idx+1}", issue_id, st, actor, role,
                        note, constraint, None, utc_now_iso(hrs),
                    ),
                )

            if status == "Resolved":
                conn.execute(
                    """
                    INSERT INTO verifications (
                        id, master_issue_id, verdict, verifier_name, comment,
                        rating, suggestion, within_geofence_meters, proof_image_url, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        f"{issue_id}-v-1", issue_id, "confirmed",
                        "Resident Physician (Gate 2)", "Confirmed ambulance bay completely cleared.",
                        5, "Install curb bollards along hospital gate so trucks cannot block emergency turns.",
                        18.0, None, updated_iso,
                    ),
                )

    def _hydrate_issue_row(self, conn: sqlite3.Connection, row: sqlite3.Row, include_children: bool = False) -> dict[str, Any]:
        issue = dict(row)
        sig_raw = issue.pop("image_signature_json", None)
        issue["image_signature"] = json.loads(sig_raw) if sig_raw else None

        ap_row = conn.execute(
            "SELECT * FROM action_plans WHERE master_issue_id = ?", (issue["id"],)
        ).fetchone()
        if ap_row:
            ap = dict(ap_row)
            ap["official_steps"] = json.loads(ap.pop("official_steps_json"))
            ap["community_steps"] = json.loads(ap.pop("community_steps_json"))
            issue["action_plan"] = ap

        plat_rows = conn.execute(
            "SELECT platform, COUNT(*) as cnt FROM reports WHERE master_issue_id = ? GROUP BY platform",
            (issue["id"],),
        ).fetchall()
        issue["platform_breakdown"] = {r["platform"]: r["cnt"] for r in plat_rows}

        latest_dpr = conn.execute(
            "SELECT progress_percent, report_date, work_completed FROM daily_progress_reports WHERE master_issue_id = ? ORDER BY report_date DESC, created_at DESC LIMIT 1",
            (issue["id"],),
        ).fetchone()
        issue["latest_progress_percent"] = int(latest_dpr["progress_percent"]) if latest_dpr else (100 if issue["status"] == "Resolved" else 20)
        issue["latest_daily_update"] = dict(latest_dpr) if latest_dpr else None

        if include_children:
            issue["reports"] = [
                dict(r)
                for r in conn.execute(
                    "SELECT * FROM reports WHERE master_issue_id = ? ORDER BY created_at DESC",
                    (issue["id"],),
                ).fetchall()
            ]
            issue["timeline"] = [
                dict(t)
                for t in conn.execute(
                    "SELECT * FROM timeline_events WHERE master_issue_id = ? ORDER BY created_at ASC",
                    (issue["id"],),
                ).fetchall()
            ]
            issue["verifications"] = [
                dict(v)
                for v in conn.execute(
                    "SELECT * FROM verifications WHERE master_issue_id = ? ORDER BY created_at DESC",
                    (issue["id"],),
                ).fetchall()
            ]
            issue["daily_progress"] = [
                dict(d)
                for d in conn.execute(
                    "SELECT * FROM daily_progress_reports WHERE master_issue_id = ? ORDER BY report_date DESC, day_number DESC, created_at DESC",
                    (issue["id"],),
                ).fetchall()
            ]
        return issue

    def list_issues(self, status: Optional[str] = None, ward_id: Optional[str] = None, q: Optional[str] = None) -> list[dict[str, Any]]:
        query = "SELECT * FROM master_issues WHERE 1=1"
        params: list[Any] = []
        if status and status != "All":
            query += " AND status = ?"
            params.append(status)
        if ward_id and ward_id != "All":
            query += " AND ward_id = ?"
            params.append(ward_id)
        if q:
            query += " AND (LOWER(title) LIKE ? OR LOWER(landmark) LIKE ? OR LOWER(issue_code) LIKE ? OR LOWER(category) LIKE ?)"
            pat = f"%{q.lower()}%"
            params.extend([pat, pat, pat, pat])
        query += " ORDER BY equity_calibrated_priority DESC, updated_at DESC"
        with self.connect() as conn:
            rows = conn.execute(query, params).fetchall()
            return [self._hydrate_issue_row(conn, r, include_children=False) for r in rows]

    def list_issues_for_clustering(self) -> list[dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute("SELECT * FROM master_issues").fetchall()
            out = []
            for row in rows:
                d = dict(row)
                sig_raw = d.pop("image_signature_json", None)
                d["image_signature"] = json.loads(sig_raw) if sig_raw else None
                out.append(d)
            return out

    def get_issue(self, issue_id_or_code: str) -> Optional[dict[str, Any]]:
        clean = issue_id_or_code.strip()
        code_variant = clean if clean.startswith("#") else f"#{clean}"
        with self.connect() as conn:
            row = conn.execute(
                "SELECT * FROM master_issues WHERE id = ? OR UPPER(issue_code) = UPPER(?) OR UPPER(issue_code) = UPPER(?)",
                (clean, clean, code_variant),
            ).fetchone()
            if not row:
                return None
            return self._hydrate_issue_row(conn, row, include_children=True)

    def next_issue_code(self, conn: sqlite3.Connection) -> str:
        rows = conn.execute("SELECT issue_code FROM master_issues").fetchall()
        nums = []
        for r in rows:
            parts = str(r["issue_code"]).split("-")
            if parts and parts[-1].isdigit():
                nums.append(int(parts[-1]))
        fallback_start = 2046 if self.seed_demo else 1001
        nxt = (max(nums) + 1) if nums else fallback_start
        return f"#CL-{nxt}"

    def add_report_to_existing_issue(
        self,
        issue_id: str,
        report_data: dict[str, Any],
        new_sig: Optional[list[float]] = None,
    ) -> dict[str, Any]:
        now = utc_now_iso()
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO reports (
                    id, master_issue_id, platform, source_url, author_handle, caption,
                    image_url, privacy_summary, lat, lon, geo_source, credibility_score,
                    stance_signal, merge_similarity, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    f"rep-{uuid.uuid4().hex[:8]}", issue_id, report_data["platform"],
                    report_data.get("source_url"), report_data["author_handle"],
                    report_data["caption"], report_data.get("image_url"),
                    report_data.get("privacy_summary"), report_data["lat"], report_data["lon"],
                    report_data["geo_source"], report_data["credibility_score"],
                    report_data["stance_signal"], report_data["merge_similarity"], now,
                ),
            )
            row = conn.execute("SELECT report_count, severity_score, equity_calibrated_priority, image_signature_json FROM master_issues WHERE id = ?", (issue_id,)).fetchone()
            new_count = int(row["report_count"]) + 1
            sig_to_store = row["image_signature_json"] or (json.dumps(new_sig) if new_sig else None)
            new_priority = round(min(1.0, float(row["equity_calibrated_priority"]) + 0.01), 2)
            conn.execute(
                "UPDATE master_issues SET report_count = ?, equity_calibrated_priority = ?, image_signature_json = ?, updated_at = ? WHERE id = ?",
                (new_count, new_priority, sig_to_store, now, issue_id),
            )
            # Update consolidated evidence label in action plan step 0
            ap_row = conn.execute("SELECT official_steps_json, issue_code FROM action_plans JOIN master_issues ON id = master_issue_id WHERE master_issue_id = ?", (issue_id,)).fetchone()
            if ap_row:
                steps = json.loads(ap_row["official_steps_json"])
                if steps:
                    steps[0]["label"] = f"Consolidate {new_count} social report(s) into geo-verified evidence dossier for {ap_row['issue_code']}."
                conn.execute("UPDATE action_plans SET official_steps_json = ? WHERE master_issue_id = ?", (json.dumps(steps), issue_id))

            conn.execute(
                """
                INSERT INTO timeline_events (
                    id, master_issue_id, status, actor_name, actor_role, note, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    f"ev-{uuid.uuid4().hex[:8]}", issue_id, "Clustered",
                    "Lifecycle Clustering Engine", "System",
                    f"Merged new {report_data['platform']} report by {report_data['author_handle']} (Match score {report_data['merge_similarity']:.2f}); total grouped reports: {new_count}.",
                    now,
                ),
            )
        return self.get_issue(issue_id)  # type: ignore[return-value]

    def create_new_master_issue(
        self,
        issue_payload: dict[str, Any],
        report_data: dict[str, Any],
        action_plan: dict[str, Any],
        image_sig: Optional[list[float]] = None,
    ) -> dict[str, Any]:
        now = utc_now_iso()
        issue_id = f"issue-{uuid.uuid4().hex[:8]}"
        org = action_plan["org"]
        with self.connect() as conn:
            code = self.next_issue_code(conn)
            ward = resolve_ward_for_point(issue_payload["lat"], issue_payload["lon"])
            ticket_ref = f"OPEN311-{ward['code']}-{code.split('-')[-1]}"
            assigned_contr = default_contractor_for_category(issue_payload["category"]) if self.seed_demo else None
            conn.execute(
                """
                INSERT INTO master_issues (
                    id, issue_code, title, summary, category, service_code, status,
                    severity_score, severity_label, equity_multiplier, equity_calibrated_priority,
                    near_sensitive_poi, lat, lon, landmark, ward_id, ward_name, ticket_ref,
                    assigned_contractor, sla_hours, sla_deadline, eta_hours, report_count, verification_confirmations,
                    image_signature_json, created_at, updated_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    issue_id, code, issue_payload["title"], issue_payload["summary"],
                    issue_payload["category"], issue_payload["service_code"], "ActionPlanReady",
                    issue_payload["severity_score"], issue_payload["severity_label"],
                    issue_payload["equity_multiplier"], issue_payload["equity_calibrated_priority"],
                    issue_payload.get("near_sensitive_poi"), issue_payload["lat"], issue_payload["lon"],
                    issue_payload["landmark"], issue_payload["ward_id"], issue_payload["ward_name"],
                    ticket_ref, assigned_contr,
                    action_plan["sla_hours"], None, None, 1, 0,
                    json.dumps(image_sig) if image_sig else None, now, now,
                ),
            )
            # Re-stamp official step 0 with assigned issue code
            if action_plan["official_steps"]:
                action_plan["official_steps"][0]["label"] = (
                    f"Consolidate 1 social report(s) into geo-verified evidence dossier for {code}."
                )
            conn.execute(
                """
                INSERT INTO action_plans (
                    master_issue_id, primary_org_id, primary_org_name, primary_org_handle,
                    official_email, escalation_org, civic_ngo, sla_hours,
                    official_steps_json, community_steps_json, dispatched_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    issue_id, org["id"], org["name"], org["official_handle"],
                    org["official_email"], org["escalation_org"], org["civic_ngo"],
                    action_plan["sla_hours"], json.dumps(action_plan["official_steps"]),
                    json.dumps(action_plan["community_steps"]), None,
                ),
            )
            conn.execute(
                """
                INSERT INTO reports (
                    id, master_issue_id, platform, source_url, author_handle, caption,
                    image_url, privacy_summary, lat, lon, geo_source, credibility_score,
                    stance_signal, merge_similarity, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    f"rep-{uuid.uuid4().hex[:8]}", issue_id, report_data["platform"],
                    report_data.get("source_url"), report_data["author_handle"],
                    report_data["caption"], report_data.get("image_url"),
                    report_data.get("privacy_summary"), report_data["lat"], report_data["lon"],
                    report_data["geo_source"], report_data["credibility_score"],
                    report_data["stance_signal"], 1.0, now,
                ),
            )
            for st, actor, note in [
                ("Collected", "CivicLoop Share Gateway", f"Ingested {report_data['platform']} post; {report_data.get('privacy_summary', 'privacy verified')}."),
                ("Clustered", "Lifecycle Clustering Engine", f"No existing match above threshold; initialized canonical Master Issue {code}."),
                ("ActionPlanReady", "CivicLoop Action Router", f"Matched {issue_payload['ward_name']} GIS boundary & generated 2-Track Action Plan for {org['name']}."),
            ]:
                conn.execute(
                    """
                    INSERT INTO timeline_events (
                        id, master_issue_id, status, actor_name, actor_role, note, created_at
                    ) VALUES (?, ?, ?, ?, ?, ?, ?)
                    """,
                    (f"ev-{uuid.uuid4().hex[:8]}", issue_id, st, actor, "System", note, now),
                )
        return self.get_issue(issue_id)  # type: ignore[return-value]

    def update_checklist_step(self, issue_id: str, track: str, step_index: int, completed: bool) -> dict[str, Any]:
        col = "official_steps_json" if track == "official" else "community_steps_json"
        with self.connect() as conn:
            row = conn.execute(f"SELECT {col} FROM action_plans WHERE master_issue_id = ?", (issue_id,)).fetchone()
            if not row:
                raise KeyError("Action plan not found")
            steps = json.loads(row[col])
            if step_index < 0 or step_index >= len(steps):
                raise IndexError("Checklist step index out of range")
            steps[step_index]["completed"] = completed
            conn.execute(f"UPDATE action_plans SET {col} = ? WHERE master_issue_id = ?", (json.dumps(steps), issue_id))
        return self.get_issue(issue_id)  # type: ignore[return-value]

    def record_transition(
        self,
        issue_id: str,
        target_status: str,
        actor_name: str,
        actor_role: str,
        note: str,
        constraint_disclosure: Optional[str] = None,
        proof_image_url: Optional[str] = None,
        sla_deadline: Optional[str] = None,
        eta_hours: Optional[int] = None,
        verification_delta: int = 0,
    ) -> dict[str, Any]:
        now = utc_now_iso()
        with self.connect() as conn:
            row = conn.execute("SELECT verification_confirmations, eta_hours, sla_deadline FROM master_issues WHERE id = ?", (issue_id,)).fetchone()
            if not row:
                raise KeyError("Master issue not found")
            next_verif = max(0, int(row["verification_confirmations"]) + verification_delta)
            next_sla = sla_deadline if sla_deadline is not None else row["sla_deadline"]
            next_eta = eta_hours if eta_hours is not None else row["eta_hours"]

            conn.execute(
                """
                UPDATE master_issues
                SET status = ?, updated_at = ?, sla_deadline = ?, eta_hours = ?, verification_confirmations = ?
                WHERE id = ?
                """,
                (target_status, now, next_sla, next_eta, next_verif, issue_id),
            )

            # Automatically advance official checklist milestones as states progress
            ap_row = conn.execute("SELECT official_steps_json, dispatched_at FROM action_plans WHERE master_issue_id = ?", (issue_id,)).fetchone()
            if ap_row:
                steps = json.loads(ap_row["official_steps_json"])
                dispatched_at = ap_row["dispatched_at"]
                if target_status == "Dispatched" and len(steps) > 1:
                    steps[1]["completed"] = True
                    dispatched_at = dispatched_at or now
                elif target_status in ("Acknowledged", "InProgress") and len(steps) > 2:
                    steps[1]["completed"] = True
                    steps[2]["completed"] = True
                elif target_status in ("PendingVerification", "Resolved") and len(steps) > 3:
                    for s in steps:
                        s["completed"] = True
                conn.execute(
                    "UPDATE action_plans SET official_steps_json = ?, dispatched_at = ? WHERE master_issue_id = ?",
                    (json.dumps(steps), dispatched_at, issue_id),
                )

            conn.execute(
                """
                INSERT INTO timeline_events (
                    id, master_issue_id, status, actor_name, actor_role,
                    note, constraint_disclosure, proof_image_url, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    f"ev-{uuid.uuid4().hex[:8]}", issue_id, target_status,
                    actor_name, actor_role, note, constraint_disclosure, proof_image_url, now,
                ),
            )
        return self.get_issue(issue_id)  # type: ignore[return-value]

    def add_verification(
        self,
        issue_id: str,
        verdict: str,
        verifier_name: str,
        comment: str,
        within_geofence_meters: float,
        proof_image_url: Optional[str] = None,
        rating: Optional[int] = None,
        suggestion: Optional[str] = None,
    ) -> None:
        with self.connect() as conn:
            conn.execute(
                """
                INSERT INTO verifications (
                    id, master_issue_id, verdict, verifier_name, comment,
                    rating, suggestion, within_geofence_meters, proof_image_url, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    f"ver-{uuid.uuid4().hex[:8]}", issue_id, verdict, verifier_name,
                    comment, rating, suggestion, within_geofence_meters, proof_image_url, utc_now_iso(),
                ),
            )

    def add_daily_progress(
        self,
        issue_id: str,
        progress_percent: int,
        work_completed: str,
        next_day_plan: str,
        author_name: str,
        author_role: str,
        blockers: Optional[str] = None,
        photo_url: Optional[str] = None,
        report_date: Optional[str] = None,
    ) -> dict[str, Any]:
        date_val = report_date or datetime.now(timezone.utc).date().isoformat()
        now = utc_now_iso()
        with self.connect() as conn:
            cnt = conn.execute(
                "SELECT COUNT(*) FROM daily_progress_reports WHERE master_issue_id = ?",
                (issue_id,),
            ).fetchone()[0]
            day_num = int(cnt) + 1
            conn.execute(
                """
                INSERT INTO daily_progress_reports (
                    id, master_issue_id, report_date, day_number, author_name, author_role,
                    progress_percent, work_completed, next_day_plan, blockers, photo_url, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    f"dpr-{uuid.uuid4().hex[:8]}", issue_id, date_val, day_num,
                    author_name, author_role, progress_percent, work_completed,
                    next_day_plan, blockers, photo_url, now,
                ),
            )
            conn.execute("UPDATE master_issues SET updated_at = ? WHERE id = ?", (now, issue_id))
        return self.get_issue(issue_id)  # type: ignore[return-value]

    def list_all_daily_progress(self, report_date: Optional[str] = None) -> list[dict[str, Any]]:
        query = """
            SELECT d.*, m.issue_code, m.title AS issue_title, m.status AS issue_status,
                   m.ward_name, m.landmark
            FROM daily_progress_reports d
            JOIN master_issues m ON m.id = d.master_issue_id
            WHERE 1=1
        """
        params: list[Any] = []
        if report_date:
            query += " AND d.report_date = ?"
            params.append(report_date)
        query += " ORDER BY d.report_date DESC, d.created_at DESC"
        with self.connect() as conn:
            return [dict(r) for r in conn.execute(query, params).fetchall()]

    def assign_contractor(
        self,
        issue_id: str,
        contractor_name: str,
        actor_name: str,
        sla_hours: Optional[int] = None,
        note: Optional[str] = None,
    ) -> dict[str, Any]:
        now = utc_now_iso()
        with self.connect() as conn:
            row = conn.execute("SELECT sla_hours, sla_deadline FROM master_issues WHERE id = ?", (issue_id,)).fetchone()
            if not row:
                raise KeyError("Master Issue not found")
            next_sla = sla_hours if sla_hours is not None else int(row["sla_hours"])
            conn.execute(
                "UPDATE master_issues SET assigned_contractor = ?, sla_hours = ?, updated_at = ? WHERE id = ?",
                (contractor_name, next_sla, now, issue_id),
            )
            conn.execute(
                "UPDATE action_plans SET sla_hours = ? WHERE master_issue_id = ?",
                (next_sla, issue_id),
            )
            msg = f"Assigned contractor '{contractor_name}' (SLA: {next_sla}h)."
            if note:
                msg = f"{msg} {note}"
            conn.execute(
                """
                INSERT INTO timeline_events (
                    id, master_issue_id, status, actor_name, actor_role, note, created_at
                ) VALUES (?, ?, (SELECT status FROM master_issues WHERE id = ?), ?, 'Municipal Corporator', ?, ?)
                """,
                (f"ev-{uuid.uuid4().hex[:8]}", issue_id, issue_id, actor_name, msg, now),
            )
        return self.get_issue(issue_id)  # type: ignore[return-value]

    @staticmethod
    def _profile_key(role: str, display_name: str) -> str:
        return f"{role.strip().lower()}::{display_name.strip().lower()}"

    def upsert_user_profile(
        self,
        role: str,
        display_name: str,
        department_or_ward: Optional[str] = None,
        keep_private: Optional[bool] = None,
    ) -> dict[str, Any]:
        key = self._profile_key(role, display_name)
        now = utc_now_iso()
        with self.connect() as conn:
            existing = conn.execute("SELECT * FROM user_profiles WHERE profile_key = ?", (key,)).fetchone()
            if not existing:
                conn.execute(
                    """
                    INSERT INTO user_profiles (
                        profile_key, role, display_name, department_or_ward, keep_private, updated_at
                    ) VALUES (?, ?, ?, ?, ?, ?)
                    """,
                    (
                        key, role, display_name.strip(), (department_or_ward or "").strip(),
                        1 if keep_private else 0, now,
                    ),
                )
            else:
                conn.execute(
                    """
                    UPDATE user_profiles
                    SET department_or_ward = COALESCE(NULLIF(?, ''), department_or_ward),
                        keep_private = COALESCE(?, keep_private),
                        updated_at = ?
                    WHERE profile_key = ?
                    """,
                    (
                        (department_or_ward or "").strip(),
                        (1 if keep_private else 0) if keep_private is not None else None,
                        now,
                        key,
                    ),
                )
            row = conn.execute("SELECT * FROM user_profiles WHERE profile_key = ?", (key,)).fetchone()
            return self._normalize_profile_row(dict(row))

    def get_user_profile(self, role: str, display_name: str) -> Optional[dict[str, Any]]:
        key = self._profile_key(role, display_name)
        with self.connect() as conn:
            row = conn.execute("SELECT * FROM user_profiles WHERE profile_key = ?", (key,)).fetchone()
            return self._normalize_profile_row(dict(row)) if row else None

    def update_user_profile(self, role: str, display_name: str, updates: dict[str, Any]) -> dict[str, Any]:
        self.upsert_user_profile(role, display_name)
        key = self._profile_key(role, display_name)
        now = utc_now_iso()
        allowed = {
            "phone", "email", "home_ward", "bio", "keep_private",
            "theme_mode", "default_exif_strip", "default_face_blur", "use_ollama_ai",
        }
        sets: list[str] = ["updated_at = ?"]
        params: list[Any] = [now]
        for field in allowed:
            if field in updates and updates[field] is not None:
                val = updates[field]
                if isinstance(val, bool):
                    val = 1 if val else 0
                sets.append(f"{field} = ?")
                params.append(val)
        params.append(key)
        with self.connect() as conn:
            conn.execute(f"UPDATE user_profiles SET {', '.join(sets)} WHERE profile_key = ?", params)
            row = conn.execute("SELECT * FROM user_profiles WHERE profile_key = ?", (key,)).fetchone()
            return self._normalize_profile_row(dict(row))

    @staticmethod
    def _normalize_profile_row(row: dict[str, Any]) -> dict[str, Any]:
        for bcol in ("keep_private", "default_exif_strip", "default_face_blur", "use_ollama_ai"):
            row[bcol] = bool(row.get(bcol, 0))
        return row

    def register_contractor(
        self,
        name: str,
        specialty: str = "Roads & Drainage",
        code: Optional[str] = None,
        ward_ids: Optional[list[str]] = None,
        contact_phone: str = "",
        contact_email: str = "",
        created_by: str = "corporator",
    ) -> dict[str, Any]:
        clean_name = name.strip()
        clean_code = (code or "").strip() or f"CONTR-{uuid.uuid4().hex[:5].upper()}"
        wards_list = ward_ids if ward_ids else ["ward-14"]
        now = utc_now_iso()
        with self.connect() as conn:
            existing = conn.execute(
                "SELECT * FROM contractors WHERE LOWER(name) = LOWER(?) OR LOWER(code) = LOWER(?)",
                (clean_name, clean_code),
            ).fetchone()
            if existing:
                d = dict(existing)
                d["ward_ids"] = json.loads(d.pop("ward_ids_json", "[]") or "[]")
                d["display_label"] = f"{d['name']} ({d['code']})"
                return d
            cid = f"contr-{uuid.uuid4().hex[:8]}"
            conn.execute(
                """
                INSERT INTO contractors (
                    id, name, code, specialty, ward_ids_json, contact_phone, contact_email, created_by, active, created_at
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 1, ?)
                """,
                (
                    cid, clean_name, clean_code, specialty.strip(),
                    json.dumps(wards_list), contact_phone.strip(), contact_email.strip(),
                    created_by.strip(), now,
                ),
            )
            row = conn.execute("SELECT * FROM contractors WHERE id = ?", (cid,)).fetchone()
            d = dict(row)
            d["ward_ids"] = json.loads(d.pop("ward_ids_json", "[]") or "[]")
            d["display_label"] = f"{d['name']} ({d['code']})"
            return d

    def list_contractors_with_work(self) -> list[dict[str, Any]]:
        with self.connect() as conn:
            rows = conn.execute("SELECT * FROM contractors WHERE active = 1 ORDER BY created_at DESC").fetchall()
            issues = conn.execute(
                "SELECT id, issue_code, title, status, ward_id, ward_name, category, severity_label, assigned_contractor, updated_at FROM master_issues ORDER BY updated_at DESC"
            ).fetchall()
        issue_dicts = [dict(r) for r in issues]
        out: list[dict[str, Any]] = []
        seen_labels: set[str] = set()
        for r in rows:
            d = dict(r)
            d["ward_ids"] = json.loads(d.pop("ward_ids_json", "[]") or "[]")
            label = f"{d['name']} ({d['code']})"
            d["display_label"] = label
            matched = [
                iss for iss in issue_dicts
                if iss.get("assigned_contractor") and (
                    d["name"].lower() in iss["assigned_contractor"].lower()
                    or d["code"].lower() in iss["assigned_contractor"].lower()
                )
            ]
            d["assigned_issues"] = matched
            d["total_assigned"] = len(matched)
            d["active_count"] = sum(1 for i in matched if i["status"] != "Resolved")
            d["resolved_count"] = sum(1 for i in matched if i["status"] == "Resolved")
            out.append(d)
            seen_labels.add(d["name"].lower())
        return out
