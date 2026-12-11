"""FastAPI application entrypoint and REST/PWA endpoints for CivicLoop v1."""

from __future__ import annotations

import hmac
import ipaddress
import os
import re
import socket
from pathlib import Path
from typing import Any, Optional
from urllib.parse import urlparse

import httpx
from fastapi import Cookie, FastAPI, File, Form, Header, HTTPException, Query, Response, UploadFile
from fastapi.responses import FileResponse, HTMLResponse, JSONResponse, RedirectResponse
from fastapi.staticfiles import StaticFiles

from .database import CivicDatabase
from .geo_data import LANDMARK_GAZETTEER, ORGANIZATIONS, WARDS, resolve_ward_for_point
from .models import (
    ActionStepToggleRequest,
    AICopilotRequest,
    AICopilotResponse,
    AIStatusResponse,
    AssignContractorRequest,
    ContractorCreateRequest,
    DailyProgressCreateRequest,
    FetchSocialMetaRequest,
    GeoparseRequest,
    HeadOfficeCreateCorporatorRequest,
    LoginRequest,
    RegisterRequest,
    TransitionRequest,
    UserProfileUpdateRequest,
    VerifyFixRequest,
)
from .services.ai_copilot import check_ollama_status, generate_role_copilot
from .services.auth import (
    HEAD_OFFICE_PROVISION_KEY,
    SESSION_COOKIE_NAME,
    build_session_from_account,
    compute_public_alias,
    sign_session_token,
    verify_session_token,
)
from .services.clustering import evaluate_cluster_candidates
from .services.ledger import is_sla_breached, stage_number_for_status, validate_transition
from .services.nlp_geo import analyze_social_report
from .services.privacy import compute_image_signature, scrub_and_save_image
from .services.routing import (
    build_dual_track_action_plan,
    compute_sla_deadline_iso,
    generate_dispatch_payload,
    render_printable_dossier_html,
)

BASE_DIR = Path(__file__).resolve().parent.parent
FRONTEND_DIR = BASE_DIR / "frontend"
IS_VERCEL = bool(os.environ.get("VERCEL"))
DEFAULT_DB_PATH = "/tmp/civicloop.db" if IS_VERCEL else str(BASE_DIR / "data" / "civicloop.db")
DEFAULT_UPLOAD_DIR = "/tmp/civicloop_uploads" if IS_VERCEL else str(BASE_DIR / "uploads")


def _synthesize_issue_title(category: str, landmark: str, caption: str) -> str:
    """Create a concise readable headline for a newly formed Master Issue."""
    short_cat = {
        "Roads & Drainage": "Road Hazard / Drain Collapse",
        "Sanitation & Solid Waste": "Accumulated Waste Hazard",
        "Water Supply & Sewage": "Water Main / Sewage Leak",
        "Streetlight & Power": "Streetlight / Power Outage",
        "Construction & Encroachment": "Unsafe Construction / Blocked Walk",
    }.get(category, category)

    clean_cap = re.sub(r"https?://\S+|@\w+|#\w+", "", caption).strip()
    snippet = (clean_cap[:62] + "...") if len(clean_cap) > 65 else clean_cap
    if "Estimated" in landmark or "Fallback" in landmark:
        return f"{short_cat}: {snippet}" if snippet else short_cat
    return f"{short_cat} — {landmark}"


def _enrich_issue_payload(issue: dict[str, Any]) -> dict[str, Any]:
    """Attach canonical UI helpers (stage_number, dispatch_preview, overdue flag)."""
    out = dict(issue)
    out["stage_number"] = stage_number_for_status(out["status"])
    out["sla_breached"] = is_sla_breached(out)
    if out.get("action_plan"):
        dispatch = generate_dispatch_payload(out, out["action_plan"])
        out["dispatch_preview"] = dispatch.model_dump()
    return out


ROLE_HOME_PATH: dict[str, str] = {
    "Public": "/citizen",
    "Municipal Corporator": "/corporator",
    "Contractor": "/contractor",
}


def _is_unsafe_ip(ip_obj: ipaddress.IPv4Address | ipaddress.IPv6Address) -> bool:
    """Check whether an IP address is private/loopback/reserved (handling NAT64 64:ff9b::/96)."""
    if isinstance(ip_obj, ipaddress.IPv6Address):
        if ip_obj.ipv4_mapped:
            ip_obj = ip_obj.ipv4_mapped
        elif ip_obj in ipaddress.IPv6Network("64:ff9b::/96"):
            ip_obj = ipaddress.IPv4Address(ip_obj.packed[-4:])
    return (
        ip_obj.is_private
        or ip_obj.is_loopback
        or ip_obj.is_link_local
        or ip_obj.is_reserved
        or ip_obj.is_multicast
    )


def _is_public_http_url(raw_url: str) -> tuple[bool, Optional[str]]:
    """Reject non-HTTP(S) schemes and private/loopback/link-local hosts to prevent SSRF."""
    try:
        parsed = urlparse(raw_url.strip())
    except Exception:
        return False, "Malformed URL"
    if parsed.scheme not in {"http", "https"} or not parsed.hostname:
        return False, "URL must start with http:// or https://"
    host = parsed.hostname.strip().lower()
    if host in {"localhost", "127.0.0.1", "::1"} or host.endswith(".local"):
        return False, "Local or internal network URLs are not permitted"
    try:
        ip_obj = ipaddress.ip_address(host)
        if _is_unsafe_ip(ip_obj):
            return False, "Private IP addresses are not permitted"
    except ValueError:
        try:
            infos = socket.getaddrinfo(host, None)
            for info in infos:
                addr = ipaddress.ip_address(info[4][0])
                if _is_unsafe_ip(addr):
                    return False, "Resolved host points to a private network address"
        except Exception:
            pass
    return True, None


def create_app(
    db_path: Optional[str] = None,
    upload_dir: Optional[str] = None,
    seed_demo: bool = False,
) -> FastAPI:
    """Construct the configured CivicLoop FastAPI application."""
    resolved_db = db_path or os.environ.get("CIVICLOOP_DB_PATH") or DEFAULT_DB_PATH
    resolved_uploads = upload_dir or os.environ.get("CIVICLOOP_UPLOAD_DIR") or DEFAULT_UPLOAD_DIR
    os.makedirs(resolved_uploads, exist_ok=True)

    db = CivicDatabase(resolved_db, seed_demo=seed_demo)
    if seed_demo:
        db.seed_demo_data_if_empty()
        db.ensure_daily_progress_and_media_seeded(resolved_uploads)

    app = FastAPI(
        title="CivicLoop API",
        version="2.0.0",
        description="Spatial civic governance with dedicated Citizen, Corporator, and Contractor apps.",
    )
    app.state.db = db
    app.state.upload_dir = resolved_uploads

    if FRONTEND_DIR.exists():
        app.mount("/static", StaticFiles(directory=str(FRONTEND_DIR)), name="static")

    @app.get("/")
    def serve_root(civicloop_session: Optional[str] = Cookie(default=None)) -> RedirectResponse:
        session = verify_session_token(civicloop_session)
        if session and session.get("role") in ROLE_HOME_PATH:
            return RedirectResponse(url=ROLE_HOME_PATH[session["role"]], status_code=302)
        return RedirectResponse(url="/login", status_code=302)

    @app.get("/login", response_class=HTMLResponse)
    def serve_login_page() -> FileResponse:
        return FileResponse(FRONTEND_DIR / "login.html")

    @app.get("/citizen", response_class=HTMLResponse)
    def serve_citizen_page() -> FileResponse:
        return FileResponse(FRONTEND_DIR / "citizen.html")

    @app.get("/corporator", response_class=HTMLResponse)
    def serve_corporator_page() -> FileResponse:
        return FileResponse(FRONTEND_DIR / "corporator.html")

    @app.get("/contractor", response_class=HTMLResponse)
    def serve_contractor_page() -> FileResponse:
        return FileResponse(FRONTEND_DIR / "contractor.html")

    @app.get("/mobile")
    @app.get("/share")
    def serve_mobile_redirect() -> RedirectResponse:
        return RedirectResponse(url="/citizen", status_code=302)

    @app.get("/manifest.webmanifest")
    def serve_manifest() -> FileResponse:
        return FileResponse(FRONTEND_DIR / "manifest.webmanifest", media_type="application/manifest+json")

    @app.get("/sw.js")
    def serve_sw() -> FileResponse:
        return FileResponse(FRONTEND_DIR / "sw.js", media_type="application/javascript")

    @app.post("/share-target")
    async def pwa_share_target(
        title: str = Form(default=""),
        text: str = Form(default=""),
        url: str = Form(default=""),
    ) -> RedirectResponse:
        """Handle Web Share Target Level 2 POST submissions from installed mobile PWAs."""
        combined = " ".join(p for p in (title, text) if p).strip() or "Shared local civic issue"
        from urllib.parse import urlencode

        qs = urlencode({"text": combined, "url": url})
        return RedirectResponse(url=f"/mobile?{qs}", status_code=303)

    @app.post("/api/auth/register", status_code=201)
    def register_account(req: RegisterRequest, response: Response) -> dict[str, Any]:
        if req.role == "Municipal Corporator":
            raise HTTPException(
                status_code=403,
                detail="Municipal Corporator accounts cannot be self-registered; they are provisioned by Municipal Head Office.",
            )
        if req.role == "Contractor" and not (req.department_or_ward and len(req.department_or_ward.strip()) >= 2):
            raise HTTPException(
                status_code=422,
                detail="Contractor Firm Name is required when creating a Contractor account.",
            )
        try:
            account = db.create_account(
                username=req.username,
                password=req.password,
                role=req.role,
                display_name=req.display_name,
                department_or_ward=(req.department_or_ward or "").strip(),
                specialty=(req.specialty or "Roads & Drainage").strip(),
                keep_private=bool(req.role == "Public" and req.keep_private),
                provisioned_by="self",
            )
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

        session = build_session_from_account(account)
        profile = db.upsert_user_profile(
            role=session["role"],
            display_name=session["display_name"],
            department_or_ward=session["department_or_ward"],
            keep_private=session["keep_private"],
        )
        if session["role"] == "Contractor":
            firm_name = session["contractor_firm"]
            db.register_contractor(
                name=firm_name,
                specialty=(req.specialty or "Roads & Drainage").strip(),
                ward_ids=[w["id"] for w in WARDS],
                created_by=session["display_name"],
            )
        token = sign_session_token(session)
        response.set_cookie(
            key=SESSION_COOKIE_NAME,
            value=token,
            httponly=True,
            samesite="lax",
            max_age=60 * 60 * 24 * 7,
        )
        return {
            "session": session,
            "profile": profile,
            "redirect_url": ROLE_HOME_PATH.get(session["role"], "/citizen"),
        }

    @app.post("/api/auth/login")
    def login(req: LoginRequest, response: Response) -> dict[str, Any]:
        account = db.authenticate_account(req.username, req.password)
        if not account:
            raise HTTPException(status_code=401, detail="Invalid username or password.")
        if req.role and account["role"] != req.role:
            raise HTTPException(
                status_code=403,
                detail=f"This account belongs to '{account['role']}'. Switch role selector to sign in.",
            )
        session = build_session_from_account(account)
        profile = db.upsert_user_profile(
            role=session["role"],
            display_name=session["display_name"],
            department_or_ward=session["department_or_ward"],
            keep_private=session["keep_private"],
        )
        if session["role"] == "Contractor":
            firm_name = session["contractor_firm"]
            db.register_contractor(
                name=firm_name,
                specialty=account.get("specialty") or "General Civic Repair",
                ward_ids=[w["id"] for w in WARDS],
                created_by=session["display_name"],
            )
        token = sign_session_token(session)
        response.set_cookie(
            key=SESSION_COOKIE_NAME,
            value=token,
            httponly=True,
            samesite="lax",
            max_age=60 * 60 * 24 * 7,
        )
        return {
            "session": session,
            "profile": profile,
            "redirect_url": ROLE_HOME_PATH.get(session["role"], "/citizen"),
        }

    @app.post("/api/head-office/corporators", status_code=201)
    def head_office_provision_corporator(
        req: HeadOfficeCreateCorporatorRequest,
        x_head_office_key: Optional[str] = Header(default=None),
    ) -> dict[str, Any]:
        if not x_head_office_key or not hmac.compare_digest(x_head_office_key, HEAD_OFFICE_PROVISION_KEY):
            raise HTTPException(
                status_code=403,
                detail="Valid X-Head-Office-Key header required to provision Municipal Corporator accounts.",
            )
        try:
            acc = db.create_account(
                username=req.username,
                password=req.password,
                role="Municipal Corporator",
                display_name=req.display_name,
                department_or_ward=req.department_or_ward,
                provisioned_by="head_office",
            )
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc
        return {
            "account": {
                "id": acc["id"],
                "username": acc["username"],
                "role": acc["role"],
                "display_name": acc["display_name"],
                "department_or_ward": acc["department_or_ward"],
                "provisioned_by": acc["provisioned_by"],
            }
        }

    @app.get("/api/auth/me")
    def get_current_session(civicloop_session: Optional[str] = Cookie(default=None)) -> dict[str, Any]:
        session = verify_session_token(civicloop_session)
        if not session:
            return {"authenticated": False, "session": None, "profile": None}
        profile = db.get_user_profile(session["role"], session["display_name"])
        return {"authenticated": True, "session": session, "profile": profile}

    @app.get("/api/profile")
    def get_profile(civicloop_session: Optional[str] = Cookie(default=None)) -> dict[str, Any]:
        session = verify_session_token(civicloop_session)
        if not session:
            raise HTTPException(status_code=401, detail="Authentication required to view profile.")
        profile = db.get_user_profile(session["role"], session["display_name"])
        if not profile:
            profile = db.upsert_user_profile(
                role=session["role"],
                display_name=session["display_name"],
                department_or_ward=session.get("department_or_ward"),
                keep_private=session.get("keep_private"),
            )
        return {"session": session, "profile": profile}

    @app.put("/api/profile")
    def update_profile(
        req: UserProfileUpdateRequest,
        response: Response,
        civicloop_session: Optional[str] = Cookie(default=None),
    ) -> dict[str, Any]:
        session = verify_session_token(civicloop_session)
        if not session:
            raise HTTPException(status_code=401, detail="Authentication required to update profile.")
        updated_profile = db.update_user_profile(
            role=session["role"],
            display_name=session["display_name"],
            updates=req.model_dump(exclude_none=True),
        )
        updated_session = dict(session)
        updated_session["keep_private"] = bool(
            session["role"] == "Public" and updated_profile.get("keep_private", False)
        )
        updated_session["public_alias"] = compute_public_alias(
            session["display_name"], updated_session["keep_private"], session["role"]
        )
        token = sign_session_token(updated_session)
        response.set_cookie(
            key=SESSION_COOKIE_NAME,
            value=token,
            httponly=True,
            samesite="lax",
            max_age=60 * 60 * 24 * 7,
        )
        return {"session": updated_session, "profile": updated_profile}

    @app.get("/api/contractors")
    def list_contractors() -> dict[str, Any]:
        items = db.list_contractors_with_work()
        return {"contractors": items, "count": len(items)}

    @app.post("/api/contractors", status_code=201)
    def create_contractor(
        req: ContractorCreateRequest,
        civicloop_session: Optional[str] = Cookie(default=None),
    ) -> dict[str, Any]:
        session = verify_session_token(civicloop_session)
        created_by = session.get("display_name") if session else "corporator"
        created = db.register_contractor(
            name=req.name,
            code=req.code,
            specialty=req.specialty,
            ward_ids=req.ward_ids,
            contact_phone=req.contact_phone or "",
            contact_email=req.contact_email or "",
            created_by=created_by or "corporator",
        )
        return {"contractor": created}

    @app.get("/api/geo/search")
    def geo_search(q: str = Query(..., min_length=2, max_length=200)) -> dict[str, Any]:
        query = q.strip()
        try:
            resp = httpx.get(
                "https://nominatim.openstreetmap.org/search",
                params={"q": query, "format": "jsonv2", "limit": 5, "addressdetails": 1},
                headers={"User-Agent": "CivicLoop-App/2.0"},
                timeout=4.0,
            )
            if resp.status_code == 200:
                rows = resp.json()
                if isinstance(rows, list) and rows:
                    results = [
                        {
                            "display_name": r.get("display_name", query),
                            "lat": round(float(r["lat"]), 6),
                            "lon": round(float(r["lon"]), 6),
                            "ward": resolve_ward_for_point(float(r["lat"]), float(r["lon"])),
                            "source": "osm_nominatim",
                        }
                        for r in rows
                        if "lat" in r and "lon" in r
                    ]
                    if results:
                        return {"results": results, "source": "osm_nominatim"}
        except Exception:
            pass
        low = query.lower()
        fallback = []
        for entry in LANDMARK_GAZETTEER:
            if any(tok in entry["landmark"].lower() or tok in entry["ward_id"].lower() for tok in low.split() if len(tok) > 2):
                ward = resolve_ward_for_point(entry["lat"], entry["lon"])
                fallback.append(
                    {
                        "display_name": f"{entry['landmark']} ({ward['name']})",
                        "lat": entry["lat"],
                        "lon": entry["lon"],
                        "ward": ward,
                        "source": "local_gazetteer",
                    }
                )
        return {"results": fallback[:5], "source": "local_gazetteer"}

    @app.get("/api/geo/reverse")
    def geo_reverse(lat: float = Query(..., ge=-90, le=90), lon: float = Query(..., ge=-180, le=180)) -> dict[str, Any]:
        ward = resolve_ward_for_point(lat, lon)
        label = f"{lat:.5f}, {lon:.5f}"
        source = "gps_coordinates"
        try:
            resp = httpx.get(
                "https://nominatim.openstreetmap.org/reverse",
                params={"lat": lat, "lon": lon, "format": "jsonv2"},
                headers={"User-Agent": "CivicLoop-App/2.0"},
                timeout=4.0,
            )
            if resp.status_code == 200:
                data = resp.json()
                if isinstance(data, dict) and data.get("display_name"):
                    label = str(data["display_name"])
                    source = "osm_nominatim"
        except Exception:
            pass
        return {"display_name": label, "lat": lat, "lon": lon, "ward": ward, "source": source}

    @app.post("/api/reports/fetch-link-meta")
    def fetch_social_link_metadata(req: FetchSocialMetaRequest) -> dict[str, Any]:
        ok, err = _is_public_http_url(req.url)
        if not ok:
            raise HTTPException(status_code=422, detail=err or "Invalid social media URL")
        raw_url = req.url.strip()
        lower = raw_url.lower()
        platform = "Web"
        if "instagram.com" in lower:
            platform = "Instagram"
        elif "x.com" in lower or "twitter.com" in lower:
            platform = "X"
        elif "reddit.com" in lower:
            platform = "Reddit"
        elif "whatsapp.com" in lower or "wa.me" in lower:
            platform = "WhatsApp"

        parsed = urlparse(raw_url)
        parts = [p for p in parsed.path.split("/") if p]
        handle_guess = ""
        if platform == "X" and parts and parts[0] not in {"i", "intent", "search"}:
            handle_guess = f"@{parts[0]}"
        elif platform == "Instagram" and parts and parts[0] not in {"p", "reel", "reels", "tv", "stories"}:
            handle_guess = f"@{parts[0]}"

        title = ""
        description = ""
        fetched_live = False
        try:
            r = httpx.get(
                raw_url,
                headers={"User-Agent": "Mozilla/5.0 (compatible; CivicLoopLinkPreview/2.0)"},
                timeout=4.0,
                follow_redirects=False,
            )
            if r.status_code == 200 and "text/html" in r.headers.get("content-type", "").lower():
                html_text = r.text[:80000]
                m_og_t = re.search(r'<meta[^>]+property=["\']og:title["\'][^>]+content=["\']([^"\']+)["\']', html_text, re.I)
                m_og_d = re.search(r'<meta[^>]+property=["\']og:description["\'][^>]+content=["\']([^"\']+)["\']', html_text, re.I)
                m_tit = re.search(r"<title[^>]*>([^<]+)</title>", html_text, re.I)
                title = (m_og_t.group(1) if m_og_t else (m_tit.group(1) if m_tit else "")).strip()
                description = (m_og_d.group(1) if m_og_d else "").strip()
                fetched_live = bool(title or description)
        except Exception:
            pass

        suggested = description or title or ""
        return {
            "url": raw_url,
            "platform": platform,
            "handle_guess": handle_guess,
            "title": title,
            "description": description,
            "suggested_caption": suggested[:480],
            "fetched_live": fetched_live,
        }

    @app.post("/api/auth/logout")
    def logout(response: Response) -> dict[str, Any]:
        response.delete_cookie(SESSION_COOKIE_NAME)
        return {"authenticated": False}

    @app.get("/api/daily-progress")
    def list_daily_progress(report_date: Optional[str] = Query(default=None)) -> dict[str, Any]:
        logs = db.list_all_daily_progress(report_date=report_date)
        from datetime import datetime, timezone

        today_str = datetime.now(timezone.utc).date().isoformat()
        today_logs = [entry for entry in logs if entry["report_date"] == today_str]
        avg_pct = round(sum(e["progress_percent"] for e in logs) / len(logs), 1) if logs else 0.0
        return {
            "today_date": today_str,
            "today_updates_count": len(today_logs),
            "avg_reported_progress_pct": avg_pct,
            "logs": logs,
        }

    @app.get("/api/health")
    def health_check() -> dict[str, Any]:
        issues = db.list_issues()
        return {
            "status": "ok",
            "app": "CivicLoop v1",
            "master_issues": len(issues),
            "consolidated_reports": sum(i["report_count"] for i in issues),
        }

    @app.get("/api/config")
    def get_config() -> dict[str, Any]:
        return {"wards": WARDS, "organizations": ORGANIZATIONS, "contractors": db.list_contractors_with_work()}

    @app.get("/api/issues")
    def list_issues(
        status: Optional[str] = Query(default=None),
        ward_id: Optional[str] = Query(default=None),
        q: Optional[str] = Query(default=None),
    ) -> dict[str, Any]:
        items = [_enrich_issue_payload(i) for i in db.list_issues(status=status, ward_id=ward_id, q=q)]
        return {"issues": items, "count": len(items)}

    @app.get("/api/issues/{issue_id}")
    def get_issue(issue_id: str) -> dict[str, Any]:
        issue = db.get_issue(issue_id)
        if not issue:
            raise HTTPException(status_code=404, detail=f"Master Issue '{issue_id}' not found")
        return {"issue": _enrich_issue_payload(issue)}

    @app.get("/api/uploads/{filename}")
    def get_uploaded_file(filename: str) -> FileResponse:
        safe_name = os.path.basename(filename)
        if not safe_name or safe_name != filename:
            raise HTTPException(status_code=400, detail="Invalid upload filename")
        target = Path(resolved_uploads) / safe_name
        if not target.is_file():
            raise HTTPException(status_code=404, detail="Uploaded media not found")
        return FileResponse(target)

    @app.post("/api/evidence/upload")
    async def upload_sanitized_evidence(
        image: UploadFile = File(...),
        blur_pii: bool = Form(default=True),
    ) -> dict[str, Any]:
        raw = await image.read()
        if not raw:
            raise HTTPException(status_code=400, detail="Empty image upload")
        try:
            scrub = scrub_and_save_image(raw, resolved_uploads, blur_faces_plates=blur_pii)
        except Exception as exc:
            raise HTTPException(status_code=400, detail=f"Unsupported or corrupt image: {exc}") from exc
        return {
            "public_url": scrub.public_url,
            "exif_stripped": scrub.exif_stripped,
            "extracted_exif_gps": scrub.extracted_exif_gps,
            "faces_blurred": scrub.faces_blurred,
            "plates_blurred": scrub.plates_blurred,
            "privacy_summary": scrub.privacy_summary,
        }

    @app.post("/api/reports/preview-geoparse")
    def preview_geoparse(payload: GeoparseRequest) -> dict[str, Any]:
        geo = analyze_social_report(
            caption=payload.caption,
            source_url=payload.source_url,
            platform=payload.platform,
            lat=payload.lat,
            lon=payload.lon,
            use_osm_lookup=payload.use_osm_lookup,
        )
        existing = db.list_issues_for_clustering()
        best_match, candidates = evaluate_cluster_candidates(
            caption=payload.caption,
            category=geo.category,
            lat=geo.lat,
            lon=geo.lon,
            image_sig=None,
            existing_issues=existing,
        )
        return {
            "geoparse": geo.model_dump(),
            "best_match": best_match.model_dump() if best_match else None,
            "candidates": [c.model_dump() for c in candidates],
        }

    @app.post("/api/reports/ingest")
    async def ingest_social_report(
        caption: str = Form(..., min_length=4, max_length=2000),
        source_url: Optional[str] = Form(default=None),
        platform: Optional[str] = Form(default=None),
        author_handle: str = Form(default="@local_citizen"),
        lat: Optional[float] = Form(default=None),
        lon: Optional[float] = Form(default=None),
        blur_pii: bool = Form(default=True),
        keep_private: bool = Form(default=False),
        use_osm_lookup: bool = Form(default=False),
        auto_dispatch: bool = Form(default=False),
        image: Optional[UploadFile] = File(default=None),
        civicloop_session: Optional[str] = Cookie(default=None),
    ) -> JSONResponse:
        clean_source_url: Optional[str] = None
        if source_url and source_url.strip():
            clean_source_url = source_url.strip()
            if not clean_source_url.lower().startswith(("http://", "https://")):
                raise HTTPException(
                    status_code=422,
                    detail={"message": "source_url must start with http:// or https://"},
                )
        privacy_info: dict[str, Any] = {
            "exif_stripped": True,
            "faces_blurred": 0,
            "plates_blurred": 0,
            "privacy_summary": "Text/link submission (zero client PII stored)",
        }
        image_url: Optional[str] = None
        image_sig: Optional[list[float]] = None

        if image is not None and image.filename:
            raw_bytes = await image.read()
            if raw_bytes:
                try:
                    scrub = scrub_and_save_image(raw_bytes, resolved_uploads, blur_faces_plates=blur_pii)
                    image_sig = compute_image_signature(raw_bytes)
                except Exception as exc:
                    raise HTTPException(status_code=400, detail=f"Invalid image upload: {exc}") from exc

                image_url = scrub.public_url
                privacy_info = {
                    "exif_stripped": scrub.exif_stripped,
                    "faces_blurred": scrub.faces_blurred,
                    "plates_blurred": scrub.plates_blurred,
                    "extracted_exif_gps": scrub.extracted_exif_gps,
                    "privacy_summary": scrub.privacy_summary,
                }
                if lat is None and lon is None and scrub.extracted_exif_gps is not None:
                    lat, lon = scrub.extracted_exif_gps

        geo = analyze_social_report(
            caption=caption,
            source_url=clean_source_url,
            platform=platform or None,  # type: ignore[arg-type]
            lat=lat,
            lon=lon,
            use_osm_lookup=use_osm_lookup,
        )

        if not geo.is_relevant_civic_issue:
            raise HTTPException(
                status_code=422,
                detail={
                    "message": geo.relevance_reason,
                    "geoparse": geo.model_dump(),
                },
            )

        existing = db.list_issues_for_clustering()
        best_match, candidates = evaluate_cluster_candidates(
            caption=caption,
            category=geo.category,
            lat=geo.lat,
            lon=geo.lon,
            image_sig=image_sig,
            existing_issues=existing,
        )

        session = verify_session_token(civicloop_session)
        private_mode = bool(keep_private or (session and session.get("keep_private")))
        if private_mode:
            clean_handle = compute_public_alias(author_handle.strip() or "citizen", True, "Public")
        else:
            clean_handle = author_handle.strip() or "@local_citizen"
            if not clean_handle.startswith("@") and not clean_handle.startswith("u/"):
                clean_handle = f"@{clean_handle}"

        report_payload = {
            "platform": geo.detected_platform,
            "source_url": clean_source_url,
            "author_handle": clean_handle,
            "caption": caption.strip(),
            "image_url": image_url,
            "privacy_summary": privacy_info["privacy_summary"],
            "lat": geo.lat,
            "lon": geo.lon,
            "geo_source": geo.geo_source,
            "credibility_score": geo.credibility_score,
            "stance_signal": geo.stance_signal,
            "merge_similarity": best_match.combined_similarity if best_match else 1.0,
        }

        if best_match is not None:
            updated_issue = db.add_report_to_existing_issue(
                issue_id=best_match.master_issue_id,
                report_data=report_payload,
                new_sig=image_sig,
            )
            action = "merged"
        else:
            title = _synthesize_issue_title(geo.category, geo.extracted_landmark, caption)
            action_plan = build_dual_track_action_plan(
                issue_code="#CL-NEW",
                title=title,
                category=geo.category,
                ward_id=geo.ward_id,
                report_count=1,
                near_poi=geo.near_sensitive_poi,
            )
            updated_issue = db.create_new_master_issue(
                issue_payload={
                    "title": title,
                    "summary": caption.strip(),
                    "category": geo.category,
                    "service_code": geo.service_code,
                    "severity_score": geo.severity_score,
                    "severity_label": geo.severity_label,
                    "equity_multiplier": geo.equity_multiplier,
                    "equity_calibrated_priority": geo.equity_calibrated_priority,
                    "near_sensitive_poi": geo.near_sensitive_poi,
                    "lat": geo.lat,
                    "lon": geo.lon,
                    "landmark": geo.extracted_landmark,
                    "ward_id": geo.ward_id,
                    "ward_name": geo.ward_name,
                },
                report_data=report_payload,
                action_plan=action_plan,
                image_sig=image_sig,
            )
            if auto_dispatch:
                deadline = compute_sla_deadline_iso(updated_issue["sla_hours"])
                updated_issue = db.record_transition(
                    issue_id=updated_issue["id"],
                    target_status="Dispatched",
                    actor_name="CivicLoop Open311 Adapter",
                    actor_role="System",
                    note=f"Auto-dispatched ticket {updated_issue['ticket_ref']} to {updated_issue['action_plan']['primary_org_name']} ({updated_issue['sla_hours']}h SLA).",
                    sla_deadline=deadline,
                )
            action = "created"

        return JSONResponse(
            status_code=200 if action == "merged" else 201,
            content={
                "action": action,
                "geoparse": geo.model_dump(),
                "privacy": privacy_info,
                "best_match": best_match.model_dump() if best_match else None,
                "candidates": [c.model_dump() for c in candidates],
                "issue": _enrich_issue_payload(updated_issue),
            },
        )

    @app.post("/api/issues/{issue_id}/checklist")
    def toggle_checklist(issue_id: str, req: ActionStepToggleRequest) -> dict[str, Any]:
        issue = db.get_issue(issue_id)
        if not issue:
            raise HTTPException(status_code=404, detail="Master Issue not found")
        try:
            updated = db.update_checklist_step(issue["id"], req.track, req.step_index, req.completed)
        except (KeyError, IndexError) as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return {"issue": _enrich_issue_payload(updated)}

    @app.post("/api/issues/{issue_id}/assign")
    @app.post("/api/issues/{issue_id}/assign-contractor")
    def assign_contractor(
        issue_id: str,
        req: AssignContractorRequest,
        civicloop_session: Optional[str] = Cookie(default=None),
    ) -> dict[str, Any]:
        session = verify_session_token(civicloop_session)
        if session and session.get("role") != "Municipal Corporator":
            raise HTTPException(
                status_code=403,
                detail="Only Municipal Corporators may assign or reassign field contractors.",
            )
        issue = db.get_issue(issue_id)
        if not issue:
            raise HTTPException(status_code=404, detail="Master Issue not found")
        actor_name = (session.get("public_alias") if session else None) or "Ward Municipal Corporator"
        updated = db.assign_contractor(
            issue_id=issue["id"],
            contractor_name=req.contractor_name.strip(),
            actor_name=actor_name,
            sla_hours=req.sla_hours,
            note=req.note.strip() if req.note else None,
        )
        return {"issue": _enrich_issue_payload(updated)}

    @app.post("/api/issues/{issue_id}/dispatch")
    def dispatch_issue(
        issue_id: str,
        civicloop_session: Optional[str] = Cookie(default=None),
    ) -> dict[str, Any]:
        session = verify_session_token(civicloop_session)
        if session and session.get("role") != "Municipal Corporator":
            raise HTTPException(
                status_code=403,
                detail="Only Municipal Corporators may dispatch official Open311 work orders.",
            )
        issue = db.get_issue(issue_id)
        if not issue:
            raise HTTPException(status_code=404, detail="Master Issue not found")
        if issue["status"] in ("Dispatched", "Acknowledged", "InProgress", "PendingVerification", "Resolved"):
            dispatch = generate_dispatch_payload(issue, issue["action_plan"])
            return {"issue": _enrich_issue_payload(issue), "dispatch": dispatch.model_dump(), "already_dispatched": True}

        validate_transition(issue["status"], "Dispatched")
        deadline = compute_sla_deadline_iso(issue["sla_hours"])
        updated = db.record_transition(
            issue_id=issue["id"],
            target_status="Dispatched",
            actor_name="CivicLoop Open311 Adapter",
            actor_role="System",
            note=f"Dispatched GeoReport {issue['ticket_ref']} & official notice to {issue['action_plan']['primary_org_name']} (SLA: {issue['sla_hours']}h).",
            sla_deadline=deadline,
        )
        dispatch = generate_dispatch_payload(updated, updated["action_plan"])
        return {"issue": _enrich_issue_payload(updated), "dispatch": dispatch.model_dump(), "already_dispatched": False}

    @app.get("/api/issues/{issue_id}/open311")
    def get_open311_payload(issue_id: str) -> dict[str, Any]:
        issue = db.get_issue(issue_id)
        if not issue:
            raise HTTPException(status_code=404, detail="Master Issue not found")
        dispatch = generate_dispatch_payload(issue, issue["action_plan"])
        return dispatch.open311_payload

    @app.get("/api/issues/{issue_id}/dossier", response_class=HTMLResponse)
    def download_dossier(issue_id: str, download: int = Query(default=0)) -> HTMLResponse:
        issue = db.get_issue(issue_id)
        if not issue:
            raise HTTPException(status_code=404, detail="Master Issue not found")
        dispatch = generate_dispatch_payload(issue, issue["action_plan"])
        html_doc = render_printable_dossier_html(issue, dispatch)
        headers = {}
        if download:
            safe_code = issue["issue_code"].replace("#", "")
            headers["Content-Disposition"] = f'attachment; filename="CivicLoop_Dossier_{safe_code}.html"'
        return HTMLResponse(content=html_doc, headers=headers)

    @app.post("/api/issues/{issue_id}/transition")
    def transition_issue(
        issue_id: str,
        req: TransitionRequest,
        civicloop_session: Optional[str] = Cookie(default=None),
    ) -> dict[str, Any]:
        session = verify_session_token(civicloop_session)
        if session:
            role = session.get("role")
            if role == "Public" and req.target_status != "Reopened":
                raise HTTPException(
                    status_code=403,
                    detail="Public users cannot advance internal contractor or corporator workflow states.",
                )
            if role == "Contractor" and req.target_status in ("Dispatched", "Escalated", "Resolved"):
                raise HTTPException(
                    status_code=403,
                    detail="Contractors cannot issue Open311 dispatches or self-close solved complaints.",
                )
            if role == "Municipal Corporator" and req.target_status == "Resolved":
                raise HTTPException(
                    status_code=403,
                    detail="Municipal Corporator cannot close issues directly; citizen verification (/verify) is required.",
                )
        issue = db.get_issue(issue_id)
        if not issue:
            raise HTTPException(status_code=404, detail="Master Issue not found")
        try:
            validate_transition(issue["status"], req.target_status)
        except ValueError as exc:
            raise HTTPException(status_code=409, detail=str(exc)) from exc

        next_eta = 12 if req.target_status == "InProgress" and not issue.get("eta_hours") else issue.get("eta_hours")
        if req.target_status == "PendingVerification":
            next_eta = 0

        updated = db.record_transition(
            issue_id=issue["id"],
            target_status=req.target_status,
            actor_name=req.actor_name,
            actor_role=req.actor_role,
            note=req.note,
            constraint_disclosure=req.constraint_disclosure,
            proof_image_url=req.proof_image_url,
            eta_hours=next_eta,
        )
        return {"issue": _enrich_issue_payload(updated)}

    @app.post("/api/issues/{issue_id}/daily-progress")
    def post_daily_progress(
        issue_id: str,
        req: DailyProgressCreateRequest,
        civicloop_session: Optional[str] = Cookie(default=None),
    ) -> dict[str, Any]:
        issue = db.get_issue(issue_id)
        if not issue:
            raise HTTPException(status_code=404, detail="Master Issue not found")
        session = verify_session_token(civicloop_session)
        if session and session.get("role") == "Public":
            raise HTTPException(
                status_code=403,
                detail="Only Contractors and Municipal Corporators may publish daily site engineering logs.",
            )
        author_name = (req.author_name or (session.get("public_alias") if session else None) or issue["action_plan"]["primary_org_name"]).strip()
        author_role = (req.author_role or (session.get("role") if session else None) or "Contractor").strip()
        updated = db.add_daily_progress(
            issue_id=issue["id"],
            progress_percent=req.progress_percent,
            work_completed=req.work_completed.strip(),
            next_day_plan=req.next_day_plan.strip(),
            author_name=author_name,
            author_role=author_role,
            blockers=req.blockers.strip() if req.blockers else None,
            photo_url=req.photo_url,
            report_date=req.report_date,
        )
        return {"issue": _enrich_issue_payload(updated)}

    @app.post("/api/issues/{issue_id}/verify")
    def verify_fix(
        issue_id: str,
        req: VerifyFixRequest,
        civicloop_session: Optional[str] = Cookie(default=None),
    ) -> dict[str, Any]:
        issue = db.get_issue(issue_id)
        if not issue:
            raise HTTPException(status_code=404, detail="Master Issue not found")
        if issue["status"] != "PendingVerification":
            raise HTTPException(
                status_code=409,
                detail=f"Crowd verification requires 'PendingVerification' state (currently '{issue['status']}').",
            )
        if req.within_geofence_meters > 500.0:
            raise HTTPException(
                status_code=422,
                detail="Geofence check failed: verifier must be within 500m of incident site to confirm fix.",
            )

        session = verify_session_token(civicloop_session)
        if session and session.get("role") != "Public":
            raise HTTPException(
                status_code=403,
                detail="Conflict-of-interest safeguard: Only Public citizens may rate and write off a solved complaint.",
            )
        is_private = bool(req.keep_private or (session and session.get("keep_private")))
        display_verifier = compute_public_alias(req.verifier_name, is_private, "Public")

        suggestion_text = (req.suggestion or req.comment or "").strip()
        if req.verdict == "confirmed":
            missing: list[str] = []
            if req.rating is None:
                missing.append("a 1-5 star rating")
            if len(suggestion_text) < 3:
                missing.append("citizen suggestions/feedback")
            if not (req.proof_image_url and req.proof_image_url.strip()):
                missing.append("the final image of the problem solved")
            if missing:
                raise HTTPException(
                    status_code=422,
                    detail="To completely write off this complaint, public users must submit " + ", ".join(missing) + ".",
                )

        note_summary = req.comment.strip() or suggestion_text or "Site inspection submitted."
        db.add_verification(
            issue_id=issue["id"],
            verdict=req.verdict,
            verifier_name=display_verifier,
            comment=note_summary,
            within_geofence_meters=req.within_geofence_meters,
            proof_image_url=req.proof_image_url,
            rating=req.rating,
            suggestion=suggestion_text or None,
        )

        if req.verdict == "confirmed":
            updated = db.record_transition(
                issue_id=issue["id"],
                target_status="Resolved",
                actor_name=display_verifier,
                actor_role="Citizen",
                note=(
                    f"Complaint written off & solved ({req.rating}/5 stars, {int(round(req.within_geofence_meters))}m geofence). "
                    f"Suggestions: {suggestion_text}"
                ),
                proof_image_url=req.proof_image_url,
                eta_hours=0,
                verification_delta=1,
            )
        else:
            new_deadline = compute_sla_deadline_iso(issue["sla_hours"])
            updated = db.record_transition(
                issue_id=issue["id"],
                target_status="Reopened",
                actor_name=display_verifier,
                actor_role="Citizen",
                note=f"Citizen flagged incomplete fix and reopened loop: {note_summary}",
                proof_image_url=req.proof_image_url,
                sla_deadline=new_deadline,
                eta_hours=issue["sla_hours"],
            )
        return {"issue": _enrich_issue_payload(updated)}

    @app.post("/api/system/check-sla")
    def check_sla_breaches() -> dict[str, Any]:
        """Trigger SLA watchdog across active Dispatched issues."""
        issues = db.list_issues()
        escalated_codes: list[str] = []
        for issue in issues:
            if is_sla_breached(issue):
                full = db.get_issue(issue["id"])
                esc_org = full["action_plan"]["escalation_org"] if full and full.get("action_plan") else "City Escalation Desk"
                db.record_transition(
                    issue_id=issue["id"],
                    target_status="Escalated",
                    actor_name="CivicLoop SLA Watchdog",
                    actor_role="System",
                    note=f"SLA deadline ({issue['sla_hours']}h) elapsed without agency acknowledgement. Escalated to {esc_org}.",
                )
                escalated_codes.append(issue["issue_code"])
        return {"escalated_count": len(escalated_codes), "escalated_issues": escalated_codes}

    @app.get("/api/analytics")
    def get_analytics() -> dict[str, Any]:
        """Aggregate lifecycle, deduplication savings, and socio-spatial equity calibration metrics."""
        issues = db.list_issues()
        total_issues = len(issues)
        total_reports = sum(i["report_count"] for i in issues)
        duplicates_prevented = max(0, total_reports - total_issues)
        dedup_rate = round((duplicates_prevented / total_reports) * 100.0, 1) if total_reports else 0.0

        by_status: dict[str, int] = {}
        by_category: dict[str, int] = {}
        platform_counts: dict[str, int] = {}
        for iss in issues:
            by_status[iss["status"]] = by_status.get(iss["status"], 0) + 1
            by_category[iss["category"]] = by_category.get(iss["category"], 0) + 1
            for plat, cnt in iss.get("platform_breakdown", {}).items():
                platform_counts[plat] = platform_counts.get(plat, 0) + cnt

        ward_equity: list[dict[str, Any]] = []
        for w in WARDS:
            w_issues = [i for i in issues if i["ward_id"] == w["id"]]
            w_reports = sum(i["report_count"] for i in w_issues)
            avg_raw_sev = round(sum(i["severity_score"] for i in w_issues) / len(w_issues), 2) if w_issues else 0.0
            avg_eq_prio = round(sum(i["equity_calibrated_priority"] for i in w_issues) / len(w_issues), 2) if w_issues else 0.0
            ward_equity.append(
                {
                    "ward_id": w["id"],
                    "ward_name": w["name"],
                    "income_quartile": w["median_income_quartile"],
                    "baseline_reporting_index": w["baseline_reporting_index"],
                    "equity_multiplier": w["equity_multiplier"],
                    "master_issues": len(w_issues),
                    "raw_social_posts": w_reports,
                    "avg_raw_severity": avg_raw_sev,
                    "avg_equity_priority": avg_eq_prio,
                }
            )

        all_logs = db.list_all_daily_progress()
        responded_statuses = {"Acknowledged", "InProgress", "PendingVerification", "Resolved"}
        responded_count = sum(1 for i in issues if i["status"] in responded_statuses)
        responded_pct = round((responded_count / total_issues) * 100.0, 1) if total_issues else 0.0
        verified_closure_pct = round((by_status.get("Resolved", 0) / total_issues) * 100.0, 1) if total_issues else 0.0

        underserved_wards = [w for w in ward_equity if w["equity_multiplier"] >= 1.2 and w["master_issues"] > 0]
        if underserved_wards:
            raw_u = sum(w["avg_raw_severity"] for w in underserved_wards) / len(underserved_wards)
            eq_u = sum(w["avg_equity_priority"] for w in underserved_wards) / len(underserved_wards)
            uplift_pct = round(((eq_u - raw_u) / raw_u) * 100.0, 1) if raw_u > 0 else 0.0
        else:
            raw_u = eq_u = uplift_pct = 0.0

        return {
            "summary": {
                "total_master_issues": total_issues,
                "total_social_reports": total_reports,
                "duplicates_prevented": duplicates_prevented,
                "deduplication_savings_pct": dedup_rate,
                "resolved_count": by_status.get("Resolved", 0),
                "escalated_count": by_status.get("Escalated", 0),
                "pending_verification_count": by_status.get("PendingVerification", 0),
            },
            "by_status": by_status,
            "by_category": by_category,
            "platform_counts": platform_counts,
            "ward_equity": ward_equity,
            "research_benchmarks": {
                "clustering": {
                    "paper": "Pattnayak et al. (2026, arXiv:2601.04388); Birant & Kut (2007) ST-DBSCAN",
                    "avg_reports_per_cluster": round(total_reports / max(1, total_issues), 2),
                    "dedup_savings_pct": dedup_rate,
                    "gate_params": {"D_max_m": 180, "delta_t_hours": 360, "alpha_text": 0.72, "tau": 0.52},
                    "reported_benchmark": ">100% Silhouette & 65.6% lower DBI via lifecycle clustering",
                },
                "equity_calibration": {
                    "paper": "Kontokosta & Hong (2021); Boxer et al. (2025, Ann. Appl. Stat.); Pak et al. (2017)",
                    "underserved_raw_severity": round(raw_u, 2),
                    "underserved_calibrated_priority": round(eq_u, 2),
                    "underserved_uplift_pct": uplift_pct,
                    "reported_benchmark": "Counteracts socioeconomic 311 under-reporting bias in underserved wards",
                },
                "feedback_loop": {
                    "paper": "Sjoberg, Mellon, & Peixoto (2017, PAR, n=399,364); Young (2021/2022, PMR)",
                    "responded_pct": responded_pct,
                    "verified_closure_pct": verified_closure_pct,
                    "reported_benchmark": "+57% second-report participation when civic response loop closes",
                },
                "trust_work": {
                    "paper": "Corbett & Le Dantec (2018, CHI '18); Harding et al. (2015, CHI '15)",
                    "daily_progress_updates": len(all_logs),
                    "reported_benchmark": "Transparent daily progress logs & constraint disclosure build institutional trust",
                },
                "classification_geoparsing": {
                    "paper": "Munia et al. (2025, CVPRW); Hu et al. (2023, IJGIS); Patel et al. (2024, IEEE ISC2)",
                    "reported_benchmark": "93.94% CrisisMMD relevance acc; >76% Geo-LLM uplift; +2% F1 Mumbai routing",
                },
            },
        }

    @app.get("/api/ai/status", response_model=AIStatusResponse)
    def get_ai_status() -> dict[str, Any]:
        """Probe local Ollama availability and report zero-key deterministic AI status."""
        return check_ollama_status()

    @app.post("/api/ai/copilot", response_model=AICopilotResponse)
    def run_ai_copilot(req: AICopilotRequest) -> dict[str, Any]:
        """Run role-aware local AI copilot across Public, MC, or Contractor contexts."""
        issues = db.list_issues()
        selected_issue: Optional[dict[str, Any]] = None
        if req.issue_id:
            found = db.get_issue(req.issue_id)
            if found:
                selected_issue = _enrich_issue_payload(found)
        return generate_role_copilot(
            role=req.role,
            prompt=req.prompt,
            issues=issues,
            selected_issue=selected_issue,
            contractors=db.list_contractors_with_work(),
            draft_caption=req.draft_caption,
            use_ollama=req.use_ollama,
            preferred_model=req.preferred_model,
        )

    return app


app = create_app()
