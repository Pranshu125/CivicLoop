"""Ward GIS boundaries, Geo-Knowledge gazetteer, and institutional org directory."""

from __future__ import annotations

import math
from typing import Any, Optional

DEFAULT_CENTER = {"lat": 28.4595, "lon": 77.0266}

# Civic Wards modeled around Sector 14 / Gurugram Metro Corridor (anchored to #CL-2041)
WARDS: list[dict[str, Any]] = [
    {
        "id": "ward-14",
        "name": "Ward 14 — Sector 14 & Metro Corridor",
        "code": "W14",
        "baseline_reporting_index": 0.92,
        "equity_multiplier": 1.04,
        "median_income_quartile": "Q3 (Mixed Urban)",
        "polygon": [
            [28.4545, 77.0200],
            [28.4545, 77.0335],
            [28.4655, 77.0335],
            [28.4655, 77.0200],
        ],
        "centroid": [28.4598, 77.0268],
        "sensitive_pois": [
            {"name": "Sector 14 Metro Feeder Crossing", "lat": 28.4595, "lon": 77.0266, "type": "transit"},
            {"name": "DAV Public School Sector 14", "lat": 28.4622, "lon": 77.0289, "type": "school"},
        ],
    },
    {
        "id": "ward-09",
        "name": "Ward 9 — Gandhi Nagar & Canal Belt",
        "code": "W09",
        "baseline_reporting_index": 0.41,
        "equity_multiplier": 1.38,
        "median_income_quartile": "Q1 (Underserved Priority)",
        "polygon": [
            [28.4450, 77.0120],
            [28.4450, 77.0240],
            [28.4545, 77.0240],
            [28.4545, 77.0120],
        ],
        "centroid": [28.4502, 77.0184],
        "sensitive_pois": [
            {"name": "Govt Sr. Sec. School (Gandhi Nagar)", "lat": 28.4508, "lon": 77.0185, "type": "school"},
            {"name": "Urban Primary Health Clinic W09", "lat": 28.4492, "lon": 77.0168, "type": "clinic"},
        ],
    },
    {
        "id": "ward-11",
        "name": "Ward 11 — Udyog Vihar Industrial Edge",
        "code": "W11",
        "baseline_reporting_index": 0.64,
        "equity_multiplier": 1.21,
        "median_income_quartile": "Q2 (Transit & Worker Zone)",
        "polygon": [
            [28.4545, 77.0335],
            [28.4545, 77.0465],
            [28.4660, 77.0465],
            [28.4660, 77.0335],
        ],
        "centroid": [28.4605, 77.0398],
        "sensitive_pois": [
            {"name": "IFFCO Chowk Night Bus Stop", "lat": 28.4614, "lon": 77.0392, "type": "transit"},
        ],
    },
    {
        "id": "ward-03",
        "name": "Ward 3 — Old Civil Lines & Hospital Precinct",
        "code": "W03",
        "baseline_reporting_index": 0.78,
        "equity_multiplier": 1.15,
        "median_income_quartile": "Q2 (Dense Core)",
        "polygon": [
            [28.4450, 77.0240],
            [28.4450, 77.0380],
            [28.4545, 77.0380],
            [28.4545, 77.0240],
        ],
        "centroid": [28.4500, 77.0310],
        "sensitive_pois": [
            {"name": "District Civil Hospital Gate 2", "lat": 28.4516, "lon": 77.0314, "type": "hospital"},
        ],
    },
]

# Offline Geo-Knowledge Landmark Gazetteer (Hu et al., 2023)
LANDMARK_GAZETTEER: list[dict[str, Any]] = [
    {
        "aliases": ["metro pillar 42", "pillar 42", "sector 14 main rd", "sector 14 main road", "sector 14"],
        "canonical": "Near Metro Pillar 42, Sector 14 Main Rd",
        "lat": 28.4595,
        "lon": 77.0266,
        "ward_id": "ward-14",
        "confidence": 0.94,
    },
    {
        "aliases": ["sector 14 market", "dav school", "hudda market 14", "huda market 14"],
        "canonical": "Sector 14 Market Gate / DAV School Rd",
        "lat": 28.4622,
        "lon": 77.0289,
        "ward_id": "ward-14",
        "confidence": 0.91,
    },
    {
        "aliases": ["old delhi road", "sector 14 junction", "anaj mandi"],
        "canonical": "Old Delhi Rd & Sector 14 Junction",
        "lat": 28.4568,
        "lon": 77.0234,
        "ward_id": "ward-14",
        "confidence": 0.88,
    },
    {
        "aliases": ["gandhi nagar", "govt school", "ward 9", "canal road", "canal rd", "ward nine"],
        "canonical": "Gandhi Nagar Govt School Gate, Canal Rd",
        "lat": 28.4508,
        "lon": 77.0185,
        "ward_id": "ward-09",
        "confidence": 0.92,
    },
    {
        "aliases": ["primary health clinic", "clinic chowk", "gandhi nagar east"],
        "canonical": "Urban Primary Health Clinic, Ward 9",
        "lat": 28.4492,
        "lon": 77.0168,
        "ward_id": "ward-09",
        "confidence": 0.89,
    },
    {
        "aliases": ["udyog vihar", "iffco chowk", "iffco", "phase 2 gate", "ward 11"],
        "canonical": "IFFCO Chowk Feeder / Udyog Vihar Edge",
        "lat": 28.4614,
        "lon": 77.0392,
        "ward_id": "ward-11",
        "confidence": 0.92,
    },
    {
        "aliases": ["civil hospital", "hospital gate 2", "civil lines", "ward 3"],
        "canonical": "District Civil Hospital Gate 2, Civil Lines",
        "lat": 28.4516,
        "lon": 77.0314,
        "ward_id": "ward-03",
        "confidence": 0.93,
    },
    {
        "aliases": ["fountain chowk", "old sadar", "sadar bazar", "sadar bazaar"],
        "canonical": "Fountain Chowk, Old Sadar Crossing",
        "lat": 28.4481,
        "lon": 77.0286,
        "ward_id": "ward-03",
        "confidence": 0.89,
    },
]

# Institutional Directory ONLY (Enforces Anti-Doxxing Safeguard #1 — never routes to private citizens)
ORGANIZATIONS: list[dict[str, Any]] = [
    {
        "id": "org-roads-w14",
        "name": "Municipal Roads & Drainage Dept (Ward 14)",
        "category": "Roads & Drainage",
        "service_code": "RD-POTHOLE-01",
        "ward_ids": ["ward-14", "ward-03"],
        "open311_endpoint": "https://open311.city.gov/georeport/v2/requests.json",
        "official_handle": "@CityRoads_W14",
        "official_email": "roads-ward14@civicmunicipality.gov",
        "sla_hours": 48,
        "escalation_org": "City Chief Engineer + Road Safety Civic Forum (NGO)",
        "civic_ngo": "SafeStreets Citizen Collective",
    },
    {
        "id": "org-sanitation-all",
        "name": "Municipal Solid Waste & Sanitation Directorate",
        "category": "Sanitation & Solid Waste",
        "service_code": "SW-DUMP-02",
        "ward_ids": ["ward-09", "ward-14", "ward-03", "ward-11"],
        "open311_endpoint": "https://open311.city.gov/georeport/v2/requests.json",
        "official_handle": "@CleanCity_Sanitation",
        "official_email": "sanitation-dispatch@civicmunicipality.gov",
        "sla_hours": 24,
        "escalation_org": "Joint Commissioner (Swachhata) + GreenWard NGO",
        "civic_ngo": "GreenWard Zero-Waste Volunteers",
    },
    {
        "id": "org-water-board",
        "name": "Metropolitan Water Supply & Sewage Board",
        "category": "Water Supply & Sewage",
        "service_code": "WS-LEAK-03",
        "ward_ids": ["ward-14", "ward-09", "ward-03", "ward-11"],
        "open311_endpoint": "https://open311.city.gov/georeport/v2/requests.json",
        "official_handle": "@MetroWaterBoard",
        "official_email": "emergency-mains@metrowaterboard.gov",
        "sla_hours": 24,
        "escalation_org": "Chief Hydraulic Engineer + JalMitra Community Watch",
        "civic_ngo": "JalMitra Civic Water Alliance",
    },
    {
        "id": "org-power-light",
        "name": "City Streetlight & Power DISCOM Safety Desk",
        "category": "Streetlight & Power",
        "service_code": "SL-OUTAGE-04",
        "ward_ids": ["ward-11", "ward-14", "ward-09", "ward-03"],
        "open311_endpoint": "https://open311.city.gov/georeport/v2/requests.json",
        "official_handle": "@CityDISCOM_Care",
        "official_email": "streetlight-faults@citydiscom.gov",
        "sla_hours": 36,
        "escalation_org": "Electrical Safety Ombudsman + SafeCommute NGO",
        "civic_ngo": "SafeNight Commuter Network",
    },
    {
        "id": "org-buildsafe",
        "name": "Town Planning & Construction Safety Enforcement Cell",
        "category": "Construction & Encroachment",
        "service_code": "CS-DEBRIS-05",
        "ward_ids": ["ward-03", "ward-11", "ward-14", "ward-09"],
        "open311_endpoint": "https://open311.city.gov/georeport/v2/requests.json",
        "official_handle": "@BuildSafe_Enforcement",
        "official_email": "enforcement-permits@civicmunicipality.gov",
        "sla_hours": 48,
        "escalation_org": "Municipal Vigilance Wing + Urban Commons Trust",
        "civic_ngo": "Pedestrian First Trust (NGO)",
    },
]

# Empaneled Municipal Field Contractors (Strictly institutional contractors, never private individuals)
CONTRACTORS: list[dict[str, Any]] = [
    {
        "id": "contr-w14-roads",
        "name": "MetroRoads Infra Crew #B",
        "code": "CONTR-W14-089",
        "specialty": "Roads & Drainage",
        "wards": ["ward-14", "ward-03"],
    },
    {
        "id": "contr-w09-sanit",
        "name": "Swachhata Rapid Sanitation Ops",
        "code": "CONTR-W09-042",
        "specialty": "Sanitation & Solid Waste",
        "wards": ["ward-09", "ward-14", "ward-03", "ward-11"],
    },
    {
        "id": "contr-w11-power",
        "name": "Apex Electrical DISCOM Van #4",
        "code": "CONTR-W11-118",
        "specialty": "Streetlight & Power",
        "wards": ["ward-11", "ward-14", "ward-09", "ward-03"],
    },
    {
        "id": "contr-water-clamp",
        "name": "Metro Water Emergency Clamp Team",
        "code": "CONTR-W14-205",
        "specialty": "Water Supply & Sewage",
        "wards": ["ward-14", "ward-09", "ward-03", "ward-11"],
    },
    {
        "id": "contr-debris-loader",
        "name": "Municipal Debris Loader Unit #2",
        "code": "CONTR-W03-019",
        "specialty": "Construction & Encroachment",
        "wards": ["ward-03", "ward-11", "ward-14", "ward-09"],
    },
]


def default_contractor_for_category(category: str) -> str:
    """Return default empaneled contractor display label for an issue category."""
    for c in CONTRACTORS:
        if c["specialty"] == category:
            return f"{c['name']} ({c['code']})"
    return f"{CONTRACTORS[0]['name']} ({CONTRACTORS[0]['code']})"


def haversine_meters(lat1: float, lon1: float, lat2: float, lon2: float) -> float:
    """Compute exact WGS84 surface distance in meters between two coordinates."""
    r = 6_371_000.0
    phi1, phi2 = math.radians(lat1), math.radians(lat2)
    d_phi = math.radians(lat2 - lat1)
    d_lam = math.radians(lon2 - lon1)
    a = (
        math.sin(d_phi / 2.0) ** 2
        + math.cos(phi1) * math.cos(phi2) * math.sin(d_lam / 2.0) ** 2
    )
    return 2.0 * r * math.atan2(math.sqrt(a), math.sqrt(1.0 - a))


def _point_in_polygon(lat: float, lon: float, polygon: list[list[float]]) -> bool:
    """Ray-casting check for whether (lat, lon) falls inside a ward polygon."""
    inside = False
    n = len(polygon)
    for i in range(n):
        x1, y1 = polygon[i]
        x2, y2 = polygon[(i + 1) % n]
        if ((y1 > lon) != (y2 > lon)) and (
            lat < (x2 - x1) * (lon - y1) / ((y2 - y1) or 1e-12) + x1
        ):
            inside = not inside
    return inside


def resolve_ward_for_point(lat: float, lon: float) -> dict[str, Any]:
    """Return matching GIS ward via polygon intersection or nearest centroid fallback."""
    for ward in WARDS:
        if _point_in_polygon(lat, lon, ward["polygon"]):
            return ward
    return min(
        WARDS,
        key=lambda w: haversine_meters(lat, lon, w["centroid"][0], w["centroid"][1]),
    )


def nearest_sensitive_poi(lat: float, lon: float, ward: dict[str, Any], max_meters: float = 450.0) -> Optional[str]:
    """Identify nearby school, clinic, or transit hub for equity/safety boost."""
    best_name: Optional[str] = None
    best_dist = max_meters
    for poi in ward.get("sensitive_pois", []):
        dist = haversine_meters(lat, lon, poi["lat"], poi["lon"])
        if dist <= best_dist:
            best_dist = dist
            best_name = f"{poi['name']} ({int(round(dist))}m away)"
    return best_name


def find_organization(category: str, ward_id: str) -> dict[str, Any]:
    """Lookup authoritative municipal department/NGO for (category, ward_id)."""
    candidates = [org for org in ORGANIZATIONS if org["category"] == category]
    for org in candidates:
        if ward_id in org["ward_ids"]:
            return org
    if candidates:
        return candidates[0]
    return ORGANIZATIONS[0]
