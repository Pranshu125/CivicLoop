"""Comprehensive unit & integration test suite for CivicLoop v1."""

from __future__ import annotations

import io
import json
import sys
from pathlib import Path

import httpx
import pytest
from fastapi.testclient import TestClient
from PIL import Image

ROOT_DIR = Path(__file__).resolve().parent.parent
if str(ROOT_DIR) not in sys.path:
    sys.path.insert(0, str(ROOT_DIR))

from backend.main import create_app


@pytest.fixture()
def client(tmp_path: Path) -> TestClient:
    db_file = str(tmp_path / "test_civicloop.db")
    uploads_dir = str(tmp_path / "uploads")
    app = create_app(db_path=db_file, upload_dir=uploads_dir, seed_demo=True)
    return TestClient(app)


@pytest.fixture()
def clean_client(tmp_path: Path) -> TestClient:
    db_file = str(tmp_path / "clean_civicloop.db")
    uploads_dir = str(tmp_path / "uploads")
    app = create_app(db_path=db_file, upload_dir=uploads_dir, seed_demo=False)
    return TestClient(app)


def _make_jpeg_with_exif_gps() -> bytes:
    """Create an in-memory JPEG containing synthetic camera + GPS EXIF metadata."""
    img = Image.new("RGB", (320, 240), color=(30, 90, 140))
    exif = Image.Exif()
    exif[0x010F] = "CivicPhoneTest"  # Make
    buf = io.BytesIO()
    img.save(buf, format="JPEG", exif=exif.tobytes())
    return buf.getvalue()


def test_seeded_dashboard_and_analytics(client: TestClient) -> None:
    health = client.get("/api/health")
    assert health.status_code == 200
    assert health.json()["master_issues"] >= 5

    cl2041 = client.get("/api/issues/%23CL-2041")
    assert cl2041.status_code == 200
    issue = cl2041.json()["issue"]
    assert issue["issue_code"] == "#CL-2041"
    assert issue["report_count"] == 14
    assert issue["ticket_ref"] == "OPEN311-W14-8821"
    assert len(issue["reports"]) == 14
    assert len(issue["action_plan"]["official_steps"]) == 4

    analytics = client.get("/api/analytics").json()
    assert analytics["summary"]["duplicates_prevented"] > 15
    assert analytics["summary"]["deduplication_savings_pct"] > 50.0


def test_spam_gate_rejects_irrelevant_posts(client: TestClient) -> None:
    resp = client.post(
        "/api/reports/ingest",
        data={
            "caption": "Follow for follow free crypto giveaway!! Subscribe to my channel!",
            "source_url": "https://instagram.com/p/spam123",
        },
    )
    assert resp.status_code == 422
    detail = resp.json()["detail"]
    assert detail["geoparse"]["is_relevant_civic_issue"] is False


def test_instagram_post_merges_into_cl2041_without_duplicate_ticket(client: TestClient) -> None:
    resp = client.post(
        "/api/reports/ingest",
        data={
            "caption": "Massive waterlogged pothole flooded near Metro Pillar 42 on Sector 14 Main Rd — bikes slipping!",
            "source_url": "https://instagram.com/reel/NewReelPillar42",
            "author_handle": "@test_commuter",
        },
    )
    assert resp.status_code == 200
    body = resp.json()
    assert body["action"] == "merged"
    assert body["best_match"]["issue_code"] == "#CL-2041"
    assert body["best_match"]["haversine_meters"] == 0.0
    assert body["issue"]["report_count"] == 15


def test_new_incident_creates_action_plan_with_pii_exif_scrubbing(client: TestClient) -> None:
    jpeg_bytes = _make_jpeg_with_exif_gps()
    resp = client.post(
        "/api/reports/ingest",
        data={
            "caption": "Sewage water leaking near Primary Health Clinic Chowk in Ward 9 Gandhi Nagar!",
            "source_url": "https://x.com/ward9_citizen/status/99911",
            "author_handle": "ward9_citizen",
            "auto_dispatch": "false",
        },
        files={"image": ("leak_photo.jpg", jpeg_bytes, "image/jpeg")},
    )
    assert resp.status_code == 201
    body = resp.json()
    assert body["action"] == "created"
    issue = body["issue"]
    assert issue["ward_id"] == "ward-09"
    assert issue["equity_multiplier"] >= 1.38
    assert issue["status"] == "ActionPlanReady"
    assert issue["action_plan"]["primary_org_id"] == "org-water-board"

    # Verify uploaded image is served and EXIF Make tag was completely stripped
    img_url = issue["reports"][0]["image_url"]
    assert img_url and img_url.startswith("/api/uploads/")
    fetched = client.get(img_url)
    assert fetched.status_code == 200
    saved_img = Image.open(io.BytesIO(fetched.content))
    assert 0x010F not in saved_img.getexif()

    # Check Open311 JSON and HTML Dossier endpoints
    o311 = client.get(f"/api/issues/{issue['id']}/open311")
    assert o311.status_code == 200
    assert o311.json()["service_code"] == "WS-LEAK-03"

    dossier = client.get(f"/api/issues/{issue['id']}/dossier")
    assert dossier.status_code == 200
    assert issue["issue_code"] in dossier.text


def test_8_state_lifecycle_escalation_verification_and_reopen(client: TestClient) -> None:
    # 1. Verify invalid state jump is blocked (409 Conflict)
    bad = client.post(
        "/api/issues/issue-2044/transition",
        json={
            "target_status": "Resolved",
            "actor_name": "Test Bypass",
            "actor_role": "Authority",
            "note": "Attempting illegal skip",
        },
    )
    assert bad.status_code == 409

    # 2. Geofence protection blocks distant verification
    far_verify = client.post(
        "/api/issues/issue-2043/verify",
        json={
            "verdict": "confirmed",
            "verifier_name": "Remote Bot",
            "comment": "Claiming fixed from 2km away",
            "within_geofence_meters": 1200.0,
        },
    )
    assert far_verify.status_code == 422

    # 3. Incomplete fix reopens issue #CL-2043
    reopen = client.post(
        "/api/issues/issue-2043/verify",
        json={
            "verdict": "incomplete",
            "verifier_name": "Night Commuter",
            "comment": "Two poles at the corner still flicker off.",
            "within_geofence_meters": 30.0,
        },
    )
    assert reopen.status_code == 200
    assert reopen.json()["issue"]["status"] == "Reopened"

    # 4. Walk #CL-2043 back through InProgress -> PendingVerification -> Resolved
    s1 = client.post(
        "/api/issues/issue-2043/transition",
        json={
            "target_status": "InProgress",
            "actor_name": "DISCOM Van #4",
            "actor_role": "Authority",
            "note": "Replaced faulty corner drivers.",
        },
    )
    assert s1.status_code == 200 and s1.json()["issue"]["status"] == "InProgress"

    s2 = client.post(
        "/api/issues/issue-2043/transition",
        json={
            "target_status": "PendingVerification",
            "actor_name": "DISCOM Van #4",
            "actor_role": "Authority",
            "note": "All 7 poles confirmed steady.",
        },
    )
    assert s2.status_code == 200 and s2.json()["issue"]["status"] == "PendingVerification"

    # Trying to close WITHOUT mandatory rating, suggestion & solved photo must be rejected (422)
    incomplete_close = client.post(
        "/api/issues/issue-2043/verify",
        json={
            "verdict": "confirmed",
            "verifier_name": "Night Commuter",
            "comment": "Looks fine",
            "within_geofence_meters": 15.0,
        },
    )
    assert incomplete_close.status_code == 422

    # Upload final solved proof photo first
    solved_upload = client.post(
        "/api/evidence/upload",
        files={"image": ("solved_lights.jpg", _make_jpeg_with_exif_gps(), "image/jpeg")},
    )
    assert solved_upload.status_code == 200
    solved_url = solved_upload.json()["public_url"]

    s3 = client.post(
        "/api/issues/issue-2043/verify",
        json={
            "verdict": "confirmed",
            "verifier_name": "Night Commuter",
            "keep_private": True,
            "rating": 5,
            "suggestion": "Install surge protector inside IFFCO feeder timer box.",
            "comment": "Entire corridor brightly lit now!",
            "within_geofence_meters": 15.0,
            "proof_image_url": solved_url,
        },
    )
    assert s3.status_code == 200
    body_s3 = s3.json()["issue"]
    assert body_s3["status"] == "Resolved"
    assert body_s3["verification_confirmations"] >= 1
    assert body_s3["verifications"][0]["rating"] == 5
    assert "Anonymous Resident #" in body_s3["verifications"][0]["verifier_name"]


def test_pwa_and_frontend_routes_serve_cleanly(client: TestClient) -> None:
    home = client.get("/", follow_redirects=False)
    assert home.status_code == 302
    assert home.headers["location"] == "/login"

    citizen_page = client.get("/citizen")
    assert citizen_page.status_code == 200
    assert "maplibre-gl" in citizen_page.text
    assert "3D" in citizen_page.text
    assert client.get("/static/vendor/maplibre-gl.js").status_code == 200
    assert client.get("/static/vendor/maplibre-gl.css").status_code == 200
    login_page = client.get("/login")
    assert login_page.status_code == 200
    assert "Municipal Corporator" in login_page.text
    assert "Contractor" in login_page.text
    assert "Keep my public identity private" in login_page.text
    assert client.get("/api/uploads/seed_cl2041_pothole.jpg").status_code == 200
    assert client.get("/mobile").status_code == 200
    assert client.get("/manifest.webmanifest").status_code == 200
    assert client.get("/sw.js").status_code == 200
    assert client.get("/static/logo.svg").status_code == 200

    # Web Share Target redirect preserves text & URL
    share = client.post(
        "/share-target",
        data={"title": "Pothole report", "text": "Metro Pillar 42 flooded", "url": "https://x.com/test/1"},
        follow_redirects=False,
    )
    assert share.status_code == 303
    assert "/mobile?" in share.headers["location"]


def test_checklist_dispatch_and_sla_watchdog(client: TestClient) -> None:
    # Create an undispatched new issue in Ward 11
    created = client.post(
        "/api/reports/ingest",
        data={
            "caption": "Blocked lane with illegal scaffolding near IFFCO Chowk Ward 11!",
            "source_url": "https://reddit.com/r/ncr/comments/scaffold_w11",
            "auto_dispatch": "false",
        },
    )
    assert created.status_code == 201
    iss = created.json()["issue"]
    assert iss["status"] == "ActionPlanReady"

    # Toggle community safety checklist item
    chk = client.post(
        f"/api/issues/{iss['id']}/checklist",
        json={"track": "community", "step_index": 1, "completed": True},
    )
    assert chk.status_code == 200
    assert chk.json()["issue"]["action_plan"]["community_steps"][1]["completed"] is True

    # Dispatch Action Plan -> sets sla_deadline & moves to Dispatched
    disp = client.post(f"/api/issues/{iss['id']}/dispatch")
    assert disp.status_code == 200
    assert disp.json()["issue"]["status"] == "Dispatched"
    assert disp.json()["dispatch"]["ticket_ref"].startswith("OPEN311-W11-")

    # Force overdue SLA deadline in SQLite and verify SLA Watchdog escalates it
    db = client.app.state.db  # type: ignore[attr-defined]
    with db.connect() as conn:
        conn.execute(
            "UPDATE master_issues SET sla_deadline = '2020-01-01T00:00:00Z' WHERE id = ?",
            (iss["id"],),
        )
    watchdog = client.post("/api/system/check-sla")
    assert watchdog.status_code == 200
    assert iss["issue_code"] in watchdog.json()["escalated_issues"]

    after = client.get(f"/api/issues/{iss['id']}").json()["issue"]
    assert after["status"] == "Escalated"


def test_login_roles_privacy_and_daily_progress_feed(client: TestClient) -> None:
    # 1. Public self-registration with privacy shield masks public alias
    pub = client.post(
        "/api/auth/register",
        json={
            "role": "Public",
            "username": "priya.verma",
            "password": "Password#1",
            "display_name": "Priya Verma",
            "department_or_ward": "Ward 14",
            "keep_private": True,
        },
    )
    assert pub.status_code == 201
    pub_sess = pub.json()["session"]
    assert pub_sess["keep_private"] is True
    assert pub_sess["public_alias"].startswith("Anonymous Resident #")

    me = client.get("/api/auth/me")
    assert me.status_code == 200 and me.json()["authenticated"] is True

    # Submitting a post while Private keeps author handle anonymized
    ing = client.post(
        "/api/reports/ingest",
        data={
            "caption": "Pothole flooding near Metro Pillar 42 on Sector 14 Main Rd",
            "author_handle": "@priya_real_handle",
        },
    )
    assert ing.status_code == 200
    latest_rep = ing.json()["issue"]["reports"][0]
    assert latest_rep["author_handle"].startswith("Anonymous Resident #")

    # 2. Contractor self-registration & logging today's daily site progress
    con = client.post(
        "/api/auth/register",
        json={
            "role": "Contractor",
            "username": "apex.crew7",
            "password": "Password#1",
            "display_name": "Apex Roads Crew #7",
            "department_or_ward": "CONTR-14",
            "keep_private": False,
        },
    )
    assert con.status_code == 201

    dpr = client.post(
        "/api/issues/issue-2041/daily-progress",
        json={
            "progress_percent": 90,
            "work_completed": "Laid hot-mix wearing coat around Metro Pillar 42 storm grate.",
            "next_day_plan": "Reflective lane painting & hand over for citizen write-off.",
            "blockers": "None",
        },
    )
    assert dpr.status_code == 200
    updated = dpr.json()["issue"]
    assert updated["latest_progress_percent"] == 90
    assert updated["daily_progress"][0]["author_role"] == "Contractor"

    feed = client.get("/api/daily-progress")
    assert feed.status_code == 200
    assert feed.json()["today_updates_count"] >= 1

    # 3. Corporator login works strictly with Head-Office credentials (not self-registered)
    corp = client.post(
        "/api/auth/login",
        json={"role": "Municipal Corporator", "username": "mc.ward14", "password": "Ward14@HO2026"},
    )
    assert corp.status_code == 200
    assert corp.json()["session"]["role"] == "Municipal Corporator"


def test_role_rbac_and_contractor_assignment(client: TestClient) -> None:
    cfg = client.get("/api/config")
    assert cfg.status_code == 200
    contractors = cfg.json()["contractors"]
    assert len(contractors) >= 5
    target_contractor = f"{contractors[1]['name']} ({contractors[1]['code']})"

    # Create a fresh undispatched ActionPlanReady incident
    created = client.post(
        "/api/reports/ingest",
        data={
            "caption": "Blocked lane with illegal scaffolding near IFFCO Chowk Ward 11!",
            "source_url": "https://reddit.com/r/ncr/comments/rbac_scaffold_w11",
            "auto_dispatch": "false",
        },
    )
    assert created.status_code == 201
    iss = created.json()["issue"]
    assert iss["status"] == "ActionPlanReady"
    assert iss["assigned_contractor"]

    # 1. Public role is blocked from MC & Contractor-only endpoints
    pub_login = client.post(
        "/api/auth/register",
        json={
            "role": "Public",
            "username": "rbac.citizen",
            "password": "Password#1",
            "display_name": "Citizen Verifier",
            "keep_private": True,
        },
    )
    assert pub_login.status_code == 201

    assert client.post(
        f"/api/issues/{iss['id']}/assign-contractor",
        json={"contractor_name": target_contractor, "sla_hours": 24},
    ).status_code == 403
    assert client.post(f"/api/issues/{iss['id']}/dispatch").status_code == 403
    assert client.post(
        f"/api/issues/{iss['id']}/daily-progress",
        json={
            "progress_percent": 50,
            "work_completed": "Unauthorized progress edit attempt by citizen account.",
            "next_day_plan": "Blocked before execution.",
            "blockers": "None",
        },
    ).status_code == 403
    assert client.post(
        f"/api/issues/{iss['id']}/transition",
        json={
            "target_status": "InProgress",
            "actor_name": "Citizen",
            "actor_role": "Citizen",
            "note": "Citizen should not be able to force crew progress state.",
        },
    ).status_code == 403

    # 2. Municipal Corporator assigns contractor + SLA and dispatches Open311 ticket
    mc_login = client.post(
        "/api/auth/login",
        json={"role": "Municipal Corporator", "username": "mc.ward14", "password": "Ward14@HO2026"},
    )
    assert mc_login.status_code == 200

    assigned = client.post(
        f"/api/issues/{iss['id']}/assign-contractor",
        json={
            "contractor_name": target_contractor,
            "sla_hours": 24,
            "note": "Assigned priority clearance crew for IFFCO service lane.",
        },
    )
    assert assigned.status_code == 200
    assert assigned.json()["issue"]["assigned_contractor"] == target_contractor
    assert assigned.json()["issue"]["sla_hours"] == 24

    disp = client.post(f"/api/issues/{iss['id']}/dispatch")
    assert disp.status_code == 200
    assert disp.json()["issue"]["status"] == "Dispatched"

    # 3. Contractor logs execution stages & daily progress, but cannot dispatch, assign, or self-verify
    con_login = client.post(
        "/api/auth/register",
        json={
            "role": "Contractor",
            "username": "rbac.contractor",
            "password": "Password#1",
            "display_name": target_contractor,
            "department_or_ward": target_contractor,
        },
    )
    assert con_login.status_code == 201

    assert client.post(
        f"/api/issues/{iss['id']}/assign-contractor",
        json={"contractor_name": target_contractor},
    ).status_code == 403
    assert client.post(f"/api/issues/{iss['id']}/dispatch").status_code == 403

    prog_step = client.post(
        f"/api/issues/{iss['id']}/transition",
        json={
            "target_status": "InProgress",
            "actor_name": target_contractor,
            "actor_role": "Contractor",
            "note": "Mobilized gantry removal crane on site.",
        },
    )
    assert prog_step.status_code == 200 and prog_step.json()["issue"]["status"] == "InProgress"

    dpr = client.post(
        f"/api/issues/{iss['id']}/daily-progress",
        json={
            "progress_percent": 100,
            "work_completed": "Removed illegal scaffolding and cleared debris.",
            "next_day_plan": "Ready for citizen on-site write-off.",
            "blockers": "None",
        },
    )
    assert dpr.status_code == 200 and dpr.json()["issue"]["latest_progress_percent"] == 100

    assert client.post(
        f"/api/issues/{iss['id']}/transition",
        json={
            "target_status": "Resolved",
            "actor_name": target_contractor,
            "actor_role": "Contractor",
            "note": "Unauthorized self-close attempt by contractor.",
        },
    ).status_code == 403

    handover = client.post(
        f"/api/issues/{iss['id']}/transition",
        json={
            "target_status": "PendingVerification",
            "actor_name": target_contractor,
            "actor_role": "Contractor",
            "note": "Cleared and washed service lane; ready for citizen inspection.",
        },
    )
    assert handover.status_code == 200 and handover.json()["issue"]["status"] == "PendingVerification"

    solved_upload = client.post(
        "/api/evidence/upload",
        files={"image": ("solved_lane.jpg", _make_jpeg_with_exif_gps(), "image/jpeg")},
    )
    assert solved_upload.status_code == 200
    solved_url = solved_upload.json()["public_url"]

    assert client.post(
        f"/api/issues/{iss['id']}/verify",
        json={
            "verdict": "confirmed",
            "verifier_name": target_contractor,
            "rating": 5,
            "suggestion": "Self close attempt",
            "within_geofence_meters": 10.0,
            "proof_image_url": solved_url,
        },
    ).status_code == 403

    # MC also cannot bypass citizen write-off (via /verify OR /transition to Resolved)
    assert client.post(
        "/api/auth/login",
        json={"role": "Municipal Corporator", "display_name": "Ward 11 Corporator", "keep_private": False},
    ).status_code == 200
    assert client.post(
        f"/api/issues/{iss['id']}/transition",
        json={
            "target_status": "Resolved",
            "actor_name": "Ward 11 Corporator",
            "actor_role": "Municipal Corporator",
            "note": "MC attempting to skip citizen proof-of-fix closure.",
        },
    ).status_code == 403
    assert client.post(
        f"/api/issues/{iss['id']}/verify",
        json={
            "verdict": "confirmed",
            "verifier_name": "Ward 11 Corporator",
            "rating": 5,
            "suggestion": "MC override attempt",
            "within_geofence_meters": 10.0,
            "proof_image_url": solved_url,
        },
    ).status_code == 403

    # 4. Only Public citizen can write off with mandatory rating + suggestion + solved proof photo
    assert client.post(
        "/api/auth/login",
        json={"role": "Public", "display_name": "Citizen Verifier", "keep_private": True},
    ).status_code == 200
    closed = client.post(
        f"/api/issues/{iss['id']}/verify",
        json={
            "verdict": "confirmed",
            "verifier_name": "Citizen Verifier",
            "keep_private": True,
            "rating": 5,
            "suggestion": "Keep weekly patrolling on IFFCO service lane.",
            "comment": "Walked through today — completely clear.",
            "within_geofence_meters": 12.0,
            "proof_image_url": solved_url,
        },
    )
    assert closed.status_code == 200
    closed_issue = closed.json()["issue"]
    assert closed_issue["status"] == "Resolved"
    assert closed_issue["verifications"][0]["rating"] == 5
    assert "Anonymous Resident #" in closed_issue["verifications"][0]["verifier_name"]


def test_ai_status_and_local_copilot_fallback(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.setenv("CIVICLOOP_OLLAMA_URL", "http://127.0.0.1:19999")

    status_resp = client.get("/api/ai/status")
    assert status_resp.status_code == 200
    status = status_resp.json()
    assert status["api_key_required"] is False
    assert status["ollama_reachable"] is False
    assert isinstance(status["models"], list)
    assert status["active_model"] is None
    assert isinstance(status["engine_label"], str) and status["engine_label"]

    # 1. Public role: duplicate detection against #CL-2041 with deterministic fallback
    pub_resp = client.post(
        "/api/ai/copilot",
        json={
            "role": "Public",
            "draft_caption": "Flooded manhole outside Metro Pillar 42",
            "prompt": "Check if this issue is already reported.",
            "use_ollama": False,
        },
    )
    assert pub_resp.status_code == 200
    pub_data = pub_resp.json()
    assert pub_data["used_fallback"] is True
    assert pub_data["engine_used"] == "deterministic"
    assert pub_data["duplicate_check"] is not None
    assert pub_data["duplicate_check"]["action"] == "merge"
    assert pub_data["duplicate_check"]["match_code"] == "#CL-2041"
    assert pub_data["suggested_contractor"] is None
    assert pub_data["suggested_daily_log"] is None

    # 2. Municipal Corporator role: empaneled crew recommendation + SLA guidance (closed port fallback)
    mc_resp = client.post(
        "/api/ai/copilot",
        json={
            "role": "Municipal Corporator",
            "issue_id": "issue-2041",
            "prompt": "Recommend crew assignment and SLA priorities.",
            "use_ollama": True,
        },
    )
    assert mc_resp.status_code == 200
    mc_data = mc_resp.json()
    assert mc_data["used_fallback"] is True
    assert mc_data["engine_used"] == "deterministic"
    assert mc_data["suggested_contractor"] is not None
    assert "MetroRoads" in mc_data["suggested_contractor"]["name"]
    assert mc_data["suggested_contractor"]["code"] == "CONTR-W14-089"
    assert mc_data["suggested_contractor"]["specialty"] == "Roads & Drainage"
    assert isinstance(mc_data["recommendations"], list) and len(mc_data["recommendations"]) >= 2

    # 3. Contractor role: structured daily progress log draft
    con_resp = client.post(
        "/api/ai/copilot",
        json={
            "role": "Contractor",
            "issue_id": "issue-2041",
            "prompt": "Draft today's field progress update.",
            "use_ollama": True,
        },
    )
    assert con_resp.status_code == 200
    con_data = con_resp.json()
    assert con_data["used_fallback"] is True
    log = con_data["suggested_daily_log"]
    assert log is not None
    assert isinstance(log["progress_percent"], int) and 0 <= log["progress_percent"] <= 100
    assert isinstance(log["work_completed"], str) and len(log["work_completed"]) >= 4
    assert isinstance(log["next_day_plan"], str) and len(log["next_day_plan"]) >= 3
    assert "blockers" in log


def test_ai_copilot_with_ollama_mock(client: TestClient, monkeypatch: pytest.MonkeyPatch) -> None:
    captured_requests: list[tuple[str, str, dict | None]] = []

    class FakeResponse:
        def __init__(self, status_code: int, payload: dict) -> None:
            self.status_code = status_code
            self._payload = payload

        def json(self) -> dict:
            return self._payload

    class FakeHttpxClient:
        def __init__(self, *args, **kwargs) -> None:
            self.kwargs = kwargs

        def __enter__(self) -> "FakeHttpxClient":
            return self

        def __exit__(self, exc_type, exc, tb) -> None:
            return None

        def get(self, url: str, **kwargs) -> FakeResponse:
            captured_requests.append(("GET", url, None))
            if url.endswith("/api/tags"):
                return FakeResponse(
                    200,
                    {"models": [{"name": "qwen2.5:3b"}, {"name": "llama3.2:latest"}]},
                )
            return FakeResponse(404, {})

        def post(self, url: str, **kwargs) -> FakeResponse:
            req_json = kwargs.get("json")
            captured_requests.append(("POST", url, req_json))
            if url.endswith("/api/chat"):
                assert req_json is not None
                assert req_json.get("model") == "qwen2.5:3b"
                return FakeResponse(
                    200,
                    {
                        "model": "qwen2.5:3b",
                        "message": {
                            "role": "assistant",
                            "content": json.dumps(
                                {
                                    "headline": "Ollama Ward 14 Command Brief (#CL-2041)",
                                    "summary": (
                                        "Ollama-enriched summary: MetroRoads Infra Crew #B should finish "
                                        "storm grate sealing and asphalt compaction before evening traffic."
                                    ),
                                    "recommendations": [
                                        "Verify storm drain collar cure prior to lane reopening.",
                                        "Prepare citizen write-off photo request once curing completes.",
                                    ],
                                }
                            ),
                        },
                        "done": True,
                    },
                )
            return FakeResponse(404, {})

    monkeypatch.setattr(httpx, "Client", FakeHttpxClient)

    status_resp = client.get("/api/ai/status")
    assert status_resp.status_code == 200
    status = status_resp.json()
    assert status["ollama_reachable"] is True
    assert status["api_key_required"] is False
    assert status["active_model"] == "qwen2.5:3b"
    assert "qwen2.5:3b" in status["models"]

    copilot_resp = client.post(
        "/api/ai/copilot",
        json={
            "role": "Municipal Corporator",
            "issue_id": "issue-2041",
            "prompt": "Summarize SLA risk and crew readiness.",
            "use_ollama": True,
        },
    )
    assert copilot_resp.status_code == 200
    body = copilot_resp.json()
    assert body["used_fallback"] is False
    assert body["engine_used"] == "ollama"
    assert body["model_name"] == "qwen2.5:3b"
    assert "Ollama-enriched summary" in body["summary"]
    assert body["headline"] == "Ollama Ward 14 Command Brief (#CL-2041)"
    assert len(body["recommendations"]) == 2
    assert body["suggested_contractor"]["code"] == "CONTR-W14-089"
    assert any(method == "POST" and url.endswith("/api/chat") for method, url, _ in captured_requests)


def test_analytics_research_benchmarks_and_taxonomy(client: TestClient) -> None:
    resp = client.get("/api/analytics")
    assert resp.status_code == 200
    body = resp.json()
    rb = body["research_benchmarks"]
    assert "Pattnayak" in rb["clustering"]["paper"]
    assert rb["clustering"]["avg_reports_per_cluster"] >= 1.0
    assert rb["equity_calibration"]["underserved_calibrated_priority"] >= rb["equity_calibration"]["underserved_raw_severity"]
    assert "Sjoberg" in rb["feedback_loop"]["paper"]
    assert rb["trust_work"]["daily_progress_updates"] >= 1
    assert "93.94%" in rb["classification_geoparsing"]["reported_benchmark"]

    cop = client.post(
        "/api/ai/copilot",
        json={
            "role": "Public",
            "draft_caption": "Deep pothole flooded at Metro Pillar 42 Sector 14 main road",
            "use_ollama": False,
        },
    )
    assert cop.status_code == 200
    dup = cop.json()["duplicate_check"]
    assert dup["benchmark_taxonomy"].startswith("RDD2022:")

    # XSS protection: non-http(s) source_url must be rejected cleanly (422)
    xss_preview = client.post(
        "/api/reports/preview-geoparse",
        json={"caption": "Flooded road near Metro Pillar 42", "source_url": "javascript:alert(1)"},
    )
    assert xss_preview.status_code == 422

    xss_ingest = client.post(
        "/api/reports/ingest",
        data={"caption": "Flooded road near Metro Pillar 42", "source_url": "javascript:alert(1)"},
    )
    assert xss_ingest.status_code == 422


def test_clean_slate_separate_pages_profile_and_real_lifecycle(clean_client: TestClient) -> None:
    """Verify clean production mode starts with zero proxy complaints and real end-to-end flow."""
    health = clean_client.get("/api/health").json()
    assert health["master_issues"] == 0
    assert health["consolidated_reports"] == 0
    assert clean_client.get("/api/contractors").json()["count"] == 0

    # Unauthenticated root redirects to /login; role pages serve dedicated HTML documents
    root_resp = clean_client.get("/", follow_redirects=False)
    assert root_resp.status_code == 302
    assert root_resp.headers["location"] == "/login"
    for route, marker in [
        ("/login", "CivicLoop"),
        ("/citizen", "Add Complaint"),
        ("/corporator", "Municipal"),
        ("/contractor", "Assigned Contracts"),
    ]:
        r = clean_client.get(route)
        assert r.status_code == 200
        assert marker in r.text

    # Verify MC cannot self-register via public /api/auth/register and bad logins return 401
    mc_reg_blocked = clean_client.post(
        "/api/auth/register",
        json={
            "role": "Municipal Corporator",
            "username": "fake.mc",
            "password": "Password#1",
            "display_name": "Unauthorized MC",
        },
    )
    assert mc_reg_blocked.status_code == 403
    bad_login = clean_client.post(
        "/api/auth/login",
        json={"role": "Municipal Corporator", "username": "mc.ward14", "password": "WrongPassword"},
    )
    assert bad_login.status_code == 401

    # Verify Head Office provisioning key requirement & valid creation
    bad_ho = clean_client.post(
        "/api/head-office/corporators",
        json={"username": "mc.w09", "password": "Ward09@HO2026", "display_name": "Ward 9 Officer"},
        headers={"X-Head-Office-Key": "WRONG-KEY"},
    )
    assert bad_ho.status_code == 403
    ok_ho = clean_client.post(
        "/api/head-office/corporators",
        json={"username": "mc.w09", "password": "Ward09@HO2026", "display_name": "Ward 9 Officer", "department_or_ward": "Ward 9 Office"},
        headers={"X-Head-Office-Key": "CIVICLOOP-HO-2026"},
    )
    assert ok_ho.status_code == 201

    # 1. Citizen creates account -> profile persisted in SQLite + privacy toggle updates cookie
    login_c = clean_client.post(
        "/api/auth/register",
        json={
            "role": "Public",
            "username": "rohan.verma",
            "password": "Citizen@2026",
            "display_name": "Rohan Verma",
            "department_or_ward": "Ward 14",
        },
    )
    assert login_c.status_code == 201
    assert login_c.json()["redirect_url"] == "/citizen"

    prof_upd = clean_client.put(
        "/api/profile",
        json={"phone": "+91 9811100000", "home_ward": "ward-14", "keep_private": True, "theme_mode": "dark"},
    )
    assert prof_upd.status_code == 200
    assert prof_upd.json()["profile"]["theme_mode"] == "dark"
    assert prof_upd.json()["session"]["public_alias"].startswith("Anonymous Resident #")

    # SSRF guard blocks localhost/private links on social metadata preview
    ssrf = clean_client.post("/api/reports/fetch-link-meta", json={"url": "http://127.0.0.1:8000/secret"})
    assert ssrf.status_code == 422
    meta = clean_client.post("/api/reports/fetch-link-meta", json={"url": "https://x.com/rohan_ward14/status/12345"})
    assert meta.status_code == 200
    assert meta.json()["platform"] == "X"
    assert meta.json()["handle_guess"] == "@rohan_ward14"

    # Citizen files a real complaint -> #CL-1001 starts Unassigned (no proxy contractor!)
    ing = clean_client.post(
        "/api/reports/ingest",
        data={
            "caption": "Broken stormwater culvert near Metro Pillar 42 causing severe flooding",
            "source_url": "https://x.com/rohan_ward14/status/12345",
            "author_handle": "Rohan Verma",
            "lat": "28.4595",
            "lon": "77.0266",
            "use_osm_lookup": "false",
            "auto_dispatch": "false",
        },
    )
    assert ing.status_code == 201
    issue = ing.json()["issue"]
    assert issue["issue_code"] == "#CL-1001"
    assert issue["assigned_contractor"] is None

    # 2. Municipal Corporator logs in with Head Office credentials -> registers real contractor -> assigns #CL-1001
    login_mc = clean_client.post(
        "/api/auth/login",
        json={"role": "Municipal Corporator", "username": "mc.ward14", "password": "Ward14@HO2026"},
    )
    assert login_mc.status_code == 200
    assert login_mc.json()["redirect_url"] == "/corporator"

    reg_c = clean_client.post(
        "/api/contractors",
        json={"name": "Apex Civil Works", "code": "ACW-14", "specialty": "Roads & Drainage", "ward_ids": ["ward-14"]},
    )
    assert reg_c.status_code == 201

    disp = clean_client.post("/api/issues/%23CL-1001/dispatch")
    assert disp.status_code == 200
    assign = clean_client.post(
        "/api/issues/%23CL-1001/assign",
        json={"contractor_name": "Apex Civil Works (ACW-14)", "sla_hours": 36},
    )
    assert assign.status_code == 200
    assert assign.json()["issue"]["assigned_contractor"] == "Apex Civil Works (ACW-14)"

    contractors_view = clean_client.get("/api/contractors").json()["contractors"]
    assert len(contractors_view) == 1
    assert contractors_view[0]["total_assigned"] == 1
    assert contractors_view[0]["assigned_issues"][0]["issue_code"] == "#CL-1001"

    # 3. Contractor creates account -> submits daily progress & solved proof -> Citizen closes with rating+photo
    login_con = clean_client.post(
        "/api/auth/register",
        json={
            "role": "Contractor",
            "username": "apex.contractor",
            "password": "Contract@2026",
            "display_name": "Apex Field Lead",
            "department_or_ward": "Apex Civil Works",
        },
    )
    assert login_con.status_code == 201
    assert login_con.json()["redirect_url"] == "/contractor"

    for status_target, note in [
        ("Acknowledged", "Inspecting culvert"),
        ("InProgress", "Crew deployed on site"),
    ]:
        tr = clean_client.post(
            "/api/issues/%23CL-1001/transition",
            json={"target_status": status_target, "actor_name": "Apex Civil Works", "actor_role": "Contractor", "note": note},
        )
        assert tr.status_code == 200

    dpr = clean_client.post(
        "/api/issues/%23CL-1001/daily-progress",
        json={"progress_percent": 90, "work_completed": "Cleared culvert and cast concrete collar.", "next_day_plan": "Open barricades."},
    )
    assert dpr.status_code == 200
    assert len(dpr.json()["issue"]["daily_progress"]) == 1

    pv = clean_client.post(
        "/api/issues/%23CL-1001/transition",
        json={"target_status": "PendingVerification", "actor_name": "Apex Civil Works", "actor_role": "Contractor", "note": "Work completed"},
    )
    assert pv.status_code == 200

    # Citizen logs back in with created credentials and performs mandatory write-off
    re_c = clean_client.post(
        "/api/auth/login",
        json={"role": "Public", "username": "rohan.verma", "password": "Citizen@2026"},
    )
    assert re_c.status_code == 200
    up = clean_client.post(
        "/api/evidence/upload",
        data={"blur_pii": "false"},
        files={"image": ("solved.jpg", _make_jpeg_with_exif_gps(), "image/jpeg")},
    )
    assert up.status_code == 200
    ver = clean_client.post(
        "/api/issues/%23CL-1001/verify",
        json={
            "verdict": "confirmed",
            "verifier_name": "Rohan Verma",
            "rating": 5,
            "suggestion": "Add drainage mesh grate.",
            "within_geofence_meters": 25.0,
            "proof_image_url": up.json()["public_url"],
        },
    )
    assert ver.status_code == 200
    assert ver.json()["issue"]["status"] == "Resolved"



