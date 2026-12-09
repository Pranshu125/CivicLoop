"""Stage 1: Social platform detection, relevance gate, severity scoring & Geo-LLM geoparsing."""

from __future__ import annotations

import re
from typing import Any, Optional

import httpx

from ..geo_data import (
    DEFAULT_CENTER,
    LANDMARK_GAZETTEER,
    nearest_sensitive_poi,
    resolve_ward_for_point,
)
from ..models import GeoparseResult, PlatformType

SPAM_PATTERNS = (
    "giveaway",
    "crypto",
    "follow for follow",
    "promo code",
    "buy followers",
    "lol look at this meme",
    "subscribe to my channel",
)

CATEGORY_RULES: list[dict[str, Any]] = [
    {
        "category": "Roads & Drainage",
        "service_code": "RD-POTHOLE-01",
        "keywords": {
            "pothole": 3.0,
            "crater": 2.6,
            "sinkhole": 3.2,
            "waterlogged": 2.8,
            "waterlogging": 2.8,
            "flooded": 2.3,
            "storm drain": 2.9,
            "drain": 2.1,
            "manhole": 2.7,
            "asphalt": 2.0,
            "road": 1.4,
            "culvert": 2.4,
            "traffic": 1.1,
            "axle": 2.2,
            "bike": 1.2,
        },
        "base_severity": 0.72,
    },
    {
        "category": "Sanitation & Solid Waste",
        "service_code": "SW-DUMP-02",
        "keywords": {
            "garbage": 3.0,
            "trash": 2.8,
            "waste": 2.6,
            "dump": 2.7,
            "dumping": 2.8,
            "litter": 2.3,
            "stench": 2.4,
            "bin": 2.1,
            "stray": 1.6,
            "mosquito": 2.0,
            "rotting": 2.4,
            "sweeping": 1.8,
        },
        "base_severity": 0.68,
    },
    {
        "category": "Water Supply & Sewage",
        "service_code": "WS-LEAK-03",
        "keywords": {
            "water pipe": 3.2,
            "burst pipe": 3.3,
            "water leak": 3.0,
            "pipeline": 2.6,
            "sewage": 3.0,
            "sewer": 2.9,
            "contaminated": 3.1,
            "drinking water": 2.5,
            "overflowing sewer": 3.2,
            "tap water": 2.2,
            "leakage": 2.5,
        },
        "base_severity": 0.79,
    },
    {
        "category": "Streetlight & Power",
        "service_code": "SL-OUTAGE-04",
        "keywords": {
            "streetlight": 3.2,
            "street light": 3.2,
            "dark": 2.2,
            "pitch dark": 2.8,
            "transformer": 3.0,
            "live wire": 3.5,
            "sparking": 3.3,
            "electric pole": 3.0,
            "blackout": 2.6,
            "lamp post": 2.7,
            "unsafe at night": 2.5,
        },
        "base_severity": 0.74,
    },
    {
        "category": "Construction & Encroachment",
        "service_code": "CS-DEBRIS-05",
        "keywords": {
            "debris": 2.9,
            "rubble": 2.8,
            "encroachment": 3.1,
            "footpath": 2.4,
            "sidewalk": 2.3,
            "scaffolding": 3.0,
            "unsafe construction": 3.2,
            "excavation": 2.7,
            "barricade": 2.2,
            "blocked lane": 2.3,
        },
        "base_severity": 0.70,
    },
]

HAZARD_BOOSTERS: dict[str, float] = {
    "urgent": 0.08,
    "danger": 0.10,
    "dangerous": 0.10,
    "accident": 0.14,
    "injured": 0.15,
    "ambulance": 0.14,
    "school": 0.10,
    "hospital": 0.11,
    "sparking": 0.14,
    "collapsed": 0.12,
    "knee-deep": 0.10,
    "days": 0.05,
    "week": 0.07,
    "weeks": 0.09,
    "kids": 0.08,
}


def detect_platform(source_url: Optional[str], explicit_platform: Optional[PlatformType] = None) -> PlatformType:
    """Infer originating social platform from shared URL or fall back cleanly."""
    if explicit_platform:
        return explicit_platform
    url = (source_url or "").lower()
    if "instagram.com" in url or "instagr.am" in url or "/reel/" in url:
        return "Instagram"
    if "twitter.com" in url or "x.com" in url or "/status/" in url:
        return "X"
    if "reddit.com" in url or "redd.it" in url or "/r/" in url:
        return "Reddit"
    if "wa.me" in url or "whatsapp" in url:
        return "WhatsApp"
    return "Direct"


def _evaluate_relevance(caption_lower: str) -> tuple[bool, float, str]:
    """Filter out obvious spam/memes while admitting valid civic problem reports."""
    if any(sp in caption_lower for sp in SPAM_PATTERNS):
        return False, 0.14, "Filtered by Stage 1 Relevance Gate: promotional/spam or meme pattern."
    token_count = len(re.findall(r"[a-zA-Z0-9]+", caption_lower))
    if token_count < 3:
        return False, 0.22, "Insufficient civic context tokens for actionable dispatch."
    return True, 0.94, "Verified local civic infrastructure / neighborhood issue signal."


def _classify_category_and_severity(caption_lower: str) -> tuple[str, str, float, float]:
    """Score domain taxonomy and hazard severity (inspired by CrisisMMD / RDD2022 / TACO signals)."""
    best_rule = CATEGORY_RULES[0]
    best_score = 0.0
    for rule in CATEGORY_RULES:
        score = sum(w for kw, w in rule["keywords"].items() if kw in caption_lower)
        if score > best_score:
            best_score = score
            best_rule = rule

    if best_score == 0.0:
        relevance_conf = 0.58
    else:
        relevance_conf = min(0.98, 0.72 + best_score * 0.05)

    severity = best_rule["base_severity"]
    for token, delta in HAZARD_BOOSTERS.items():
        if token in caption_lower:
            severity += delta
    severity = round(max(0.25, min(0.98, severity)), 2)
    return best_rule["category"], best_rule["service_code"], severity, round(relevance_conf, 2)


def severity_label_from_score(score: float) -> str:
    """Convert numerical severity [0, 1] into canonical severity band."""
    if score >= 0.85:
        return "Critical"
    if score >= 0.70:
        return "High"
    if score >= 0.48:
        return "Medium"
    return "Low"


def resolve_geoparsing(
    caption: str,
    lat: Optional[float] = None,
    lon: Optional[float] = None,
    use_osm_lookup: bool = False,
) -> tuple[str, float, float, str, float]:
    """Resolve landmark phrases in caption via Geo-Knowledge gazetteer + optional OSM Nominatim."""
    if lat is not None and lon is not None:
        return (
            f"Pinned Coordinates ({lat:.4f}, {lon:.4f})",
            round(lat, 6),
            round(lon, 6),
            "EXIF GPS / User Pin",
            0.97,
        )

    lower = caption.lower()
    best_match = None
    best_len = 0
    for entry in LANDMARK_GAZETTEER:
        for alias in entry["aliases"]:
            if alias in lower and len(alias) > best_len:
                best_len = len(alias)
                best_match = entry

    if best_match is not None:
        return (
            best_match["canonical"],
            best_match["lat"],
            best_match["lon"],
            "Geo-Knowledge Gazetteer + OSM Grid",
            best_match["confidence"],
        )

    # Extract ward/sector hint even if specific landmark is missing
    sector_match = re.search(r"(?:sector|ward)\s*[-#:]?\s*(\d+)", lower)
    extracted = f"Area near {sector_match.group(0).title()}" if sector_match else "Sector 14 Corridor (Estimated)"

    if use_osm_lookup and len(caption) > 8:
        try:
            q_match = re.search(r"(?:near|at|outside|opp\.?|opposite)\s+([A-Za-z0-9\s,]{4,40})", caption, re.I)
            query = (q_match.group(1) if q_match else extracted) + ", Gurugram, India"
            with httpx.Client(timeout=2.5, headers={"User-Agent": "CivicLoop-Exhibition/1.0"}) as client:
                resp = client.get(
                    "https://nominatim.openstreetmap.org/search",
                    params={"q": query, "format": "json", "limit": 1},
                )
                if resp.status_code == 200 and resp.json():
                    top = resp.json()[0]
                    return (
                        q_match.group(1).strip() if q_match else extracted,
                        round(float(top["lat"]), 6),
                        round(float(top["lon"]), 6),
                        "OSM Nominatim Live Geocode",
                        0.84,
                    )
        except Exception:
            pass

    if sector_match:
        num = sector_match.group(1)
        if num in ("9", "09"):
            return (extracted, 28.4508, 77.0185, "Ward Polygon Centroid Fallback", 0.72)
        if num == "11":
            return (extracted, 28.4614, 77.0392, "Ward Polygon Centroid Fallback", 0.72)
        if num in ("3", "03"):
            return (extracted, 28.4516, 77.0314, "Ward Polygon Centroid Fallback", 0.72)

    return (
        extracted,
        DEFAULT_CENTER["lat"],
        DEFAULT_CENTER["lon"],
        "Default Corridor Fallback (Needs Pin Check)",
        0.55,
    )


def analyze_social_report(
    caption: str,
    source_url: Optional[str] = None,
    platform: Optional[PlatformType] = None,
    lat: Optional[float] = None,
    lon: Optional[float] = None,
    use_osm_lookup: bool = False,
) -> GeoparseResult:
    """Run complete Stage 1 analysis: platform, relevance, category, severity, geo & equity priority."""
    detected_platform = detect_platform(source_url, platform)
    caption_lower = caption.lower()

    is_relevant, rel_score, rel_reason = _evaluate_relevance(caption_lower)
    category, service_code, severity_score, cat_conf = _classify_category_and_severity(caption_lower)
    final_rel = round(min(0.99, (rel_score + cat_conf) / 2.0), 2) if is_relevant else rel_score

    landmark, r_lat, r_lon, geo_source, geo_conf = resolve_geoparsing(
        caption=caption, lat=lat, lon=lon, use_osm_lookup=use_osm_lookup
    )
    ward = resolve_ward_for_point(r_lat, r_lon)
    poi_note = nearest_sensitive_poi(r_lat, r_lon, ward)

    poi_bonus = 1.12 if poi_note else 1.0
    equity_mult = round(ward["equity_multiplier"] * poi_bonus, 2)
    calibrated_priority = round(min(1.0, severity_score * (0.78 + 0.22 * equity_mult)), 2)

    # Credibility & reply-stance heuristic (Castillo et al. 2011; Zubiaga et al. 2018)
    has_landmark = geo_conf >= 0.80
    has_specific_detail = any(w in caption_lower for w in ("since", "days", "morning", "today", "near", "gate", "pillar"))
    credibility = round(
        min(0.97, 0.62 + (0.18 if has_landmark else 0.0) + (0.12 if has_specific_detail else 0.0) + (0.04 if source_url else 0.0)),
        2,
    )
    stance = (
        "Corroborated location & incident details (+stance)"
        if credibility >= 0.80
        else "Needs second bystander or photo corroboration"
    )

    return GeoparseResult(
        is_relevant_civic_issue=is_relevant,
        relevance_score=final_rel,
        relevance_reason=rel_reason,
        category=category,
        service_code=service_code,
        severity_score=severity_score,
        severity_label=severity_label_from_score(severity_score),  # type: ignore[arg-type]
        credibility_score=credibility,
        stance_signal=stance,
        extracted_landmark=landmark,
        lat=r_lat,
        lon=r_lon,
        geo_source=geo_source,
        geo_confidence=geo_conf,
        ward_id=ward["id"],
        ward_name=ward["name"],
        equity_multiplier=equity_mult,
        equity_calibrated_priority=calibrated_priority,
        near_sensitive_poi=poi_note,
        detected_platform=detected_platform,
    )
