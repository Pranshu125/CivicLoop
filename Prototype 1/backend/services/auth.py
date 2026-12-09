"""Signed cookie session & Public identity privacy masking helpers for CivicLoop."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
from typing import Any, Optional

from ..models import LoginRequest

SESSION_COOKIE_NAME = "civicloop_session"
_SECRET = os.environ.get("CIVICLOOP_SESSION_SECRET", "civicloop-exhibition2-session-key")


def compute_public_alias(display_name: str, keep_private: bool, role: str) -> str:
    """Return masked anonymous identifier when Public privacy mode is enabled."""
    if role == "Public" and keep_private:
        tag = hashlib.sha256(display_name.encode("utf-8")).hexdigest()[:4].upper()
        return f"Anonymous Resident #{tag}"
    return display_name.strip()


def build_session_payload(req: LoginRequest) -> dict[str, Any]:
    """Normalize authenticated session profile from LoginRequest."""
    alias = compute_public_alias(req.display_name, req.keep_private, req.role)
    return {
        "authenticated": True,
        "role": req.role,
        "display_name": req.display_name.strip(),
        "public_alias": alias,
        "department_or_ward": (req.department_or_ward or "").strip() or default_org_for_role(req.role),
        "keep_private": bool(req.role == "Public" and req.keep_private),
    }


def default_org_for_role(role: str) -> str:
    if role == "Municipal Corporator":
        return "Municipal Ward Office"
    if role == "Contractor":
        return "Registered Field Contractor"
    return "Verified Citizen"


def sign_session_token(payload: dict[str, Any]) -> str:
    """Create tamper-evident base64+HMAC token for cookie storage."""
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    b64 = base64.urlsafe_b64encode(raw).decode("ascii")
    sig = hmac.new(_SECRET.encode("utf-8"), b64.encode("ascii"), hashlib.sha256).hexdigest()
    return f"{b64}.{sig}"


def verify_session_token(token: Optional[str]) -> Optional[dict[str, Any]]:
    """Verify and decode session cookie payload, returning None if absent/invalid."""
    if not token or "." not in token:
        return None
    b64, sig = token.split(".", 1)
    expected = hmac.new(_SECRET.encode("utf-8"), b64.encode("ascii"), hashlib.sha256).hexdigest()
    if not hmac.compare_digest(sig, expected):
        return None
    try:
        raw = base64.urlsafe_b64decode(b64.encode("ascii")).decode("utf-8")
        data = json.loads(raw)
        return data if isinstance(data, dict) else None
    except Exception:
        return None
