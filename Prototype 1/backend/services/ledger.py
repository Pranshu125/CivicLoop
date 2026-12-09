"""Stage 4: Canonical 8-State Progress Ledger, SLA Escalation & Proof-of-Fix Verification."""

from __future__ import annotations

from datetime import datetime, timezone
from typing import Any

from ..models import ALLOWED_TRANSITIONS, CANONICAL_STAGE_ORDER


def validate_transition(current_status: str, target_status: str) -> None:
    """Enforce the canonical 8-state ledger transition graph."""
    if current_status == target_status:
        return
    allowed = ALLOWED_TRANSITIONS.get(current_status, set())
    if target_status not in allowed:
        raise ValueError(
            f"Invalid state transition '{current_status}' -> '{target_status}'. Allowed: {sorted(allowed)}"
        )


def stage_number_for_status(status: str) -> int:
    """Return 1-based milestone step (1..8) for progress indicators."""
    return CANONICAL_STAGE_ORDER.get(status, 1)


def is_sla_breached(issue: dict[str, Any], now: datetime | None = None) -> bool:
    """Check whether an open/dispatched issue has exceeded its institutional SLA deadline."""
    if issue["status"] not in ("Dispatched",):
        return False
    deadline_str = issue.get("sla_deadline")
    if not deadline_str:
        return False
    ref = now or datetime.now(timezone.utc)
    try:
        dt = datetime.fromisoformat(deadline_str.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return ref > dt
    except Exception:
        return False
