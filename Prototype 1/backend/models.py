"""Pydantic schemas and canonical state definitions for CivicLoop."""

from __future__ import annotations

from typing import Any, Literal, Optional
from pydantic import BaseModel, Field, field_validator

IssueStatus = Literal[
    "Collected",
    "Clustered",
    "ActionPlanReady",
    "Dispatched",
    "Acknowledged",
    "Escalated",
    "InProgress",
    "PendingVerification",
    "Resolved",
    "Reopened",
]

PlatformType = Literal["Instagram", "X", "Reddit", "WhatsApp", "Direct"]
UserRole = Literal["Municipal Corporator", "Contractor", "Public"]

CANONICAL_STAGE_ORDER: dict[str, int] = {
    "Collected": 1,
    "Clustered": 2,
    "ActionPlanReady": 3,
    "Dispatched": 4,
    "Acknowledged": 5,
    "Escalated": 5,
    "InProgress": 6,
    "PendingVerification": 7,
    "Reopened": 6,
    "Resolved": 8,
}

ALLOWED_TRANSITIONS: dict[str, set[str]] = {
    "Collected": {"Clustered"},
    "Clustered": {"ActionPlanReady"},
    "ActionPlanReady": {"Dispatched"},
    "Dispatched": {"Acknowledged", "Escalated", "InProgress"},
    "Escalated": {"Acknowledged", "InProgress"},
    "Acknowledged": {"InProgress", "PendingVerification", "Escalated"},
    "InProgress": {"PendingVerification", "Escalated"},
    "PendingVerification": {"Resolved", "Reopened"},
    "Reopened": {"InProgress", "PendingVerification"},
    "Resolved": {"Reopened"},
}


class GeoparseRequest(BaseModel):
    """Preview geoparsing & VLM classification before submitting a report."""

    caption: str = Field(..., min_length=4, max_length=2000)
    source_url: Optional[str] = Field(default=None, max_length=500)
    platform: Optional[PlatformType] = None
    lat: Optional[float] = Field(default=None, ge=-90.0, le=90.0)
    lon: Optional[float] = Field(default=None, ge=-180.0, le=180.0)
    use_osm_lookup: bool = False

    @field_validator("source_url")
    @classmethod
    def _validate_source_url(cls, value: Optional[str]) -> Optional[str]:
        if value is None:
            return None
        cleaned = value.strip()
        if not cleaned:
            return None
        if not cleaned.lower().startswith(("http://", "https://")):
            raise ValueError("source_url must start with http:// or https://")
        return cleaned


class GeoparseResult(BaseModel):
    """Output of Stage 1 multimodal extraction, relevance & geo-grounding."""

    is_relevant_civic_issue: bool
    relevance_score: float
    relevance_reason: str
    category: str
    service_code: str
    severity_score: float
    severity_label: Literal["Low", "Medium", "High", "Critical"]
    credibility_score: float
    stance_signal: str
    extracted_landmark: str
    lat: float
    lon: float
    geo_source: str
    geo_confidence: float
    ward_id: str
    ward_name: str
    equity_multiplier: float
    equity_calibrated_priority: float
    near_sensitive_poi: Optional[str] = None
    detected_platform: PlatformType


class ClusterMatchCandidate(BaseModel):
    """Explainable scoring output for Stage 2 spatiotemporal + semantic match."""

    master_issue_id: str
    issue_code: str
    title: str
    haversine_meters: float
    temporal_delta_hours: float
    text_similarity: float
    image_similarity: float
    combined_similarity: float
    spatial_gate_passed: bool
    temporal_gate_passed: bool
    merged: bool
    threshold: float


class DispatchPayloadResponse(BaseModel):
    """Standardized Open311 GeoReport v2 & fallback dispatch payload."""

    ticket_ref: str
    open311_payload: dict
    email_subject: str
    email_body: str
    primary_org_name: str
    primary_org_handle: str
    escalation_org_name: str


class ActionStepToggleRequest(BaseModel):
    """Toggle completion of a checklist step inside an Action Plan."""

    track: Literal["official", "community"]
    step_index: int = Field(..., ge=0, le=25)
    completed: bool


class TransitionRequest(BaseModel):
    """Authority or system state transition with Trust-Work transparency note."""

    target_status: IssueStatus
    actor_name: str = Field(..., min_length=2, max_length=120)
    actor_role: Literal["Citizen", "Authority", "NGO", "System", "Municipal Corporator", "Contractor"] = "Authority"
    note: str = Field(..., min_length=3, max_length=1000)
    constraint_disclosure: Optional[str] = Field(default=None, max_length=400)
    proof_image_url: Optional[str] = Field(default=None, max_length=500)


class VerifyFixRequest(BaseModel):
    """Crowd proof-of-fix closure requiring rating, suggestions, and solved image."""

    verdict: Literal["confirmed", "incomplete"]
    verifier_name: str = Field(default="Neighborhood Resident", min_length=2, max_length=100)
    keep_private: bool = False
    rating: Optional[int] = Field(default=None, ge=1, le=5)
    suggestion: Optional[str] = Field(default=None, max_length=800)
    comment: str = Field(default="", max_length=800)
    within_geofence_meters: float = Field(default=35.0, ge=0.0, le=2000.0)
    proof_image_url: Optional[str] = Field(default=None, max_length=500)


class LoginRequest(BaseModel):
    """Credential login across Public Citizen, Contractor, and Head-Office Corporator."""

    role: Optional[UserRole] = None
    username: str = Field(..., min_length=2, max_length=120)
    password: str = Field(..., min_length=4, max_length=128)


class RegisterRequest(BaseModel):
    """Self-registration for Public Citizen & Field Contractor accounts only."""

    role: UserRole
    username: str = Field(..., min_length=3, max_length=120)
    password: str = Field(..., min_length=6, max_length=128)
    display_name: str = Field(..., min_length=2, max_length=100)
    department_or_ward: Optional[str] = Field(default=None, max_length=120)
    specialty: Optional[str] = Field(default="Roads & Drainage", max_length=80)
    keep_private: bool = False


class HeadOfficeCreateCorporatorRequest(BaseModel):
    """Municipal Head Office provisioning payload for Municipal Corporator accounts."""

    username: str = Field(..., min_length=3, max_length=120)
    password: str = Field(..., min_length=6, max_length=128)
    display_name: str = Field(..., min_length=2, max_length=100)
    department_or_ward: str = Field(default="Municipal Ward Office", min_length=2, max_length=120)


class DailyProgressCreateRequest(BaseModel):
    """Daily site progress log entry published for citizen tracking."""

    progress_percent: int = Field(..., ge=0, le=100)
    work_completed: str = Field(..., min_length=4, max_length=1000)
    next_day_plan: str = Field(..., min_length=3, max_length=500)
    blockers: Optional[str] = Field(default=None, max_length=400)
    author_name: Optional[str] = Field(default=None, max_length=100)
    author_role: Optional[str] = Field(default=None, max_length=60)
    photo_url: Optional[str] = Field(default=None, max_length=500)
    report_date: Optional[str] = Field(default=None, max_length=20)


class AssignContractorRequest(BaseModel):
    """Municipal Corporator request assigning a contractor crew to an issue."""

    contractor_name: str = Field(..., min_length=3, max_length=120)
    sla_hours: Optional[int] = Field(default=None, ge=6, le=240)
    note: Optional[str] = Field(default=None, max_length=400)


class AIStatusResponse(BaseModel):
    """Probe response for local Ollama availability and deterministic AI engine."""

    ollama_reachable: bool
    models: list[str] = Field(default_factory=list)
    active_model: Optional[str] = None
    api_key_required: bool = False
    engine_label: str


class AICopilotRequest(BaseModel):
    """Role-aware CivicLoop AI Copilot request payload."""

    role: UserRole = "Public"
    prompt: str = Field(default="", max_length=2000)
    issue_id: Optional[str] = Field(default=None, max_length=80)
    draft_caption: Optional[str] = Field(default=None, max_length=2000)
    use_ollama: bool = True
    preferred_model: Optional[str] = Field(default=None, max_length=120)


class AICopilotResponse(BaseModel):
    """Structured role-aware copilot output from Ollama or local fallback."""

    role: UserRole
    issue_id: Optional[str] = None
    headline: str
    summary: str
    recommendations: list[str] = Field(default_factory=list)
    suggested_contractor: Optional[dict[str, Any]] = None
    suggested_daily_log: Optional[dict[str, Any]] = None
    duplicate_check: Optional[dict[str, Any]] = None
    engine_used: Literal["ollama", "deterministic"]
    model_name: Optional[str] = None
    used_fallback: bool


class UserProfileUpdateRequest(BaseModel):
    """Real user profile & app preferences persisted in SQLite."""

    phone: Optional[str] = Field(default="", max_length=40)
    email: Optional[str] = Field(default="", max_length=120)
    home_ward: Optional[str] = Field(default="", max_length=80)
    bio: Optional[str] = Field(default="", max_length=300)
    keep_private: Optional[bool] = None
    theme_mode: Optional[Literal["light", "dark"]] = None
    default_exif_strip: Optional[bool] = None
    default_face_blur: Optional[bool] = None
    use_ollama_ai: Optional[bool] = None


class ContractorCreateRequest(BaseModel):
    """Register a contractor firm on Municipal Corporator or Contractor desk."""

    name: str = Field(..., min_length=2, max_length=120)
    code: Optional[str] = Field(default=None, max_length=40)
    specialty: str = Field(default="Roads & Drainage", max_length=80)
    ward_ids: list[str] = Field(default_factory=lambda: ["ward-14"])
    contact_phone: Optional[str] = Field(default="", max_length=40)
    contact_email: Optional[str] = Field(default="", max_length=120)


class FetchSocialMetaRequest(BaseModel):
    """Public social post URL for link ingestion preview."""

    url: str = Field(..., min_length=8, max_length=1000)
