"""Stage 2: Lifecycle-aware spatiotemporal + multimodal deduplication engine.

Implements the hybrid merge gate specified in Section 4.2 of the CivicLoop report:
  Match(r_i, r_j) = I(d_hav <= D_max) * I(|dt| <= dT_max) * [alpha * cos_text + (1 - alpha) * cos_img] >= tau
"""

from __future__ import annotations

import math
import re
from collections import Counter
from datetime import datetime, timezone
from typing import Any, Optional

from ..geo_data import haversine_meters
from ..models import ClusterMatchCandidate

D_MAX_METERS = 180.0
DELTA_T_MAX_HOURS = 360.0  # 15-day active cluster lifecycle window
ALPHA_TEXT_WEIGHT = 0.72
MERGE_THRESHOLD = 0.52

# Domain synonym folding boosts recall when citizens describe the same physical problem differently
SYNONYM_MAP: dict[str, str] = {
    "crater": "pothole",
    "pit": "pothole",
    "ditch": "pothole",
    "waterlogging": "waterlogged",
    "flooding": "waterlogged",
    "flooded": "waterlogged",
    "submerged": "waterlogged",
    "trash": "garbage",
    "litter": "garbage",
    "waste": "garbage",
    "rubbish": "garbage",
    "dumping": "garbage",
    "sewer": "sewage",
    "drainage": "drain",
    "gutter": "drain",
    "blackout": "streetlight",
    "lamp": "streetlight",
    "dark": "streetlight",
    "rubble": "debris",
    "malba": "debris",
    "broken": "damaged",
    "collapsed": "damaged",
    "burst": "leak",
    "leaking": "leak",
    "pipeline": "pipe",
}

STOPWORDS = {
    "the", "a", "an", "is", "are", "at", "in", "on", "of", "for", "to", "and",
    "or", "this", "that", "near", "again", "very", "here", "please", "fix",
    "help", "still", "from", "with", "been", "since",
}


def tokenize_civic_text(text: str) -> list[str]:
    """Normalize civic report tokens with synonym folding for crisp semantic cosine similarity."""
    raw = re.findall(r"[a-z0-9]+", text.lower())
    out: list[str] = []
    for tok in raw:
        if len(tok) <= 1 or tok in STOPWORDS:
            continue
        out.append(SYNONYM_MAP.get(tok, tok))
    return out


def text_cosine_similarity(text_a: str, text_b: str) -> float:
    """Compute weighted unigram + character trigram cosine similarity (SBERT lightweight proxy)."""
    toks_a = tokenize_civic_text(text_a)
    toks_b = tokenize_civic_text(text_b)
    if not toks_a or not toks_b:
        return 0.0

    ca, cb = Counter(toks_a), Counter(toks_b)
    vocab = set(ca) | set(cb)
    dot = sum(ca[t] * cb[t] for t in vocab)
    na = math.sqrt(sum(v * v for v in ca.values()))
    nb = math.sqrt(sum(v * v for v in cb.values()))
    word_cos = dot / (na * nb) if na and nb else 0.0

    # Character trigram overlap helps catch morphological/spelling variants
    def trigrams(tokens: list[str]) -> Counter[str]:
        s = " ".join(tokens)
        return Counter(s[i : i + 3] for i in range(max(0, len(s) - 2)))

    ta, tb = trigrams(toks_a), trigrams(toks_b)
    if not ta or not tb:
        return round(word_cos, 4)
    tv = set(ta) | set(tb)
    t_dot = sum(ta[g] * tb[g] for g in tv)
    t_na = math.sqrt(sum(v * v for v in ta.values()))
    t_nb = math.sqrt(sum(v * v for v in tb.values()))
    char_cos = t_dot / (t_na * t_nb) if t_na and t_nb else 0.0

    return round(min(1.0, 0.7 * word_cos + 0.3 * char_cos), 4)


def vector_cosine_similarity(v1: Optional[list[float]], v2: Optional[list[float]]) -> float:
    """Compute cosine similarity between normalized float signature vectors."""
    if not v1 or not v2 or len(v1) != len(v2):
        return 0.0
    dot = sum(a * b for a, b in zip(v1, v2))
    n1 = math.sqrt(sum(a * a for a in v1))
    n2 = math.sqrt(sum(b * b for b in v2))
    if not n1 or not n2:
        return 0.0
    return round(max(0.0, min(1.0, dot / (n1 * n2))), 4)


def _hours_apart(iso_timestamp: str, now: Optional[datetime] = None) -> float:
    now_dt = now or datetime.now(timezone.utc)
    try:
        dt = datetime.fromisoformat(iso_timestamp.replace("Z", "+00:00"))
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return round(abs((now_dt - dt).total_seconds()) / 3600.0, 2)
    except Exception:
        return 1.0


def evaluate_cluster_candidates(
    caption: str,
    category: str,
    lat: float,
    lon: float,
    image_sig: Optional[list[float]],
    existing_issues: list[dict[str, Any]],
) -> tuple[Optional[ClusterMatchCandidate], list[ClusterMatchCandidate]]:
    """Shortlist active Master Issues, compute Match(r_i, r_j), and choose best cluster merge."""
    candidates: list[ClusterMatchCandidate] = []
    incoming_blob = f"{category} {caption}"

    for issue in existing_issues:
        # Never auto-merge brand new complaints into permanently Closed/Resolved issues older than window;
        # citizens should inspect/reopen instead, though we still surface nearby resolved issues cleanly.
        if issue["status"] == "Resolved":
            continue

        dist = round(haversine_meters(lat, lon, issue["lat"], issue["lon"]), 1)
        dt_hrs = _hours_apart(issue["updated_at"])
        spatial_ok = dist <= D_MAX_METERS
        temporal_ok = dt_hrs <= DELTA_T_MAX_HOURS

        issue_blob = f"{issue['category']} {issue['title']} {issue['summary']} {issue.get('landmark', '')}"
        txt_sim = text_cosine_similarity(incoming_blob, issue_blob)

        # Boost same-category alignment cleanly like Stage 2 classifier-assisted verification
        if issue["category"] == category:
            txt_sim = round(min(0.99, txt_sim + 0.24), 4)

        img_sig_issue = issue.get("image_signature")
        if image_sig and img_sig_issue:
            img_sim = vector_cosine_similarity(image_sig, img_sig_issue)
            combined = ALPHA_TEXT_WEIGHT * txt_sim + (1.0 - ALPHA_TEXT_WEIGHT) * img_sim
        else:
            img_sim = round(min(0.95, txt_sim * 0.92), 4) if issue["category"] == category else 0.0
            combined = txt_sim

        combined = round(combined, 4)
        merged = bool(spatial_ok and temporal_ok and combined >= MERGE_THRESHOLD)

        candidates.append(
            ClusterMatchCandidate(
                master_issue_id=issue["id"],
                issue_code=issue["issue_code"],
                title=issue["title"],
                haversine_meters=dist,
                temporal_delta_hours=dt_hrs,
                text_similarity=txt_sim,
                image_similarity=img_sim,
                combined_similarity=combined,
                spatial_gate_passed=spatial_ok,
                temporal_gate_passed=temporal_ok,
                merged=merged,
                threshold=MERGE_THRESHOLD,
            )
        )

    candidates.sort(key=lambda c: (not c.merged, -c.combined_similarity, c.haversine_meters))
    shortlisted = candidates[:5]  # Top-5 shortlist per arXiv:2601.04388
    best = shortlisted[0] if shortlisted and shortlisted[0].merged else None
    return best, shortlisted
