"""Role-aware local AI Civic Copilot backed by local Ollama + deterministic fallback."""

from __future__ import annotations

import json
import os
import re
from typing import Any, Optional

import httpx

from ..geo_data import CONTRACTORS, LANDMARK_GAZETTEER, WARDS
from .clustering import D_MAX_METERS, DELTA_T_MAX_HOURS, ALPHA_TEXT_WEIGHT, MERGE_THRESHOLD, evaluate_cluster_candidates
from .ledger import is_sla_breached
from .nlp_geo import analyze_social_report

DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434"
OLLAMA_TAGS_TIMEOUT = 1.2
OLLAMA_CHAT_TIMEOUT = 25.0
PREFERRED_MODEL_ORDER = ("qwen2.5:3b", "qwen2.5:7b", "qwen2.5:1.5b", "llama3.2:3b")

BENCHMARK_TAXONOMY: dict[str, str] = {
    "Roads & Drainage": "RDD2022:D40/D20 (Road & Storm Drain)",
    "Sanitation & Solid Waste": "TACO:Solid-Waste-Dump",
    "Water Supply & Sewage": "CrisisMMD:Infrastructure-Utility-Leak",
    "Streetlight & Power": "CrisisMMD:Power-Outage-Safety",
    "Construction & Encroachment": "BuildSafe:DOB-Sidewalk-Hazard",
}

CATEGORY_FIELD_TEMPLATES: dict[str, dict[str, str]] = {
    "Roads & Drainage": {
        "work": "Pumped stagnant rainwater, aligned storm grate collar, and compacted hot-mix patch at {landmark} ({code}).",
        "next": "Apply reflective lane striping and submit after-repair photo for citizen write-off verification.",
        "blocker": "Monitoring 2-hour asphalt cure window and peak-hour lane cones.",
    },
    "Sanitation & Solid Waste": {
        "work": "Cleared accumulated waste mound, sanitized curb perimeter, and loaded compactor transfer at {landmark} ({code}).",
        "next": "Place covered community bin liner and upload post-clearance inspection photo.",
        "blocker": "Coordinating morning compactor turnaround before school/commuter rush.",
    },
    "Water Supply & Sewage": {
        "work": "Isolated branch valve, fitted stainless repair clamp on burst line, and flushed drain at {landmark} ({code}).",
        "next": "Restore normal line pressure, run residual turbidity check, and request citizen sign-off.",
        "blocker": "Timed valve shutoff coordinated to minimize household disruption.",
    },
    "Streetlight & Power": {
        "work": "Tested feeder junction relay, replaced faulty LED drivers, and verified night lux output along {landmark} ({code}).",
        "next": "Upload dusk illumination proof photo and hand over to PendingVerification for commuter review.",
        "blocker": "None — feeder breaker insulation sealed against moisture.",
    },
    "Construction & Encroachment": {
        "work": "Removed stacked construction rubble, restored pedestrian footpath clearance, and washed curb at {landmark} ({code}).",
        "next": "Confirm barrier placement and upload cleared walkway photo for citizen closure.",
        "blocker": "None — emergency and pedestrian access corridor verified clear.",
    },
}


def _resolve_ollama_url(ollama_url: Optional[str] = None) -> str:
    """Resolve the local Ollama base URL at call time with zero external endpoints."""
    raw = ollama_url or os.environ.get("CIVICLOOP_OLLAMA_URL") or DEFAULT_OLLAMA_URL
    cleaned = raw.strip().rstrip("/")
    return cleaned or DEFAULT_OLLAMA_URL


def _pick_preferred_model(models: list[str], preferred_model: Optional[str] = None) -> Optional[str]:
    """Select preferred local Ollama model (qwen2.5:3b first for low latency)."""
    if not models:
        return None
    if preferred_model and preferred_model in models:
        return preferred_model
    for target in PREFERRED_MODEL_ORDER:
        if target in models:
            return target
        for available in models:
            if available.startswith(target):
                return available
    for available in models:
        if "qwen" in available.lower():
            return available
    return models[0]


def check_ollama_status(ollama_url: Optional[str] = None) -> dict[str, Any]:
    """Probe local Ollama /api/tags within 1.2s and report available local models."""
    base_url = _resolve_ollama_url(ollama_url)
    try:
        with httpx.Client(timeout=OLLAMA_TAGS_TIMEOUT) as client:
            resp = client.get(f"{base_url}/api/tags")
        if resp.status_code == 200:
            payload = resp.json()
            raw_models = payload.get("models", []) if isinstance(payload, dict) else []
            models = [
                str(entry.get("name") or entry.get("model"))
                for entry in raw_models
                if isinstance(entry, dict) and (entry.get("name") or entry.get("model"))
            ]
            active_model = _pick_preferred_model(models)
            label = (
                f"Local Ollama ({active_model}) + CivicLoop Rule Guard"
                if active_model
                else "Local Ollama Connected (No Models Pulled) — Deterministic AI Active"
            )
            return {
                "ollama_reachable": True,
                "models": models,
                "active_model": active_model,
                "api_key_required": False,
                "engine_label": label,
            }
    except Exception:
        pass

    return {
        "ollama_reachable": False,
        "models": [],
        "active_model": None,
        "api_key_required": False,
        "engine_label": "CivicLoop Deterministic Local AI (NLP + Spatiotemporal + Equity Engine)",
    }


def _pick_target_issue(
    issues: list[dict[str, Any]],
    selected_issue: Optional[dict[str, Any]],
) -> Optional[dict[str, Any]]:
    """Select the active issue context, defaulting to highest-urgency open incident."""
    if selected_issue is not None:
        return selected_issue
    if not issues:
        return None
    open_issues = [i for i in issues if i.get("status") != "Resolved"] or issues
    return sorted(
        open_issues,
        key=lambda i: (
            0 if i.get("status") == "Escalated" else 1,
            -float(i.get("equity_calibrated_priority") or 0.0),
            -int(i.get("report_count") or 1),
        ),
    )[0]


def _recommend_contractor(
    issue: Optional[dict[str, Any]],
    contractors: list[dict[str, Any]],
) -> Optional[dict[str, Any]]:
    """Match an empaneled institutional field crew by specialty and GIS ward."""
    pool = contractors or CONTRACTORS
    if not pool or issue is None:
        return None

    category = issue.get("category", "")
    ward_id = issue.get("ward_id", "")
    current_assigned = issue.get("assigned_contractor", "")

    def _score(crew: dict[str, Any]) -> tuple[int, int, int]:
        wards = crew.get("wards") or []
        label = f"{crew.get('name', '')} ({crew.get('code', '')})"
        specialty_pts = 10 if crew.get("specialty") == category else 0
        ward_pts = 5 if ward_id in wards else 0
        primary_pts = 2 if wards and wards[0] == ward_id else 0
        continuity_pts = 1 if current_assigned and label == current_assigned else 0
        return (specialty_pts + ward_pts + primary_pts + continuity_pts, specialty_pts, ward_pts)

    best = max(pool, key=_score)
    base_sla = int(issue.get("sla_hours") or 48)
    urgent = (
        issue.get("status") == "Escalated"
        or issue.get("severity_label") == "Critical"
        or bool(issue.get("near_sensitive_poi"))
    )
    recommended_sla = min(base_sla, 24) if urgent else base_sla

    return {
        "id": best["id"],
        "name": best["name"],
        "code": best["code"],
        "label": f"{best['name']} ({best['code']})",
        "specialty": best["specialty"],
        "recommended_sla_hours": recommended_sla,
        "reason": (
            f"Best empaneled match for {best['specialty']} covering "
            f"{issue.get('ward_name') or ward_id or 'this ward'}."
        ),
    }


def _build_public_copilot(
    prompt: str,
    issues: list[dict[str, Any]],
    selected_issue: Optional[dict[str, Any]],
    draft_caption: Optional[str],
) -> dict[str, Any]:
    """Generate citizen-focused duplicate checking, safety tips, and verification guidance."""
    caption = (draft_caption or "").strip()
    if caption:
        geo = analyze_social_report(caption=caption)
        best_match, candidates = evaluate_cluster_candidates(
            caption=caption,
            category=geo.category,
            lat=geo.lat,
            lon=geo.lon,
            image_sig=None,
            existing_issues=issues,
        )
        geo_meta = {
            "category": geo.category,
            "benchmark_taxonomy": BENCHMARK_TAXONOMY.get(geo.category, "CrisisMMD:Civic-Infra"),
            "ward_id": geo.ward_id,
            "ward_name": geo.ward_name,
            "landmark": geo.extracted_landmark,
            "severity_label": geo.severity_label,
        }
        if not geo.is_relevant_civic_issue:
            duplicate_check = {
                "action": "reject",
                "match_id": None,
                "match_code": None,
                "similarity": 0.0,
                "is_relevant": False,
                "reason": geo.relevance_reason,
                **geo_meta,
            }
            return {
                "headline": "Draft Needs Clear Landmark & Civic Context",
                "summary": (
                    f"Relevance Gate flagged this text ({geo.relevance_reason}). "
                    "Add the exact street landmark and infrastructure fault before filing."
                ),
                "recommendations": [
                    "Include a clear local landmark (e.g., Metro Pillar 42, Gandhi Nagar Gate, or IFFCO Chowk).",
                    "Specify the physical hazard (waterlogging, open manhole, waste mound, or dark streetlight).",
                    "Enable 'Keep My Identity Private' in Civic Capture if posting anonymously.",
                ],
                "suggested_contractor": None,
                "suggested_daily_log": None,
                "duplicate_check": duplicate_check,
            }

        if best_match is not None:
            duplicate_check = {
                "action": "merge",
                "match_id": best_match.master_issue_id,
                "match_code": best_match.issue_code,
                "match_title": best_match.title,
                "similarity": best_match.combined_similarity,
                "haversine_meters": best_match.haversine_meters,
                "is_relevant": True,
                **geo_meta,
            }
            return {
                "headline": f"Duplicate Cluster Match: Merge into {best_match.issue_code}",
                "summary": (
                    f"Your draft matches active Master Issue {best_match.issue_code} "
                    f"({best_match.title}) within {best_match.haversine_meters:.0f}m "
                    f"(similarity {best_match.combined_similarity:.2f}). Merging avoids duplicate "
                    "municipal tickets while boosting priority."
                ),
                "recommendations": [
                    f"Submit via Civic Capture to append your evidence directly to {best_match.issue_code}.",
                    "Attach a photo so EXIF GPS & PII blur runs automatically before public display.",
                    "Track daily contractor completion updates under the Daily Progress Log tab.",
                ],
                "suggested_contractor": None,
                "suggested_daily_log": None,
                "duplicate_check": duplicate_check,
            }

        top_sim = candidates[0].combined_similarity if candidates else 0.0
        duplicate_check = {
            "action": "create_new",
            "match_id": None,
            "match_code": None,
            "similarity": top_sim,
            "is_relevant": True,
            "equity_priority": geo.equity_calibrated_priority,
            **geo_meta,
        }
        return {
            "headline": f"New {geo.category} Ticket Ready ({geo.severity_label})",
            "summary": (
                f"No active duplicate found near {geo.extracted_landmark} in {geo.ward_name}. "
                f"Estimated equity-calibrated priority is {geo.equity_calibrated_priority:.2f}."
            ),
            "recommendations": [
                "Apply this draft to Civic Capture to create a new tracked Master Issue.",
                "Pin exact GPS coordinates on the map if the landmark is between sectors.",
                "Share a privacy-scrubbed photo to strengthen verification credibility.",
            ],
            "suggested_contractor": None,
            "suggested_daily_log": None,
            "duplicate_check": duplicate_check,
        }

    pending_verify = [i for i in issues if i.get("status") == "PendingVerification"]
    target = selected_issue or (pending_verify[0] if pending_verify else _pick_target_issue(issues, None))
    if target and target.get("status") == "PendingVerification":
        code = target.get("issue_code", "#CL")
        landmark = target.get("landmark", "the reported site")
        return {
            "headline": f"Citizen Write-Off Needed for {code}",
            "summary": (
                f"{code} ({landmark}) is awaiting citizen sign-off. "
                "Residents within 500m can verify the fix with a 1–5 rating, suggestion, and solved photo."
            ),
            "recommendations": [
                f"Inspect {landmark} in person and confirm repairs within the 500m geofence.",
                "Provide a 1–5 star rating, improvement suggestion, and final solved photo to close the ticket.",
                "Flag 'Incomplete' if drainage, lighting, or surface hazards persist to reopen the loop.",
            ],
            "suggested_contractor": None,
            "suggested_daily_log": None,
            "duplicate_check": None,
        }

    return {
        "headline": "Citizen Watch & Grievance Copilot Ready",
        "summary": (
            f"Tracking {len(issues)} civic Master Issues with {len(pending_verify)} awaiting "
            "citizen write-off. Paste a draft caption to run instant duplicate clustering."
        ),
        "recommendations": [
            "Paste a post or street complaint into Draft Caption to check for existing clusters.",
            "Review Daily Progress Logs to inspect contractor completion percentages before visiting a site.",
            "Keep 'Keep My Identity Private' enabled to mask public handles automatically.",
        ],
        "suggested_contractor": None,
        "suggested_daily_log": None,
        "duplicate_check": None,
    }


def _build_mc_copilot(
    prompt: str,
    issues: list[dict[str, Any]],
    selected_issue: Optional[dict[str, Any]],
    contractors: list[dict[str, Any]],
) -> dict[str, Any]:
    """Generate Municipal Corporator crew routing, SLA watchdog, and ward equity insights."""
    target = _pick_target_issue(issues, selected_issue)
    suggested_contractor = _recommend_contractor(target, contractors)
    escalated_count = sum(1 for i in issues if i.get("status") == "Escalated")
    breached_count = sum(1 for i in issues if is_sla_breached(i))
    action_ready_count = sum(1 for i in issues if i.get("status") == "ActionPlanReady")

    if target is None:
        return {
            "headline": "Ward Governance Command — Queue Clear",
            "summary": "No active Master Issues found in the database.",
            "recommendations": ["Monitor incoming citizen captures and SLA watchdog schedules."],
            "suggested_contractor": None,
            "suggested_daily_log": None,
            "duplicate_check": None,
        }

    code = target.get("issue_code", "#CL")
    status = target.get("status", "Dispatched")
    crew_label = suggested_contractor["label"] if suggested_contractor else "Empaneled Ward Crew"
    rec_sla = suggested_contractor["recommended_sla_hours"] if suggested_contractor else target.get("sla_hours", 48)
    poi_note = f" Sensitive POI nearby: {target['near_sensitive_poi']}." if target.get("near_sensitive_poi") else ""

    recommendations = [
        f"Assign or confirm {crew_label} with a {rec_sla}h SLA window for {code}.",
        (
            f"Address {escalated_count} escalated issue(s) (including underserved high-equity wards) ahead of routine queue."
            if escalated_count
            else "Maintain SLA compliance across active dispatches and verify daily contractor logs."
        ),
        (
            f"Authorize Open311 GeoReport dispatch on {action_ready_count} ActionPlanReady ticket(s)."
            if action_ready_count
            else f"Audit contractor daily progress ({target.get('latest_progress_percent', 0)}%) before PendingVerification handover."
        ),
    ]
    if breached_count:
        recommendations.append(f"Run SLA Watchdog check immediately: {breached_count} dispatched ticket(s) exceeded deadline.")

    return {
        "headline": f"MC Governance Brief — {code} ({status})",
        "summary": (
            f"{code} in {target.get('ward_name', 'Ward')} consolidates {target.get('report_count', 1)} "
            f"reports at equity priority {float(target.get('equity_calibrated_priority') or 0.0):.2f} "
            f"({target.get('severity_label', 'High')} severity).{poi_note} Recommended crew: {crew_label}."
        ),
        "recommendations": recommendations,
        "suggested_contractor": suggested_contractor,
        "suggested_daily_log": None,
        "duplicate_check": None,
    }


def _build_contractor_copilot(
    prompt: str,
    issues: list[dict[str, Any]],
    selected_issue: Optional[dict[str, Any]],
) -> dict[str, Any]:
    """Generate field crew action guidance and a schema-valid daily progress log draft."""
    target = _pick_target_issue(issues, selected_issue)
    if target is None:
        return {
            "headline": "Field Crew Copilot — No Active Work Orders",
            "summary": "Select an assigned work order to draft daily progress and safety checklist updates.",
            "recommendations": ["Refresh queue to view dispatched municipal work orders."],
            "suggested_contractor": None,
            "suggested_daily_log": {
                "progress_percent": 50,
                "work_completed": "Completed initial field site verification and safety perimeter setup.",
                "next_day_plan": "Execute core civil repair and upload progress photo.",
                "blockers": "None",
            },
            "duplicate_check": None,
        }

    current_pct = int(target.get("latest_progress_percent") or 20)
    status = target.get("status", "InProgress")
    if status in ("PendingVerification", "Resolved"):
        next_pct = 100
    elif current_pct >= 85:
        next_pct = min(100, current_pct + 10)
    else:
        next_pct = min(95, max(30, current_pct + 15))

    category = target.get("category", "Roads & Drainage")
    template = CATEGORY_FIELD_TEMPLATES.get(category, CATEGORY_FIELD_TEMPLATES["Roads & Drainage"])
    landmark = target.get("landmark", "assigned site")
    code = target.get("issue_code", "#CL")

    latest_update = target.get("latest_daily_update") or {}
    prior_note = str(latest_update.get("work_completed") or "").strip()
    work_completed = template["work"].format(landmark=landmark, code=code)
    next_day_plan = (
        "Upload final after-repair verification photo and hand over to citizen sign-off."
        if next_pct >= 95
        else template["next"]
    )
    blockers = template["blocker"]
    if prior_note and "school" in prior_note.lower():
        blockers = "Coordinating perimeter safety around school peak hours."

    suggested_daily_log = {
        "progress_percent": next_pct,
        "work_completed": work_completed,
        "next_day_plan": next_day_plan,
        "blockers": blockers,
    }

    return {
        "headline": f"Field Ops Draft — {code} ({status}, {current_pct}% -> {next_pct}%)",
        "summary": (
            f"Site: {landmark} ({target.get('ward_name', '')}). "
            f"Assigned crew: {target.get('assigned_contractor') or 'Field Ops Crew'}. "
            f"Prepared a {next_pct}% daily site log ready to apply."
        ),
        "recommendations": [
            f"Ensure issue state is 'InProgress' and publish today's {next_pct}% daily field log with a site photo.",
            "Keep reflective barriers and safety signage active until surface/utility curing finishes.",
            "Transition to 'PendingVerification' once complete so nearby citizens can submit rating + solved proof photo.",
        ],
        "suggested_contractor": None,
        "suggested_daily_log": suggested_daily_log,
        "duplicate_check": None,
    }


def _parse_ollama_json(raw_text: str) -> Optional[dict[str, Any]]:
    """Parse JSON content from Ollama chat output, tolerating markdown code fences."""
    cleaned = raw_text.strip()
    if not cleaned:
        return None
    if cleaned.startswith("```"):
        cleaned = re.sub(r"^```(?:json)?\s*|\s*```$", "", cleaned, flags=re.IGNORECASE | re.DOTALL).strip()
    try:
        parsed = json.loads(cleaned)
        return parsed if isinstance(parsed, dict) else None
    except ValueError:
        match = re.search(r"\{.*\}", cleaned, flags=re.DOTALL)
        if not match:
            return None
        try:
            parsed = json.loads(match.group(0))
            return parsed if isinstance(parsed, dict) else None
        except ValueError:
            return None


def _build_ollama_messages(
    role: str,
    prompt: str,
    base_output: dict[str, Any],
    target_issue: Optional[dict[str, Any]],
) -> list[dict[str, str]]:
    """Build compact grounded JSON-only messages for local Ollama chat inference."""
    context_snapshot: dict[str, Any] = {
        "role": role,
        "user_prompt": prompt or "Provide concise role-specific guidance.",
        "deterministic_headline": base_output["headline"],
        "deterministic_summary": base_output["summary"],
        "deterministic_recommendations": base_output["recommendations"],
        "geo_knowledge_context": {
            "method": "Hu et al. (2023, IJGIS) Geo-Knowledge Guided + Pattnayak et al. (2026) Lifecycle Gate",
            "clustering_gate": {
                "D_max_m": D_MAX_METERS,
                "delta_t_hours": DELTA_T_MAX_HOURS,
                "alpha_text_weight": ALPHA_TEXT_WEIGHT,
                "threshold_tau": MERGE_THRESHOLD,
            },
            "known_landmarks": [entry["canonical"] for entry in LANDMARK_GAZETTEER[:6]],
            "ward_equity_weights": [
                {"id": w["id"], "name": w["name"], "equity_multiplier": w["equity_multiplier"]}
                for w in WARDS
            ],
        },
    }
    if target_issue:
        context_snapshot["issue"] = {
            "issue_code": target_issue.get("issue_code"),
            "title": target_issue.get("title"),
            "category": target_issue.get("category"),
            "status": target_issue.get("status"),
            "ward_name": target_issue.get("ward_name"),
            "landmark": target_issue.get("landmark"),
            "severity_label": target_issue.get("severity_label"),
            "equity_calibrated_priority": target_issue.get("equity_calibrated_priority"),
            "sla_hours": target_issue.get("sla_hours"),
            "assigned_contractor": target_issue.get("assigned_contractor"),
            "latest_progress_percent": target_issue.get("latest_progress_percent"),
        }
    if base_output.get("suggested_contractor"):
        context_snapshot["suggested_contractor"] = base_output["suggested_contractor"]
    if base_output.get("suggested_daily_log"):
        context_snapshot["suggested_daily_log"] = base_output["suggested_daily_log"]
    if base_output.get("duplicate_check"):
        context_snapshot["duplicate_check"] = base_output["duplicate_check"]

    system_msg = (
        "You are CivicLoop Local AI Copilot for Indian municipal grievance resolution. "
        "Stay strictly grounded in the provided JSON facts. Never invent phone numbers, emails, "
        "private citizen names, or unempaneled contractors. Return ONLY valid JSON with keys: "
        '"headline" (string), "summary" (concise 1-2 sentences), "recommendations" (array of 2-4 concise action strings), '
        'and optionally "suggested_daily_log" (for Contractor role only).'
    )
    return [
        {"role": "system", "content": system_msg},
        {"role": "user", "content": json.dumps(context_snapshot)},
    ]


def _query_ollama_chat(
    base_url: str,
    model: str,
    messages: list[dict[str, str]],
) -> Optional[dict[str, Any]]:
    """Invoke local Ollama /api/chat with strict timeout and zero-crash error handling."""
    try:
        with httpx.Client(timeout=OLLAMA_CHAT_TIMEOUT) as client:
            resp = client.post(
                f"{base_url}/api/chat",
                json={
                    "model": model,
                    "stream": False,
                    "format": "json",
                    "keep_alive": "15m",
                    "messages": messages,
                    "options": {"temperature": 0.2, "num_ctx": 2048, "num_predict": 220},
                },
            )
        if resp.status_code != 200:
            return None
        data = resp.json()
        if not isinstance(data, dict):
            return None
        content = (data.get("message") or {}).get("content", "")
        if not isinstance(content, str):
            return None
        return _parse_ollama_json(content)
    except Exception:
        return None


def _merge_ollama_enrichment(
    role: str,
    base_output: dict[str, Any],
    ai_json: dict[str, Any],
    model_name: str,
) -> dict[str, Any]:
    """Merge validated Ollama JSON fields into the grounded deterministic response."""
    merged = dict(base_output)

    headline = ai_json.get("headline")
    if isinstance(headline, str) and headline.strip():
        merged["headline"] = headline.strip()[:160]

    summary = ai_json.get("summary")
    if isinstance(summary, str) and summary.strip():
        merged["summary"] = summary.strip()[:800]

    recs = ai_json.get("recommendations")
    if isinstance(recs, list):
        clean_recs = [str(item).strip() for item in recs if str(item).strip()][:5]
        if clean_recs:
            merged["recommendations"] = clean_recs

    if role == "Contractor" and isinstance(ai_json.get("suggested_daily_log"), dict):
        base_log = dict(merged.get("suggested_daily_log") or {})
        ai_log = ai_json["suggested_daily_log"]
        if isinstance(ai_log.get("progress_percent"), (int, float)):
            base_log["progress_percent"] = max(0, min(100, int(round(ai_log["progress_percent"]))))
        if isinstance(ai_log.get("work_completed"), str) and len(ai_log["work_completed"].strip()) >= 4:
            base_log["work_completed"] = ai_log["work_completed"].strip()[:1000]
        if isinstance(ai_log.get("next_day_plan"), str) and len(ai_log["next_day_plan"].strip()) >= 3:
            base_log["next_day_plan"] = ai_log["next_day_plan"].strip()[:500]
        if "blockers" in ai_log and ai_log["blockers"] is not None:
            base_log["blockers"] = str(ai_log["blockers"]).strip()[:400] or "None"
        merged["suggested_daily_log"] = base_log

    merged["engine_used"] = "ollama"
    merged["model_name"] = model_name
    merged["used_fallback"] = False
    return merged


def generate_role_copilot(
    role: str,
    prompt: str,
    issues: list[dict[str, Any]],
    selected_issue: Optional[dict[str, Any]],
    contractors: list[dict[str, Any]],
    draft_caption: Optional[str] = None,
    use_ollama: bool = True,
    ollama_url: Optional[str] = None,
    preferred_model: Optional[str] = None,
) -> dict[str, Any]:
    """Generate role-aware CivicLoop copilot output using local Ollama with deterministic fallback."""
    normalized_role = role if role in ("Public", "Municipal Corporator", "Contractor") else "Public"
    if normalized_role == "Municipal Corporator":
        target_issue = _pick_target_issue(issues, selected_issue)
        base_output = _build_mc_copilot(prompt, issues, selected_issue, contractors)
    elif normalized_role == "Contractor":
        target_issue = _pick_target_issue(issues, selected_issue)
        base_output = _build_contractor_copilot(prompt, issues, selected_issue)
    else:
        base_output = _build_public_copilot(prompt, issues, selected_issue, draft_caption)
        dup_id = (base_output.get("duplicate_check") or {}).get("match_id")
        target_issue = selected_issue or next((i for i in issues if i.get("id") == dup_id), None)

    result: dict[str, Any] = {
        "role": normalized_role,
        "issue_id": (selected_issue or target_issue or {}).get("id"),
        **base_output,
        "engine_used": "deterministic",
        "model_name": None,
        "used_fallback": True,
    }

    if not use_ollama:
        return result

    base_url = _resolve_ollama_url(ollama_url)
    status = check_ollama_status(ollama_url=base_url)
    if not status["ollama_reachable"] or not status["models"]:
        return result

    active_model = _pick_preferred_model(status["models"], preferred_model=preferred_model)
    if not active_model:
        return result

    messages = _build_ollama_messages(normalized_role, prompt, base_output, target_issue)
    ai_json = _query_ollama_chat(base_url, active_model, messages)
    if not ai_json:
        return result

    return _merge_ollama_enrichment(normalized_role, result, ai_json, active_model)
