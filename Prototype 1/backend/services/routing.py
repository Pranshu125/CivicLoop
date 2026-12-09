"""Stage 3: Dual-Track Action Plan Synthesizer, Ward GIS Matcher & Open311 Payload Builder."""

from __future__ import annotations

import html
from datetime import datetime, timedelta, timezone
from typing import Any, Optional

from ..geo_data import find_organization, resolve_ward_for_point
from ..models import DispatchPayloadResponse

CATEGORY_SAFETY_TIPS: dict[str, list[str]] = {
    "Roads & Drainage": [
        "Place reflective hazard cone or temporary warning ribbon ahead of submerged crater.",
        "Alert two-wheeler commuters and school vans on neighborhood WhatsApp / RWA channel.",
        "Capture wide-angle drainage flow photo after rain stops for PWD / Ward Engineer.",
    ],
    "Sanitation & Solid Waste": [
        "Document dumping vehicle timing or recurring waste source without confronting individuals.",
        "Coordinate RWA interim covered bin placement with GreenWard Zero-Waste volunteers.",
        "Verify cleared site hygiene 24h after municipal compactor pickup.",
    ],
    "Water Supply & Sewage": [
        "Advise nearby households to boil tap water until Board tests residual chlorine levels.",
        "Mark slippery flooded stretch near curb or valve pit to prevent pedestrian falls.",
        "Log water pressure restoration time with local JalMitra volunteer coordinators.",
    ],
    "Streetlight & Power": [
        "Mark dark corridor locations and pole asset numbers on evening commuter safety map.",
        "Report any exposed cabling immediately to emergency DISCOM helpline before approaching.",
        "Verify nighttime lux restoration via evening photo once crew replaces luminaire.",
    ],
    "Construction & Encroachment": [
        "Flag blocked pedestrian sidewalk so schoolchildren & wheelchair users take marked detour.",
        "Cross-reference site permit board photo against BuildSafe public construction registry.",
        "Re-check clear footpath width after enforcement notice period expires.",
    ],
}


def build_dual_track_action_plan(
    issue_code: str,
    title: str,
    category: str,
    ward_id: str,
    report_count: int,
    near_poi: Optional[str] = None,
) -> dict[str, Any]:
    """Generate both Institutional and Community tracks anchored to Ward GIS & Org RAG directory."""
    org = find_organization(category=category, ward_id=ward_id)
    sla_hours = int(org["sla_hours"])

    official_steps = [
        {
            "label": f"Consolidate {report_count} social report(s) into geo-verified evidence dossier for {issue_code}.",
            "completed": True,
        },
        {
            "label": f"Dispatch Open311 GeoReport ({org['service_code']}) & official email to {org['name']}.",
            "completed": False,
        },
        {
            "label": f"Confirm field crew assignment & ETA disclosure within {sla_hours}h SLA window.",
            "completed": False,
        },
        {
            "label": f"Upload repair proof photo & trigger nearby citizen verification ({org['civic_ngo']} observer).",
            "completed": False,
        },
    ]

    safety_items = CATEGORY_SAFETY_TIPS.get(category, CATEGORY_SAFETY_TIPS["Roads & Drainage"])
    community_steps = [{"label": tip, "completed": idx == 0} for idx, tip in enumerate(safety_items)]
    if near_poi:
        community_steps.insert(
            0,
            {
                "label": f"Priority Sensitive Zone Alert: notify facility desk at {near_poi}.",
                "completed": True,
            },
        )

    return {
        "org": org,
        "sla_hours": sla_hours,
        "official_steps": official_steps,
        "community_steps": community_steps,
    }


def generate_dispatch_payload(issue: dict[str, Any], action_plan: dict[str, Any]) -> DispatchPayloadResponse:
    """Create a standards-compliant Open311 GeoReport v2 payload + fallback email brief."""
    ward = resolve_ward_for_point(issue["lat"], issue["lon"])
    org = find_organization(issue["category"], ward["id"])
    ticket_ref = issue.get("ticket_ref") or f"OPEN311-{ward['code']}-{issue['issue_code'].split('-')[-1]}"

    description = (
        f"[{issue['issue_code']}] {issue['title']} | "
        f"{issue['report_count']} citizen social posts consolidated | "
        f"Landmark: {issue['landmark']} | "
        f"Severity: {issue['severity_label']} ({issue['severity_score']:.2f}) | "
        f"Equity Priority: {issue['equity_calibrated_priority']:.2f}."
    )

    open311_payload = {
        "jurisdiction_id": f"city.{ward['code'].lower()}",
        "service_request_id": ticket_ref,
        "service_code": org["service_code"],
        "service_name": issue["category"],
        "status": "open" if issue["status"] != "Resolved" else "closed",
        "lat": issue["lat"],
        "long": issue["lon"],
        "address_string": f"{issue['landmark']}, {ward['name']}",
        "description": description,
        "requested_datetime": issue["created_at"],
        "updated_datetime": issue["updated_at"],
        "agency_responsible": org["name"],
        "expected_sla_hours": action_plan["sla_hours"],
        "source_posts_consolidated": issue["report_count"],
        "media_url": [r["image_url"] for r in issue.get("reports", []) if r.get("image_url")][:5],
    }

    email_subject = f"[CivicLoop Official Grievance {issue['issue_code']}] {issue['category']} — {issue['landmark']} (SLA {action_plan['sla_hours']}h)"
    official_lines = "\n".join(
        f"  - [{'x' if s['completed'] else ' '}] {s['label']}"
        for s in action_plan["official_steps"]
    )
    community_lines = "\n".join(
        f"  - [{'x' if s['completed'] else ' '}] {s['label']}"
        for s in action_plan["community_steps"]
    )

    email_body = (
        f"To: {org['name']} ({org['official_email']})\n"
        f"CC (Escalation Watch): {org['escalation_org']}\n"
        f"Open311 Ref: {ticket_ref}\n\n"
        f"Summary:\n"
        f"{issue['report_count']} independent citizen posts have been verified and consolidated into Master Issue {issue['issue_code']}.\n"
        f"Location: {issue['landmark']} ({issue['lat']:.5f}, {issue['lon']:.5f}) in {ward['name']}\n"
        f"Severity / Equity Score: {issue['severity_score']:.2f} ({issue['severity_label']}) / Priority {issue['equity_calibrated_priority']:.2f}\n\n"
        f"Official Action Checklist:\n{official_lines}\n\n"
        f"Parallel Community Safety Steps ({org['civic_ngo']}):\n{community_lines}\n\n"
        f"Generated by CivicLoop — Institutional Role Routing Only (No Private Reporter PII Exposed)."
    )

    return DispatchPayloadResponse(
        ticket_ref=ticket_ref,
        open311_payload=open311_payload,
        email_subject=email_subject,
        email_body=email_body,
        primary_org_name=org["name"],
        primary_org_handle=org["official_handle"],
        escalation_org_name=org["escalation_org"],
    )


def compute_sla_deadline_iso(sla_hours: int, start_iso: Optional[str] = None) -> str:
    """Compute ISO timestamp when SLA expires."""
    base = datetime.now(timezone.utc)
    if start_iso:
        try:
            base = datetime.fromisoformat(start_iso.replace("Z", "+00:00"))
            if base.tzinfo is None:
                base = base.replace(tzinfo=timezone.utc)
        except Exception:
            pass
    return (base + timedelta(hours=sla_hours)).isoformat().replace("+00:00", "Z")


def render_printable_dossier_html(issue: dict[str, Any], dispatch: DispatchPayloadResponse) -> str:
    """Render an official printable Urban Blueprint HTML Grievance Dossier."""
    e = html.escape
    ap = issue["action_plan"]
    rows_reports = "".join(
        f"<tr><td>{e(r['platform'])}</td><td>{e(r['author_handle'])}</td><td>{e(r['caption'])}</td><td>{r['credibility_score']:.2f}</td></tr>"
        for r in issue.get("reports", [])
    )
    rows_timeline = "".join(
        f"<tr><td>{e(ev['created_at'])}</td><td><strong>{e(ev['status'])}</strong></td><td>{e(ev['actor_name'])} ({e(ev['actor_role'])})</td><td>{e(ev['note'])}</td></tr>"
        for ev in issue.get("timeline", [])
    )
    official_li = "".join(
        f"<li>{'[Done]' if s['completed'] else '[Pending]'} {e(s['label'])}</li>"
        for s in ap["official_steps"]
    )
    comm_li = "".join(
        f"<li>{'[Done]' if s['completed'] else '[Pending]'} {e(s['label'])}</li>"
        for s in ap["community_steps"]
    )

    return f"""<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8"/>
<title>CivicLoop Official Grievance Dossier — {e(issue['issue_code'])}</title>
<style>
  body {{ font-family: "Segoe UI", system-ui, sans-serif; color: #1E293B; margin: 28px; background: #F8FAFC; }}
  .sheet {{ max-width: 900px; margin: 0 auto; background: #FFF; border: 1px solid #CBD5E1; border-radius: 10px; overflow: hidden; }}
  .hdr {{ background: #0F172A; color: #FFF; padding: 20px 24px; border-bottom: 4px solid #10B981; }}
  .hdr small {{ color: #38BDF8; text-transform: uppercase; letter-spacing: .08em; font-weight: 700; }}
  .hdr h1 {{ margin: 6px 0 4px; font-size: 20px; }}
  .meta {{ display: grid; grid-template-columns: repeat(4, 1fr); gap: 10px; padding: 16px 24px; background: #F1F5F9; border-bottom: 1px solid #E2E8F0; font-size: 13px; }}
  .sec {{ padding: 16px 24px; border-bottom: 1px solid #E2E8F0; }}
  h2 {{ font-size: 14px; color: #0284C7; text-transform: uppercase; margin: 0 0 10px; }}
  table {{ width: 100%; border-collapse: collapse; font-size: 12.5px; }}
  th, td {{ border: 1px solid #E2E8F0; padding: 7px 9px; text-align: left; vertical-align: top; }}
  th {{ background: #0F172A; color: #FFF; }}
  pre {{ background: #0F172A; color: #E2E8F0; padding: 12px; border-radius: 6px; font-size: 11.5px; overflow-x: auto; }}
  @media print {{ body {{ margin: 0; background: #FFF; }} .no-print {{ display: none; }} }}
</style>
</head>
<body>
<div class="sheet">
  <div class="hdr">
    <small>CivicLoop Official Grievance &amp; Action Plan Dossier</small>
    <h1>{e(issue['issue_code'])} — {e(issue['title'])}</h1>
    <div>Open311 Ref: <strong>{e(dispatch.ticket_ref)}</strong> &bull; Ward: {e(issue['ward_name'])}</div>
  </div>
  <div class="meta">
    <div><strong>Status</strong><br/>{e(issue['status'])}</div>
    <div><strong>Consolidated Posts</strong><br/>{issue['report_count']} Reports</div>
    <div><strong>Severity / Equity</strong><br/>{issue['severity_score']:.2f} ({e(issue['severity_label'])}) / {issue['equity_calibrated_priority']:.2f}</div>
    <div><strong>Coordinates</strong><br/>{issue['lat']:.5f}, {issue['lon']:.5f}</div>
  </div>
  <div class="sec">
    <h2>1. Routed Responsible Institutions (Anti-Doxxing Safe)</h2>
    <p><strong>Primary Department:</strong> {e(dispatch.primary_org_name)} ({e(dispatch.primary_org_handle)})<br/>
       <strong>Escalation Watch:</strong> {e(dispatch.escalation_org_name)}<br/>
       <strong>Location &amp; Landmark:</strong> {e(issue['landmark'])}</p>
    <strong>Official Institutional Steps</strong><ul>{official_li}</ul>
    <strong>Community &amp; Volunteer Safety Checklist</strong><ul>{comm_li}</ul>
  </div>
  <div class="sec">
    <h2>2. Consolidated Citizen Social Media Evidence</h2>
    <table><thead><tr><th>Platform</th><th>Handle</th><th>Report Summary / Excerpt</th><th>Credibility</th></tr></thead><tbody>{rows_reports}</tbody></table>
  </div>
  <div class="sec">
    <h2>3. Auditable 8-State Progress Ledger</h2>
    <table><thead><tr><th>Timestamp (UTC)</th><th>State</th><th>Actor</th><th>Note</th></tr></thead><tbody>{rows_timeline}</tbody></table>
  </div>
  <div class="sec">
    <h2>4. Open311 GeoReport v2 Payload</h2>
    <pre>{e(__import__('json').dumps(dispatch.open311_payload, indent=2))}</pre>
    <p class="no-print"><button onclick="window.print()" style="padding:8px 16px;background:#0284C7;color:#fff;border:none;border-radius:6px;cursor:pointer;font-weight:700;">Print / Save as PDF</button></p>
  </div>
</div>
</body>
</html>"""
