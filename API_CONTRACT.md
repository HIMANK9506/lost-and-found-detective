# API Contract — The Lost & Found Detective (`v1`)

> **Status:** FROZEN FOR PARALLEL DEVELOPMENT (Track 1: T3 `backend/` ↔ Track 2: Antigravity `frontend/`)
> **Base Path:** `/api/v1` (plus `/health`)
> **Error Format (all 4xx/5xx):**
> ```json
> {
>   "error": {
>     "code": "VALIDATION_ERROR",
>     "message": "Human-readable description",
>     "details": null
>   }
> }
> ```

---

## 1. Core Enums & Data Models

### Enums
* `ReportType`: `"lost" | "found"`
* `ItemStatus`: `"open" | "matched" | "verifying" | "confirmed" | "recovered"`
* `VerificationStatus`: `"pending_answers" | "confirmed" | "needs_review" | "rejected"`
* `RecoveryStatus`: `"scheduled" | "recovered"`
* `NotificationType`: `"item_ingested" | "match_found" | "verification_started" | "verification_result" | "recovery_scheduled" | "item_recovered"`

### `ExtractedAttributes`
```json
{
  "category": "electronics",
  "color_palette": ["matte black", "silver"],
  "brand": "Sony",
  "distinguishing_marks": ["small scratch near USB-C port", "blue lanyard"],
  "ocr_text": ["WH-1000XM5"],
  "normalized_summary": "Matte black Sony wireless over-ear headphones with a blue lanyard and minor scratch near the port."
}
```
> **Security Rule:** Any private `hidden_details` extracted from a `found` item photo/description for ownership verification **MUST stay server-side only** and NEVER be returned in `ItemPublic`, `MatchCandidate`, or `VerificationSessionPublic`.
> **Image privacy:** Found-item photos must remain private and `image_url` must be `null` until the ownership verification is confirmed. The image endpoint returns 404 before confirmation. Lost-item images may be shown to support matching.

### `ItemPublic`
```json
{
  "id": "itm_01J...",
  "report_type": "found",
  "status": "open",
  "title": "Black Sony Headphones near Main Cafeteria",
  "description": "Found on table near window after lunch rush.",
  "location_text": "NIAT KKH Main Cafeteria, 2nd Floor",
  "latitude": 17.4435,
  "longitude": 78.3772,
  "event_timestamp": "2026-12-10T07:15:00Z",
  "reporter_name": "Aarav",
  "image_url": null,
  "extracted_attributes": { "...": "ExtractedAttributes" },
  "created_at": "2026-12-10T07:20:00Z",
  "updated_at": "2026-12-10T07:20:00Z"
}
```
*(Note: `reporter_contact` is stored server-side for notifications and omitted or masked on public list responses.)*

### `MatchCandidate`
```json
{
  "id": "mch_01J...",
  "lost_item_id": "itm_lost_1",
  "found_item_id": "itm_found_1",
  "lost_item": { "...": "ItemPublic" },
  "found_item": { "...": "ItemPublic" },
  "confidence": 88,
  "visual_score": 90,
  "spatiotemporal_score": 85,
  "match_reasons": [
    "Both describe matte black Sony over-ear headphones",
    "Reported within 45 minutes and same building zone (Main Cafeteria)"
  ],
  "status": "matched",
  "created_at": "2026-12-10T07:21:00Z"
}
```

### `AgentStep`
```json
{
  "agent": "intake_agent",
  "action": "Extracted multimodal attributes via the configured Gemini model",
  "status": "completed",
  "timestamp": "2026-12-10T07:20:02Z"
}
```

### `VerificationQuestion` & `VerificationSessionPublic`
```json
{
  "verification_id": "ver_01J...",
  "match_id": "mch_01J...",
  "status": "pending_answers",
  "questions": [
    {
      "id": "q1",
      "prompt": "What color or type of accessory is attached to the carrying case or headband?",
      "hint": "Describe any non-standard attachment or tag."
    },
    {
      "id": "q2",
      "prompt": "Is there any visible wear or mark near the charging port? Describe where and what it looks like.",
      "hint": null
    }
  ],
  "created_at": "2026-12-10T07:25:00Z"
}
```

### `VerificationResult`
```json
{
  "verification_id": "ver_01J...",
  "match_id": "mch_01J...",
  "status": "confirmed",
  "score": 92,
  "reasoning": "Claimant accurately identified the blue lanyard and scratch near the USB-C port.",
  "handoff_code": "LF-4829",
  "evaluated_at": "2026-12-10T07:27:00Z"
}
```

### `RecoveryRecord`
```json
{
  "id": "rec_01J...",
  "match_id": "mch_01J...",
  "verification_id": "ver_01J...",
  "status": "scheduled",
  "pickup_location": "NIAT KKH Security Desk, Ground Floor",
  "pickup_time": "2026-12-10T11:30:00Z",
  "handoff_code": "LF-4829",
  "notes": "Show student ID and confirm handoff code.",
  "updated_at": "2026-12-10T07:30:00Z"
}
```

### `NotificationEvent`
```json
{
  "id": "ntf_01J...",
  "type": "match_found",
  "title": "Potential Match Found (88% confidence)",
  "message": "Found Sony Headphones matched with your Lost report.",
  "item_id": "itm_lost_1",
  "match_id": "mch_01J...",
  "timestamp": "2026-12-10T07:21:00Z"
}
```

---

## 2. Endpoints

| Method | Path | Request | Response | Notes |
| :--- | :--- | :--- | :--- | :--- |
| `GET` | `/health` | — | `200`: `{ status, db_backend, gemini_configured, timestamp }` | Required for Cloud Run healthcheck |
| `POST` | `/api/v1/items` | `multipart/form-data`: `report_type`, `title`, `description`, `location_text`, `event_timestamp`, `reporter_name`, `reporter_contact`, optional `latitude`, `longitude`, optional `image` (`.jpg`/`.png`/`.webp` ≤ 4 MB) | `201`: `{ item: ItemPublic, matches: MatchCandidate[], agent_trace: AgentStep[] }` | Runs Intake Agent + auto-runs Matcher Agent; rate-limited |
| `GET` | `/api/v1/items` | Query: `report_type?`, `status?`, `q?` | `200`: `{ items: ItemPublic[], total: number }` | Ordered newest first |
| `GET` | `/api/v1/items/{item_id}` | — | `200`: `{ item: ItemPublic, matches: MatchCandidate[] }` | `404` if missing |
| `DELETE` | `/api/v1/items/{item_id}` | — | `200`: `{ deleted: true, item_id, removed_matches }` | Deletes report, image, and open matches |
| `GET` | `/api/v1/items/{item_id}/image` | — | `200` image bytes (`image/jpeg\|png\|webp`) | `404` if missing or unverified found item |
| `POST` | `/api/v1/items/{item_id}/match` | — | `200`: `{ item_id, matches: MatchCandidate[], agent_trace: AgentStep[] }` | Re-runs Matcher Agent; rate-limited |
| `GET` | `/api/v1/matches` | Query: `item_id?`, `min_confidence?` | `200`: `{ matches: MatchCandidate[] }` | Ordered confidence desc |
| `POST` | `/api/v1/matches/{match_id}/dismiss` | JSON: `{ reason? }` | `200`: `MatchCandidate` | Marks match `dismissed` |
| `POST` | `/api/v1/verifications/start` | JSON: `{ match_id, claimant_name, claimant_contact }` | `201`: `VerificationSessionPublic` | Generates 2–3 non-leading Qs |
| `POST` | `/api/v1/verifications/{verification_id}/submit` | JSON: `{ answers: [{ question_id, answer }] }` | `200`: `VerificationResult` (`handoff_code: null`) | Evaluates ownership via Gemini; stores only salted verifier |
| `POST` | `/api/v1/verifications/{verification_id}/deliver-code` | JSON: `{ claimant_contact }` | `200`: `{ verification_id, handoff_code, warning }` | Single-use controlled delivery gated by claimant contact |
| `POST` | `/api/v1/recoveries` | JSON: `{ match_id, verification_id, pickup_location, pickup_time, notes? }` | `201`: `RecoveryRecord` (`handoff_code: null`) | Requires `confirmed` verification |
| `POST` | `/api/v1/recoveries/{recovery_id}/complete` | JSON: `{ handoff_code }` | `200`: `RecoveryRecord` | Throttled after failed attempts; single-use invalidation |
| `GET` | `/api/v1/notifications` | — | `200`: `{ notifications: NotificationEvent[] }` | Recent notifications |
| `GET` | `/api/v1/events` | — | `text/event-stream` (`NotificationEvent` JSON in `data:`) | Real-time SSE notifications |

---

## 3. Sign-Off
* **Track 2 (Antigravity):** Frozen `v1` on 2026-12-10 12:36 IST.
* **Track 1 (T3):** Please implement `backend/` strictly to these paths & schemas; note any needed additions in `T3_HANDOFF.md` before changing shared types.
