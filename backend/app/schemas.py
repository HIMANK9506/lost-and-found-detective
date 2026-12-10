from datetime import datetime
from typing import Literal
from pydantic import BaseModel, ConfigDict, Field, field_validator

from .security import sanitize_text

ReportType = Literal["lost", "found"]
ItemStatus = Literal["open", "matched", "verifying", "confirmed", "recovered"]
MatchStatus = Literal["open", "matched", "verifying", "confirmed", "recovered", "dismissed"]
VerificationStatus = Literal["pending_answers", "confirmed", "needs_review", "rejected"]
RecoveryStatus = Literal["scheduled", "recovered"]


class ExtractedAttributes(BaseModel):
    category: str = "other"
    color_palette: list[str] = Field(default_factory=list, max_length=8)
    brand: str | None = None
    distinguishing_marks: list[str] = Field(default_factory=list, max_length=12)
    ocr_text: list[str] = Field(default_factory=list, max_length=12)
    normalized_summary: str = ""


class PrivateExtraction(ExtractedAttributes):
    hidden_details: list[str] = Field(default_factory=list, max_length=12)


class ItemPublic(BaseModel):
    id: str
    report_type: ReportType
    status: ItemStatus
    title: str
    description: str
    location_text: str
    latitude: float | None = None
    longitude: float | None = None
    event_timestamp: datetime
    reporter_name: str
    image_url: str | None = None
    extracted_attributes: ExtractedAttributes
    created_at: datetime
    updated_at: datetime


class MatchCandidate(BaseModel):
    id: str
    lost_item_id: str
    found_item_id: str
    lost_item: ItemPublic
    found_item: ItemPublic
    confidence: int = Field(ge=0, le=100)
    visual_score: int = Field(ge=0, le=100)
    spatiotemporal_score: int = Field(ge=0, le=100)
    match_reasons: list[str]
    status: MatchStatus
    created_at: datetime


class AgentStep(BaseModel):
    agent: str
    action: str
    status: str
    timestamp: datetime


class VerificationQuestion(BaseModel):
    id: str
    prompt: str
    hint: str | None = None


class VerificationSessionPublic(BaseModel):
    verification_id: str
    match_id: str
    status: VerificationStatus
    questions: list[VerificationQuestion]
    created_at: datetime


class VerificationStart(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    match_id: str = Field(min_length=1, max_length=80)
    claimant_name: str = Field(min_length=1, max_length=100)
    claimant_contact: str = Field(min_length=3, max_length=200)

    @field_validator("claimant_name", "claimant_contact", mode="before")
    @classmethod
    def _clean_fields(cls, value: str) -> str:
        return sanitize_text(value) if isinstance(value, str) else value


class Answer(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    question_id: str = Field(min_length=1, max_length=30)
    answer: str = Field(min_length=1, max_length=1000)

    @field_validator("answer", mode="before")
    @classmethod
    def _clean_answer(cls, value: str) -> str:
        return sanitize_text(value) if isinstance(value, str) else value


class VerificationSubmit(BaseModel):
    model_config = ConfigDict(extra="forbid")
    answers: list[Answer] = Field(min_length=1, max_length=5)


class DeliverCodeRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    claimant_contact: str = Field(min_length=3, max_length=200)

    @field_validator("claimant_contact", mode="before")
    @classmethod
    def _clean_contact(cls, value: str) -> str:
        return sanitize_text(value) if isinstance(value, str) else value


class DeliverCodeResponse(BaseModel):
    verification_id: str
    handoff_code: str
    warning: str


class VerificationResult(BaseModel):
    verification_id: str
    match_id: str
    status: VerificationStatus
    score: int = Field(ge=0, le=100)
    reasoning: str
    handoff_code: str | None = None
    code_delivery_channel: str | None = None
    evaluated_at: datetime


class MatchDismissRequest(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    reason: str | None = Field(default=None, max_length=240)

    @field_validator("reason", mode="before")
    @classmethod
    def _clean_reason(cls, value: str | None) -> str | None:
        return sanitize_text(value) if isinstance(value, str) else value


class RecoveryCreate(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    match_id: str = Field(min_length=1, max_length=80)
    verification_id: str = Field(min_length=1, max_length=80)
    pickup_location: str = Field(min_length=3, max_length=240)
    pickup_time: datetime
    notes: str | None = Field(default=None, max_length=500)

    @field_validator("pickup_location", "notes", mode="before")
    @classmethod
    def _clean_recovery_text(cls, value: str | None) -> str | None:
        return sanitize_text(value) if isinstance(value, str) else value


class RecoveryComplete(BaseModel):
    model_config = ConfigDict(str_strip_whitespace=True, extra="forbid")
    handoff_code: str = Field(min_length=4, max_length=40)


class RecoveryRecord(BaseModel):
    id: str
    match_id: str
    verification_id: str
    status: RecoveryStatus
    pickup_location: str
    pickup_time: datetime
    handoff_code: str | None = None
    code_hint: str | None = None
    notes: str | None = None
    updated_at: datetime


class NotificationEvent(BaseModel):
    id: str
    type: Literal["item_ingested", "match_found", "verification_started", "verification_result", "recovery_scheduled", "item_recovered"]
    title: str
    message: str
    item_id: str | None = None
    match_id: str | None = None
    timestamp: datetime


class ErrorDetail(BaseModel):
    error: dict


class ItemRecord(BaseModel):
    """Internal record. Never return this model directly; it includes private data."""
    public: ItemPublic
    raw_description: str = ""
    reporter_contact: str
    private_extraction: PrivateExtraction
    image_b64: str | None = None
    image_mime: str | None = None
