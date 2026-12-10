import asyncio
import base64
import hmac
import json
import logging
import os
import secrets
import threading
import uuid
from datetime import datetime, timedelta, timezone
from typing import Any

from fastapi import FastAPI, File, Form, HTTPException, Query, Request, UploadFile
from fastapi.exceptions import RequestValidationError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import Response, StreamingResponse
from fastapi.staticfiles import StaticFiles
from pydantic import ValidationError
from starlette.concurrency import run_in_threadpool

from .agents import agents, fallback_match, make_agent_step
from .config import settings
from .repository import repository
from .schemas import (
    DeliverCodeRequest,
    DeliverCodeResponse,
    ExtractedAttributes,
    ItemPublic,
    ItemRecord,
    ItemStatus,
    MatchCandidate,
    MatchDismissRequest,
    NotificationEvent,
    PrivateExtraction,
    RecoveryComplete,
    RecoveryCreate,
    RecoveryRecord,
    ReportType,
    VerificationResult,
    VerificationStart,
    VerificationSubmit,
)
from .security import (
    client_ip,
    generate_handoff_code,
    hash_handoff_code,
    rate_limiter,
    read_safe_image,
    redact_private_text,
    sanitize_public_description,
    sanitize_text,
    seal_handoff_code,
    unseal_handoff_code,
    verify_handoff_code,
)

logging.basicConfig(level=logging.INFO)
logger = logging.getLogger("lost_and_found")
app = FastAPI(title="The Lost & Found Detective", version="1.0.0")
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.origins,
    allow_credentials=False,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["Content-Type"],
)


@app.middleware("http")
async def security_headers(request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("X-Frame-Options", "DENY")
    response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
    response.headers.setdefault("Permissions-Policy", "camera=(), microphone=(), geolocation=()")
    response.headers.setdefault("Cross-Origin-Resource-Policy", "same-origin")
    response.headers.setdefault(
        "Content-Security-Policy",
        "default-src 'self'; img-src 'self' data: blob:; style-src 'self' 'unsafe-inline'; script-src 'self'; connect-src 'self'; frame-ancestors 'none'; base-uri 'self'",
    )
    return response


_subscribers: dict[asyncio.Queue[dict[str, Any]], asyncio.AbstractEventLoop] = {}
_subscriber_lock = threading.Lock()


def now() -> datetime:
    return datetime.now(timezone.utc)


def new_id(prefix: str) -> str:
    return f"{prefix}_{uuid.uuid4().hex[:16]}"


def get_item_record(item_id: str) -> ItemRecord | None:
    stored = repository.get("items", item_id)
    return ItemRecord.model_validate(stored) if stored else None


def get_match(match_id: str) -> MatchCandidate | None:
    stored = repository.get("matches", match_id)
    return MatchCandidate.model_validate(stored) if stored else None


def get_verification(verification_id: str) -> dict[str, Any] | None:
    return repository.get("verifications", verification_id)


def _put_event(queue: asyncio.Queue[dict[str, Any]], event: dict[str, Any]) -> None:
    try:
        queue.put_nowait(event)
    except asyncio.QueueFull:
        pass


def notify(
    event_type: str,
    title: str,
    message: str,
    item_id: str | None = None,
    match_id: str | None = None,
) -> dict[str, Any]:
    event = NotificationEvent(
        id=new_id("ntf"),
        type=event_type,
        title=title[:120],
        message=message[:500],
        item_id=item_id,
        match_id=match_id,
        timestamp=now(),
    ).model_dump(mode="json")
    repository.put("notifications", event["id"], event)
    with _subscriber_lock:
        subscribers = tuple(_subscribers.items())
    for queue, loop in subscribers:
        try:
            loop.call_soon_threadsafe(_put_event, queue, event)
        except RuntimeError:
            pass
    return event


def record_to_public(stored: dict[str, Any]) -> ItemPublic:
    return ItemRecord.model_validate(stored).public


def safe_public_attributes(extracted: PrivateExtraction, public_summary: str) -> ExtractedAttributes:
    private_facts = [fact.strip().lower() for fact in extracted.hidden_details if fact.strip()]

    def is_private(value: str | None) -> bool:
        normalized = (value or "").strip().lower()
        if not normalized:
            return False
        tokens = {token for token in normalized.replace("-", " ").split() if len(token) > 2}
        for fact in private_facts:
            if normalized in fact or fact in normalized:
                return True
            fact_tokens = {token for token in fact.replace("-", " ").split() if len(token) > 2}
            if tokens and fact_tokens and len(tokens & fact_tokens) / min(len(tokens), len(fact_tokens)) >= 0.6:
                return True
        return False

    return ExtractedAttributes(
        category=extracted.category if not is_private(extracted.category) else "other",
        color_palette=[value for value in extracted.color_palette if not is_private(value)],
        brand=extracted.brand if not is_private(extracted.brand) else None,
        distinguishing_marks=[value for value in extracted.distinguishing_marks if not is_private(value)],
        ocr_text=[value for value in extracted.ocr_text if not is_private(value)],
        normalized_summary=redact_private_text(public_summary, extracted.hidden_details)[:300],
    )


def build_matches(item: ItemPublic) -> tuple[list[MatchCandidate], list[dict[str, Any]]]:
    opposite: ReportType = "found" if item.report_type == "lost" else "lost"
    candidates: list[tuple[int, ItemPublic]] = []
    for raw in repository.list("items"):
        try:
            other = record_to_public(raw)
        except (ValidationError, KeyError, TypeError):
            continue
        if other.id != item.id and other.report_type == opposite and other.status != "recovered":
            candidates.append((fallback_match(item, other).confidence, other))
    # Bound model calls and work per report; use deterministic ranking for the long tail.
    candidates.sort(key=lambda row: row[0], reverse=True)
    existing = {
        (row.get("lost_item_id"), row.get("found_item_id")): MatchCandidate.model_validate(row)
        for row in repository.list("matches")
    }
    output: list[MatchCandidate] = []
    steps: list[dict[str, Any]] = []
    for heuristic, other in candidates[:8]:
        lost, found = (item, other) if item.report_type == "lost" else (other, item)
        previous = existing.get((lost.id, found.id))
        if previous:
            if previous.status != "dismissed":
                output.append(previous)
            continue
        score = agents.score_match(lost, found) if agents.ready and heuristic >= 30 else None
        if score is None:
            score = fallback_match(lost, found)
        if score.confidence < 35:
            continue
        match = MatchCandidate(
            id=new_id("mch"),
            lost_item_id=lost.id,
            found_item_id=found.id,
            lost_item=lost,
            found_item=found,
            confidence=score.confidence,
            visual_score=score.visual_score,
            spatiotemporal_score=score.spatiotemporal_score,
            match_reasons=score.reasons[:4],
            status="matched",
            created_at=now(),
        )
        repository.put("matches", match.id, match.model_dump(mode="json"))
        output.append(match)
        notify(
            "match_found",
            f"Potential match found ({match.confidence}%)",
            f"{lost.title} may match {found.title}.",
            lost.id,
            match.id,
        )
        steps.append(make_agent_step("matcher_agent", f"Ranked a candidate pair at {match.confidence}% confidence"))
    return output, steps


def _error(code: str, message: str, status: int) -> HTTPException:
    return HTTPException(status_code=status, detail={"code": code, "message": message})


def _recovery_public(stored: dict[str, Any]) -> RecoveryRecord:
    return RecoveryRecord(
        id=stored["id"],
        match_id=stored["match_id"],
        verification_id=stored["verification_id"],
        status=stored["status"],
        pickup_location=stored["pickup_location"],
        pickup_time=stored["pickup_time"],
        handoff_code=None,
        code_hint=stored.get("code_hint") or "LF-************",
        notes=stored.get("notes"),
        updated_at=stored["updated_at"],
    )


@app.exception_handler(HTTPException)
async def api_http_error(_, exc: HTTPException):
    detail = exc.detail if isinstance(exc.detail, dict) else {"code": "REQUEST_ERROR", "message": str(exc.detail)}
    return Response(
        content=json.dumps({
            "error": {
                "code": detail.get("code", "REQUEST_ERROR"),
                "message": detail.get("message", "Request failed"),
                "details": None,
            }
        }),
        status_code=exc.status_code,
        media_type="application/json",
        headers=exc.headers,
    )


@app.exception_handler(ValidationError)
async def api_validation_error(_, exc: ValidationError):
    return Response(
        content=json.dumps({
            "error": {
                "code": "VALIDATION_ERROR",
                "message": "The request did not match the expected format.",
                "details": exc.errors(include_input=False),
            }
        }),
        status_code=422,
        media_type="application/json",
    )


@app.exception_handler(RequestValidationError)
async def request_validation_error(_, exc: RequestValidationError):
    errors = [{"loc": error.get("loc"), "type": error.get("type")} for error in exc.errors()]
    return Response(
        content=json.dumps({
            "error": {
                "code": "VALIDATION_ERROR",
                "message": "The request did not match the expected format.",
                "details": errors,
            }
        }),
        status_code=422,
        media_type="application/json",
    )


@app.get("/health")
@app.get("/api/health")
def health():
    return {
        "status": "ok",
        "db_backend": settings.db_backend.lower(),
        "gemini_configured": agents.ready,
        "timestamp": now().isoformat(),
    }


@app.post("/api/v1/items", status_code=201)
async def create_item(
    request: Request,
    report_type: str = Form(...),
    title: str = Form(...),
    description: str = Form(...),
    location_text: str = Form(...),
    event_timestamp: str = Form(...),
    reporter_name: str = Form(...),
    reporter_contact: str = Form(...),
    latitude: float | None = Form(None),
    longitude: float | None = Form(None),
    image: UploadFile | None = File(None),
):
    rate_limiter.check("gemini_intake", client_ip(request), settings.gemini_route_limit_per_window, settings.rate_limit_window_seconds)
    title, description, location_text, reporter_name, reporter_contact = [
        sanitize_text(v) for v in (title, description, location_text, reporter_name, reporter_contact)
    ]
    if report_type not in ("lost", "found"):
        raise _error("VALIDATION_ERROR", "report_type must be 'lost' or 'found'.", 422)
    if (
        not title
        or len(title) > 160
        or not description
        or len(description) > 2000
        or not location_text
        or len(location_text) > 240
        or not reporter_name
        or len(reporter_name) > 100
        or not reporter_contact
        or len(reporter_contact) > 200
    ):
        raise _error("VALIDATION_ERROR", "One or more item fields are empty or exceed their allowed length.", 422)
    if (
        (latitude is None) != (longitude is None)
        or (latitude is not None and not -90 <= latitude <= 90)
        or (longitude is not None and not -180 <= longitude <= 180)
    ):
        raise _error("VALIDATION_ERROR", "Provide both valid latitude and longitude, or neither.", 422)
    try:
        happened = datetime.fromisoformat(event_timestamp.replace("Z", "+00:00"))
    except ValueError as exc:
        raise _error("VALIDATION_ERROR", "event_timestamp must be an ISO 8601 date-time.", 422) from exc
    if happened.tzinfo is None:
        raise _error("VALIDATION_ERROR", "event_timestamp must include a timezone.", 422)

    image_data = await read_safe_image(image)
    extracted = await run_in_threadpool(agents.extract, title, description, image_data)
    public_summary = sanitize_public_description(
        description, extracted.normalized_summary, extracted.hidden_details, report_type
    )
    created = now()
    item_id = new_id("itm")
    public = ItemPublic(
        id=item_id,
        report_type=report_type,
        status="open",
        title=title,
        description=public_summary,
        location_text=location_text,
        latitude=latitude,
        longitude=longitude,
        event_timestamp=happened,
        reporter_name=reporter_name,
        image_url=f"/api/v1/items/{item_id}/image" if image_data and report_type == "lost" else None,
        extracted_attributes=safe_public_attributes(extracted, public_summary),
        created_at=created,
        updated_at=created,
    )
    record = ItemRecord(
        public=public,
        raw_description=description,
        reporter_contact=reporter_contact,
        private_extraction=extracted,
        image_b64=base64.b64encode(image_data[0]).decode("ascii") if image_data else None,
        image_mime=image_data[1] if image_data else None,
    )
    await run_in_threadpool(repository.put, "items", item_id, record.model_dump(mode="json"))
    await run_in_threadpool(
        notify,
        "item_ingested",
        "Item report received",
        f"Your {report_type} item report is ready for matching.",
        item_id,
    )
    matches, match_steps = await run_in_threadpool(build_matches, public)
    trace = [
        make_agent_step(
            "intake_agent",
            f"Extracted item attributes with {settings.gemini_model}"
            if agents.ready
            else "Prepared item attributes using the offline extraction fallback",
        )
    ]
    trace.extend(match_steps)
    return {"item": public, "matches": matches, "agent_trace": trace}


@app.get("/api/v1/items")
def list_items(report_type: ReportType | None = None, status: ItemStatus | None = None, q: str | None = Query(None, max_length=160)):
    query = (q or "").strip().lower()
    items = []
    for raw in repository.list("items"):
        item = record_to_public(raw)
        if report_type and item.report_type != report_type:
            continue
        if status and item.status != status:
            continue
        if query and query not in f"{item.title} {item.description} {item.location_text} {item.extracted_attributes.normalized_summary}".lower():
            continue
        items.append(item)
    items.sort(key=lambda item: item.created_at, reverse=True)
    return {"items": items[:200], "total": len(items)}


@app.get("/api/v1/items/{item_id}")
def item_detail(item_id: str):
    item = get_item_record(item_id)
    if not item:
        raise _error("NOT_FOUND", "Item report was not found.", 404)
    matches = [
        MatchCandidate.model_validate(row)
        for row in repository.list("matches")
        if item_id in (row.get("lost_item_id"), row.get("found_item_id")) and row.get("status") != "dismissed"
    ]
    return {"item": item.public, "matches": matches}


@app.delete("/api/v1/items/{item_id}")
def delete_item(item_id: str):
    item = get_item_record(item_id)
    if not item:
        raise _error("NOT_FOUND", "Item report was not found.", 404)
    repository.delete("items", item_id)
    removed_matches = 0
    for row in repository.list("matches"):
        if item_id in (row.get("lost_item_id"), row.get("found_item_id")) and row.get("status") != "recovered":
            if repository.delete("matches", row["id"]):
                removed_matches += 1
    return {"deleted": True, "item_id": item_id, "removed_matches": removed_matches}


@app.get("/api/v1/items/{item_id}/image")
def item_image(item_id: str):
    item = get_item_record(item_id)
    if not item or not item.image_b64:
        raise _error("NOT_FOUND", "Image was not found.", 404)
    if item.public.report_type == "found" and item.public.status not in {"confirmed", "recovered"}:
        raise _error("NOT_FOUND", "Image is private until ownership has been confirmed.", 404)
    return Response(
        content=base64.b64decode(item.image_b64),
        media_type=item.image_mime or "image/jpeg",
        headers={"Cache-Control": "public, max-age=300", "X-Content-Type-Options": "nosniff"},
    )


@app.post("/api/v1/items/{item_id}/match")
def rerun_match(item_id: str, request: Request):
    rate_limiter.check("gemini_match", client_ip(request), settings.gemini_route_limit_per_window, settings.rate_limit_window_seconds)
    item = get_item_record(item_id)
    if not item:
        raise _error("NOT_FOUND", "Item report was not found.", 404)
    matches, steps = build_matches(item.public)
    return {"item_id": item_id, "matches": matches, "agent_trace": steps}


@app.get("/api/v1/matches")
def list_matches(
    item_id: str | None = None,
    min_confidence: int = Query(0, ge=0, le=100),
    include_dismissed: bool = False,
):
    matches = []
    for raw in repository.list("matches"):
        candidate = MatchCandidate.model_validate(raw)
        if not include_dismissed and candidate.status == "dismissed":
            continue
        if candidate.confidence < min_confidence or (item_id and item_id not in (candidate.lost_item_id, candidate.found_item_id)):
            continue
        matches.append(candidate)
    matches.sort(key=lambda match: match.confidence, reverse=True)
    return {"matches": matches[:200]}


@app.post("/api/v1/matches/{match_id}/dismiss")
def dismiss_match(match_id: str, payload: MatchDismissRequest | None = None):
    match = get_match(match_id)
    if not match:
        raise _error("NOT_FOUND", "Match candidate was not found.", 404)
    if match.status in {"confirmed", "recovered"}:
        raise _error("CONFLICT", "Cannot dismiss a confirmed or recovered match.", 409)
    match.status = "dismissed"
    if payload and payload.reason:
        match.match_reasons = [*match.match_reasons[:3], f"Dismissed: {payload.reason}"][:4]
    repository.put("matches", match.id, match.model_dump(mode="json"))
    return match


@app.post("/api/v1/verifications/start", status_code=201)
def start_verification(payload: VerificationStart, request: Request):
    rate_limiter.check("verify_start", client_ip(request), settings.gemini_route_limit_per_window, settings.rate_limit_window_seconds)
    match = get_match(payload.match_id)
    if not match or match.status == "dismissed":
        raise _error("NOT_FOUND", "Potential match was not found.", 404)
    found_record = get_item_record(match.found_item_id)
    if not found_record:
        raise _error("NOT_FOUND", "Found item report is unavailable.", 404)
    facts = found_record.private_extraction.hidden_details
    prompts = agents.questions(facts) if agents.ready else None
    private_terms = {word.lower() for fact in facts for word in fact.replace("-", " ").split() if len(word) > 3}
    leaks_details = any(
        len(private_terms & {word.lower() for word in prompt.replace("-", " ").split() if len(word) > 3})
        / max(1, len(private_terms))
        >= 0.4
        for prompt in (prompts or [])
    )
    if prompts and leaks_details:
        prompts = None
    if not prompts:
        prompts = [
            "Describe a distinctive detail or attachment not included in the public report summary.",
            "Where on the item is a mark, sticker, or serial feature that you remember?",
        ]
    verification_id = new_id("ver")
    questions = [{"id": f"q{index + 1}", "prompt": prompt[:240], "hint": None} for index, prompt in enumerate(prompts[:3])]
    record = {
        "verification_id": verification_id,
        "match_id": payload.match_id,
        "status": "pending_answers",
        "questions": questions,
        "created_at": now().isoformat(),
        "claimant_name": payload.claimant_name,
        "claimant_contact": payload.claimant_contact,
        "answers": None,
        "score": None,
        "handoff_salt": None,
        "handoff_verifier": None,
        "sealed_code": None,
        "code_delivered": False,
    }
    repository.put("verifications", verification_id, record)
    match.status = "verifying"
    repository.put("matches", match.id, match.model_dump(mode="json"))
    for item_id in (match.lost_item_id, match.found_item_id):
        item_record = get_item_record(item_id)
        if item_record:
            item_record.public.status = "verifying"
            item_record.public.updated_at = now()
            repository.put("items", item_id, item_record.model_dump(mode="json"))
    notify(
        "verification_started",
        "Ownership check started",
        "A potential owner is answering item-specific questions.",
        match.lost_item_id,
        match.id,
    )
    return {key: record[key] for key in ("verification_id", "match_id", "status", "questions", "created_at")}


@app.post("/api/v1/verifications/{verification_id}/submit")
def submit_verification(verification_id: str, payload: VerificationSubmit, request: Request):
    rate_limiter.check("verify_submit", client_ip(request), settings.gemini_route_limit_per_window, settings.rate_limit_window_seconds)
    record = get_verification(verification_id)
    if not record:
        raise _error("NOT_FOUND", "Verification session was not found.", 404)
    if record["status"] != "pending_answers":
        raise _error("CONFLICT", "This verification has already been evaluated.", 409)
    question_ids = {question["id"] for question in record["questions"]}
    answer_map = {answer.question_id: answer.answer.strip() for answer in payload.answers}
    if len(answer_map) != len(payload.answers) or set(answer_map) != question_ids:
        raise _error("VALIDATION_ERROR", "Submit exactly one answer for every verification question.", 422)
    match = get_match(record["match_id"])
    found_record = get_item_record(match.found_item_id) if match else None
    facts = found_record.private_extraction.hidden_details if found_record else []
    answers = list(answer_map.values())
    evaluation = agents.evaluate(facts, answers) if agents.ready and facts else None
    fact_tokens = {word.lower() for fact in facts for word in fact.split() if len(word) > 3}
    answer_tokens = {word.lower() for answer in answers for word in answer.split() if len(word) > 3}
    overlap = len(fact_tokens & answer_tokens) / max(1, len(fact_tokens))
    score = evaluation.score if evaluation else min(95, int(overlap * 100))
    if evaluation and evaluation.decision in {"confirmed", "needs_review", "rejected"}:
        status = evaluation.decision if score >= 55 or evaluation.decision == "rejected" else "needs_review"
    else:
        status = "confirmed" if score >= 55 and bool(facts) else "needs_review" if score >= 20 or not facts else "rejected"

    salt = None
    verifier = None
    sealed = None
    if status == "confirmed":
        raw_code = generate_handoff_code()
        salt = secrets.token_hex(16)
        verifier = hash_handoff_code(raw_code, salt)
        sealed = seal_handoff_code(raw_code, settings.sealing_key_material)

    record.update(
        status=status,
        answers=answers,
        score=score,
        handoff_salt=salt,
        handoff_verifier=verifier,
        sealed_code=sealed,
        code_delivered=False,
        evaluated_at=now().isoformat(),
    )
    repository.put("verifications", verification_id, record)

    # Never expose the handoff code or private details in the evaluation response.
    public = VerificationResult(
        verification_id=verification_id,
        match_id=record["match_id"],
        status=status,
        score=score,
        reasoning=(
            "Specific details were corroborated."
            if status == "confirmed"
            else "The responses need a manual review."
            if status == "needs_review"
            else "The submitted details did not establish ownership."
        ),
        handoff_code=None,
        code_delivery_channel="private_claim_receipt" if status == "confirmed" else None,
        evaluated_at=now(),
    )
    if match and status == "confirmed":
        match.status = "confirmed"
        repository.put("matches", match.id, match.model_dump(mode="json"))
        for item_id in (match.lost_item_id, match.found_item_id):
            item_record = get_item_record(item_id)
            if item_record:
                item_record.public.status = "confirmed"
                item_record.public.updated_at = now()
                if item_record.image_b64 and item_record.public.report_type == "found":
                    item_record.public.image_url = f"/api/v1/items/{item_id}/image"
                repository.put("items", item_id, item_record.model_dump(mode="json"))
    elif match and status == "rejected":
        match.status = "matched"
        repository.put("matches", match.id, match.model_dump(mode="json"))
        for item_id in (match.lost_item_id, match.found_item_id):
            item_record = get_item_record(item_id)
            if item_record:
                item_record.public.status = "matched"
                item_record.public.updated_at = now()
                repository.put("items", item_id, item_record.model_dump(mode="json"))
    notify(
        "verification_result",
        "Ownership check complete",
        "A potential owner verification has been evaluated.",
        match.lost_item_id if match else None,
        record["match_id"],
    )
    return public


@app.post("/api/v1/verifications/{verification_id}/deliver-code", response_model=DeliverCodeResponse)
def deliver_handoff_code(verification_id: str, payload: DeliverCodeRequest, request: Request):
    """Single-use controlled private delivery gated by verified claimant contact."""
    rate_limiter.check("deliver_code", f"{verification_id}:{client_ip(request)}", 6, settings.rate_limit_window_seconds)
    record = get_verification(verification_id)
    if not record:
        raise _error("NOT_FOUND", "Verification session was not found.", 404)
    if record.get("status") != "confirmed":
        raise _error("CONFLICT", "Handoff code is only available after ownership confirmation.", 409)
    expected_contact = str(record.get("claimant_contact", "")).strip().lower()
    provided_contact = payload.claimant_contact.strip().lower()
    if not expected_contact or not hmac.compare_digest(provided_contact, expected_contact):
        raise _error("FORBIDDEN", "Claimant contact did not match the verified session.", 403)
    sealed = record.get("sealed_code")
    if record.get("code_delivered") or not sealed:
        raise _error("CONFLICT", "Handoff code has already been retrieved once.", 409)
    raw_code = unseal_handoff_code(sealed, settings.sealing_key_material)
    if not raw_code:
        raise _error("INTERNAL_ERROR", "Unable to retrieve private handoff code.", 500)
    record["sealed_code"] = None
    record["code_delivered"] = True
    repository.put("verifications", verification_id, record)
    return DeliverCodeResponse(
        verification_id=verification_id,
        handoff_code=raw_code,
        warning="Single-use private handoff code retrieved. Save it now; it will not be shown again.",
    )


@app.post("/api/v1/recoveries", status_code=201, response_model=RecoveryRecord)
def schedule_recovery(payload: RecoveryCreate):
    verification = get_verification(payload.verification_id)
    if not verification or verification["match_id"] != payload.match_id:
        raise _error("NOT_FOUND", "Confirmed verification was not found for this match.", 404)
    if verification["status"] != "confirmed" or not verification.get("handoff_verifier"):
        raise _error("CONFLICT", "Recovery requires a confirmed ownership check.", 409)
    if payload.pickup_time < now():
        raise _error("VALIDATION_ERROR", "pickup_time must be in the future.", 422)
    stored = {
        "id": new_id("rec"),
        "match_id": payload.match_id,
        "verification_id": payload.verification_id,
        "status": "scheduled",
        "pickup_location": payload.pickup_location,
        "pickup_time": payload.pickup_time.isoformat(),
        "handoff_salt": verification["handoff_salt"],
        "handoff_verifier": verification["handoff_verifier"],
        "code_hint": "LF-************",
        "failed_attempts": 0,
        "locked_until": None,
        "notes": payload.notes,
        "updated_at": now().isoformat(),
    }
    repository.put("recoveries", stored["id"], stored)
    notify(
        "recovery_scheduled",
        "Recovery scheduled",
        "Pickup details are ready for the claimant and finder.",
        match_id=payload.match_id,
    )
    return _recovery_public(stored)


@app.post("/api/v1/recoveries/{recovery_id}/complete", response_model=RecoveryRecord)
def complete_recovery(recovery_id: str, payload: RecoveryComplete, request: Request):
    rate_limiter.check("recovery_complete", f"{recovery_id}:{client_ip(request)}", 10, settings.rate_limit_window_seconds)
    stored = repository.get("recoveries", recovery_id)
    if not stored:
        raise _error("NOT_FOUND", "Recovery record was not found.", 404)
    if stored["status"] == "recovered":
        raise _error("CONFLICT", "This handoff code has already been used to complete recovery.", 409)
    locked_until = stored.get("locked_until")
    if locked_until and datetime.fromisoformat(locked_until) > now():
        raise _error("RATE_LIMITED", "Too many failed handoff code attempts. Try again later.", 429)

    valid = verify_handoff_code(
        payload.handoff_code,
        str(stored.get("handoff_salt") or ""),
        str(stored.get("handoff_verifier") or ""),
    )
    if not valid:
        attempts = int(stored.get("failed_attempts") or 0) + 1
        stored["failed_attempts"] = attempts
        stored["updated_at"] = now().isoformat()
        if attempts >= settings.recovery_max_failed_attempts:
            stored["locked_until"] = (now() + timedelta(seconds=settings.recovery_lockout_seconds)).isoformat()
            repository.put("recoveries", recovery_id, stored)
            raise _error("RATE_LIMITED", "Too many failed handoff code attempts. Recovery locked temporarily.", 429)
        repository.put("recoveries", recovery_id, stored)
        raise _error("VALIDATION_ERROR", "Handoff code did not match.", 403)

    # Invalidate verifier after single successful use
    stored["status"] = "recovered"
    stored["handoff_salt"] = None
    stored["handoff_verifier"] = None
    stored["failed_attempts"] = 0
    stored["locked_until"] = None
    stored["updated_at"] = now().isoformat()
    repository.put("recoveries", recovery_id, stored)

    match = get_match(stored["match_id"])
    if match:
        match.status = "recovered"
        repository.put("matches", match.id, match.model_dump(mode="json"))
        for item_id in (match.lost_item_id, match.found_item_id):
            item = get_item_record(item_id)
            if item:
                item.public.status = "recovered"
                item.public.updated_at = now()
                repository.put("items", item_id, item.model_dump(mode="json"))
    notify("item_recovered", "Item marked recovered", "The handoff was completed successfully.", match_id=stored["match_id"])
    return _recovery_public(stored)


@app.get("/api/v1/notifications")
def list_notifications():
    events = [NotificationEvent.model_validate(row) for row in repository.list("notifications")]
    events.sort(key=lambda event: event.timestamp, reverse=True)
    return {"notifications": events[:100]}


@app.get("/api/v1/events")
async def events():
    queue: asyncio.Queue[dict[str, Any]] = asyncio.Queue(maxsize=100)
    with _subscriber_lock:
        _subscribers[queue] = asyncio.get_running_loop()

    async def stream():
        is_serverless = bool(os.getenv("VERCEL"))
        try:
            yield "retry: 5000\n\n"
            while True:
                try:
                    event = await asyncio.wait_for(queue.get(), timeout=4 if is_serverless else 15)
                    yield f"data: {json.dumps(event, separators=(',', ':'))}\n\n"
                except asyncio.TimeoutError:
                    yield ": keep-alive\n\n"
                    if is_serverless:
                        break
        finally:
            with _subscriber_lock:
                _subscribers.pop(queue, None)

    return StreamingResponse(
        stream(),
        media_type="text/event-stream",
        headers={"Cache-Control": "no-cache", "X-Accel-Buffering": "no"},
    )


frontend_dist = os.getenv("FRONTEND_DIST_DIR", "")
if frontend_dist and os.path.isfile(os.path.join(frontend_dist, "index.html")):
    app.mount("/", StaticFiles(directory=frontend_dist, html=True), name="frontend")
