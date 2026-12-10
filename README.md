---
title: The Lost & Found Detective
emoji: 🔍
colorFrom: blue
colorTo: indigo
sdk: docker
app_port: 8080
---

# The Lost & Found Detective

AI-powered Lost & Found platform built for **PromptWars** that matches lost and found items using multimodal images, descriptions, timestamps, and locations, generates non-leading ownership verification questions, emits real-time SSE notifications, and coordinates safe item recovery.

---

## 7-Parameter Engineering Matrix

| Parameter | Implementation Proof | Key Files |
| :--- | :--- | :--- |
| **1. Code Quality** | Strict TypeScript (`strict`, `noUnusedLocals`, `noUnusedParameters`), typed Pydantic v2 models, modular `agents` / `schemas` / `security` / `repository` layers, zero `any` types | `frontend/tsconfig.json`, `backend/app/schemas.py`, `backend/app/main.py` |
| **2. Security** | HTML/script XSS & control-char sanitization (`sanitize_text`), private-clue redaction (`redact_private_text`), found-photo hiding until confirmed, Pillow magic-byte/pixel validation, sliding-window IP rate limiter, lockout after failed handoff codes, PBKDF2-SHA256 verifiers + authenticated ephemeral sealing, CSP + `nosniff` + `DENY` headers, non-root `USER appuser` | `backend/app/security.py`, `backend/app/main.py`, `Dockerfile` |
| **3. Efficiency** | Bounded thread-safe SHA-256 `LruCache` with TTL on Gemini structured JSON calls, deterministic pre-filtering before invoking Gemini (`fallback_match` Haversine + token overlap), Pillow resize/compression, Vite `manualChunks` bundle splitting | `backend/app/agents.py`, `frontend/vite.config.ts`, `backend/app/security.py` |
| **4. Testing** | Deterministic offline `pytest` suite runnable from both repo root (`pyproject.toml`) and `backend/`, plus `vitest` + Testing Library + `axe-core` WCAG tests (`< 10s`, zero `.env`/network dependency), CI workflow | `pyproject.toml`, `backend/tests/test_workflow.py`, `backend/tests/test_security_and_efficiency.py`, `frontend/src/tests/`, `.github/workflows/ci.yml` |
| **5. Accessibility** | Skip-to-main link, semantic landmarks (`header`, `nav`, `main`, `section`, `footer`), roving `tabIndex` + arrow-key tab navigation, explicit `label[for]` bindings, `aria-live="polite"` status/feed updates, Escape-dismissible modal dialog, `prefers-reduced-motion`, `>= 4.5:1` contrast, `axe-core` verified | `frontend/src/App.tsx`, `frontend/src/components/`, `frontend/src/styles.css`, `frontend/src/tests/App.test.tsx` |
| **6. Alignment** | End-to-end 4-agent Lost & Found workflow: Multimodal Intake → Autonomous Matcher → Non-Leading Ownership Verifier → Safe Recovery & SSE Notifications | `backend/app/agents.py`, `backend/app/main.py`, `API_CONTRACT.md` |
| **7. Google Services** | Official `google-genai` SDK (`gemini-3.1-flash-lite` + fallback chain) with Pydantic `response_schema` structured JSON, Google Cloud Firestore (`DB_BACKEND=firestore` via ADC or `FIREBASE_SERVICE_ACCOUNT_JSON`) with SQLite fallback, Cloud Run `Dockerfile` (`HEALTHCHECK` on `/api/health`) | `backend/app/agents.py`, `backend/app/config.py`, `backend/app/repository.py`, `Dockerfile` |

---

## Architecture & Workflow
1. **Intake Agent (`backend/app/agents.py`):** Extracts structured attributes (`category`, `color_palette`, `brand`, `distinguishing_marks`, `ocr_text`) and private `hidden_details` from photos + descriptions while keeping private facts redacted from public listings.
2. **Autonomous Matcher (`backend/app/main.py`, `backend/app/agents.py`):** Pre-filters candidates with Haversine distance, time-decay, and token similarity before scoring top candidates with Gemini.
3. **Ownership Verifier Agent (`backend/app/main.py`, `backend/app/agents.py`):** Generates 2–3 non-leading verification questions from private details, checks for clue leakage, evaluates claimant answers, and stores high-entropy handoff codes only as PBKDF2-SHA256 verifiers + single-use encrypted delivery tokens.
4. **Recovery Coordinator (`backend/app/main.py`):** Streams live SSE notifications (`GET /api/v1/events`) and enforces single-use handoff verification with brute-force lockout (`open` → `matched` → `verifying` → `confirmed` → `recovered`).

---

## Local Development & Verification

### Tests (Offline & Deterministic)
```bash
# Backend unit + integration tests (works from repo root or backend/)
pytest -q

# Frontend typecheck, unit tests, axe-core WCAG audit, and production build
cd frontend && npm run typecheck && npm test && npm run build
```

### Backend (FastAPI)
```bash
cd backend
python -m venv .venv
# Windows: .venv\Scripts\activate | Linux/macOS: source .venv/bin/activate
pip install -r requirements.txt
cp ../.env.example ../.env  # Set GEMINI_API_KEY
uvicorn app.main:app --reload --port 8080
```

### Frontend (React + Vite + TypeScript)
```bash
cd frontend
npm install
npm run dev
```

## Deploy to Google Cloud Run (via Cloud Shell) or Vercel
```bash
# Cloud Run (with Cloud Firestore persistence + Gemini)
gcloud run deploy lost-and-found-detective \
  --source . \
  --region us-central1 \
  --allow-unauthenticated \
  --set-env-vars "GEMINI_API_KEY=YOUR_KEY,DB_BACKEND=firestore,GOOGLE_CLOUD_PROJECT=YOUR_PROJECT_ID"
```
*Live Vercel deployment config is included in `vercel.json` (`/health`, `/api/health`, `/api/*`, and Vite SPA).*
