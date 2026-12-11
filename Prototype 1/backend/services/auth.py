"""Password hashing, signed cookie session, and privacy masking helpers for CivicLoop."""

from __future__ import annotations

import base64
import hashlib
import hmac
import json
import os
import secrets
from typing import Any, Optional

SESSION_COOKIE_NAME = "civicloop_session"
_SECRET = os.environ.get("CIVICLOOP_SESSION_SECRET", "civicloop-exhibition2-session-key")
HEAD_OFFICE_PROVISION_KEY = os.environ.get("CIVICLOOP_HEAD_OFFICE_KEY", "CIVICLOOP-HO-2026")


def hash_password(password: str, salt: Optional[str] = None) -> tuple[str, str]:
    """Derive a salted PBKDF2-HMAC-SHA256 digest for password storage."""
    clean_salt = salt or secrets.token_hex(16)
    dk = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), clean_salt.encode("utf-8"), 120_000)
    return clean_salt, dk.hex()


def verify_password(password: str, salt: str, expected_hex: str) -> bool:
    """Verify password against stored salt + PBKDF2-HMAC-SHA256 hex digest."""
    _, derived = hash_password(password, salt=salt)
    return hmac.compare_digest(derived, expected_hex)


def compute_public_alias(display_name: str, keep_private: bool, role: str) -> str:
    """Return masked anonymous identifier when Public privacy mode is enabled."""
    if role == "Public" and keep_private:
        tag = hashlib.sha256(display_name.encode("utf-8")).hexdigest()[:4].upper()
        return f"Anonymous Resident #{tag}"
    return display_name.strip()


def default_org_for_role(role: str) -> str:
    if role == "Municipal Corporator":
        return "Municipal Ward Office"
    if role == "Contractor":
        return "Registered Field Contractor"
    return "Verified Citizen"


def build_session_from_account(account: dict[str, Any]) -> dict[str, Any]:
    """Normalize authenticated session profile from SQLite accounts row."""
    role = account["role"]
    display_name = account["display_name"].strip()
    keep_private = bool(role == "Public" and account.get("keep_private"))
    org = (account.get("department_or_ward") or "").strip() or default_org_for_role(role)
    payload: dict[str, Any] = {
        "authenticated": True,
        "account_id": account["id"],
        "username": account["username"],
        "role": role,
        "display_name": display_name,
        "public_alias": compute_public_alias(display_name, keep_private, role),
        "department_or_ward": org,
        "keep_private": keep_private,
    }
    if role == "Contractor":
        payload["contractor_firm"] = org
    return payload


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
