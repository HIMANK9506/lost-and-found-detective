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

## Architecture & Google Services
* **AI Agents (`gemini-3.1-flash-lite` with `gemini-flash-latest` / `gemini-3-flash-preview` fallbacks via `google-genai`):**
  1. **Intake Agent:** Extracts structured item attributes and private `hidden_details` from photos + descriptions.
  2. **Autonomous Matcher:** Scores visual/semantic overlap and spatiotemporal proximity between lost and found items.
  3. **Ownership Verifier Agent:** Generates 2–3 non-leading verification questions from private details and evaluates claimant answers.
  4. **Recovery Coordinator:** Streams live SSE notifications (`GET /api/v1/events`) and manages safe handoff codes (`open` → `matched` → `verifying` → `confirmed` → `recovered`).
* **Persistence:** **Google Cloud Firestore** (`DB_BACKEND=firestore`, supports GCP ADC or `FIREBASE_SERVICE_ACCOUNT_JSON` for card-free Firebase Spark Plan) with zero-config **SQLite** fallback (`DB_BACKEND=sqlite`) for local development and tests.
* **Security & Privacy:** Public listings redact private owner-verification clues and keep found-item photos hidden until ownership is confirmed; high-entropy single-use handoff codes are stored only as PBKDF2-SHA256 verifiers, delivered via a contact-verified private receipt, and protected with route-level rate limiting and failed-attempt throttling.
* **Deployment:** Multi-stage **Google Cloud Run** container (`Dockerfile`) and **Vercel** (`vercel.json`).

## Local Development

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

### Tests
```bash
# Frontend unit + axe-core WCAG accessibility tests
cd frontend && npm test

# Backend unit + integration tests
cd backend && pytest
```

## Deploy to Google Cloud Run (via Cloud Shell)
```bash
# Recommended: durable Cloud Firestore persistence + Gemini 3.8 Flash
gcloud run deploy lost-and-found-detective \
  --source . \
  --region us-central1 \
  --allow-unauthenticated \
  --set-env-vars "GEMINI_API_KEY=YOUR_KEY,DB_BACKEND=firestore,GOOGLE_CLOUD_PROJECT=YOUR_PROJECT_ID"
```
*(For zero-setup local/ephemeral testing on Cloud Run without Firestore, use `DB_BACKEND=sqlite`.)*
