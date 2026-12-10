from datetime import datetime, timedelta, timezone
from io import BytesIO
from types import SimpleNamespace

from fastapi.testclient import TestClient
from PIL import Image

from app import main
from app.agents import GeminiAgents
from app.repository import SQLiteRepository
from app.schemas import PrivateExtraction
from app.security import rate_limiter


class OfflineAgents:
    ready = False

    def extract(self, title, description, image):
        return PrivateExtraction(
            category="bag",
            color_palette=["navy"],
            brand=None,
            distinguishing_marks=["stitched initials"],
            ocr_text=[],
            normalized_summary="Navy backpack found near library desk.",
            hidden_details=["blue stitched initials AB inside the front pocket", "SECRET-9941"],
        )


def test_public_item_and_description_hide_private_facts_across_all_endpoints(tmp_path, monkeypatch):
    rate_limiter.reset()
    monkeypatch.setattr(main, "repository", SQLiteRepository(str(tmp_path / "db.sqlite")))
    monkeypatch.setattr(main, "agents", OfflineAgents())
    client = TestClient(main.app)

    found_resp = client.post(
        "/api/v1/items",
        data={
            "report_type": "found",
            "title": "Navy backpack",
            "description": "Found navy backpack with SECRET-9941 and blue stitched initials AB inside the front pocket.",
            "location_text": "Library",
            "event_timestamp": datetime.now(timezone.utc).isoformat(),
            "reporter_name": "Finder",
            "reporter_contact": "private-contact@example.test",
        },
    )
    assert found_resp.status_code == 201
    item_id = found_resp.json()["item"]["id"]

    lost_resp = client.post(
        "/api/v1/items",
        data={
            "report_type": "lost",
            "title": "Navy backpack",
            "description": "Lost my navy backpack near library.",
            "location_text": "Library",
            "event_timestamp": datetime.now(timezone.utc).isoformat(),
            "reporter_name": "Owner",
            "reporter_contact": "owner@example.test",
        },
    )
    assert lost_resp.status_code == 201

    for response in (
        found_resp,
        client.get("/api/v1/items"),
        client.get(f"/api/v1/items/{item_id}"),
        client.get("/api/v1/matches"),
        client.get("/api/v1/notifications"),
    ):
        assert response.status_code == 200 if response is not found_resp else 201
        body = response.text
        assert "private-contact@example.test" not in body
        assert "SECRET-9941" not in body
        assert "blue stitched initials AB inside the front pocket" not in body


def test_private_handoff_code_delivery_throttling_and_single_use_recovery(tmp_path, monkeypatch):
    rate_limiter.reset()
    repo = SQLiteRepository(str(tmp_path / "db.sqlite"))
    monkeypatch.setattr(main, "repository", repo)
    monkeypatch.setattr(main, "agents", OfflineAgents())
    client = TestClient(main.app)

    shared = {
        "title": "Navy bag with stitched initials",
        "description": "A navy bag left near the library desk.",
        "location_text": "Library desk",
        "event_timestamp": datetime.now(timezone.utc).isoformat(),
        "reporter_name": "Reporter",
        "reporter_contact": "private-contact@example.test",
    }
    assert client.post("/api/v1/items", data={**shared, "report_type": "found"}).status_code == 201
    lost_response = client.post("/api/v1/items", data={**shared, "report_type": "lost"})
    assert lost_response.status_code == 201
    match_id = lost_response.json()["matches"][0]["id"]

    session = client.post(
        "/api/v1/verifications/start",
        json={"match_id": match_id, "claimant_name": "Owner", "claimant_contact": "owner@example.test"},
    )
    assert session.status_code == 201
    verification_id = session.json()["verification_id"]
    answers = [
        {"question_id": q["id"], "answer": "blue stitched initials AB inside the front pocket SECRET-9941"}
        for q in session.json()["questions"]
    ]
    result = client.post(f"/api/v1/verifications/{verification_id}/submit", json={"answers": answers})
    assert result.status_code == 200
    assert result.json()["status"] == "confirmed"
    # Handoff code must never be exposed directly in general verification response
    assert result.json()["handoff_code"] is None

    # Wrong claimant contact cannot retrieve private handoff code
    bad_delivery = client.post(
        f"/api/v1/verifications/{verification_id}/deliver-code",
        json={"claimant_contact": "attacker@example.test"},
    )
    assert bad_delivery.status_code == 403

    # Verified claimant retrieves high-entropy code once; replay is rejected
    delivery = client.post(
        f"/api/v1/verifications/{verification_id}/deliver-code",
        json={"claimant_contact": "owner@example.test"},
    )
    assert delivery.status_code == 200
    handoff_code = delivery.json()["handoff_code"]
    assert handoff_code.startswith("LF-")
    assert len(handoff_code) >= 15

    replay_delivery = client.post(
        f"/api/v1/verifications/{verification_id}/deliver-code",
        json={"claimant_contact": "owner@example.test"},
    )
    assert replay_delivery.status_code == 409

    recovery = client.post(
        "/api/v1/recoveries",
        json={
            "match_id": match_id,
            "verification_id": verification_id,
            "pickup_location": "Security desk",
            "pickup_time": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(),
        },
    )
    assert recovery.status_code == 201
    assert recovery.json()["handoff_code"] is None
    recovery_id = recovery.json()["id"]

    # DB stores only hashed verifier, never plaintext code
    stored_recovery = repo.get("recoveries", recovery_id)
    assert handoff_code not in str(stored_recovery)

    # Invalid code returns 403, valid code completes recovery, replay returns 409
    assert client.post(f"/api/v1/recoveries/{recovery_id}/complete", json={"handoff_code": "LF-WRONG000000"}).status_code == 403
    completed = client.post(f"/api/v1/recoveries/{recovery_id}/complete", json={"handoff_code": handoff_code})
    assert completed.status_code == 200
    assert completed.json()["status"] == "recovered"
    assert completed.json()["handoff_code"] is None

    assert client.post(f"/api/v1/recoveries/{recovery_id}/complete", json={"handoff_code": handoff_code}).status_code == 409


def test_recovery_throttles_after_max_failed_attempts(tmp_path, monkeypatch):
    rate_limiter.reset()
    monkeypatch.setattr(main, "repository", SQLiteRepository(str(tmp_path / "db.sqlite")))
    monkeypatch.setattr(main, "agents", OfflineAgents())
    monkeypatch.setattr(main.settings, "recovery_max_failed_attempts", 3)
    client = TestClient(main.app)

    shared = {
        "title": "Navy bag",
        "description": "Found near library.",
        "location_text": "Library",
        "event_timestamp": datetime.now(timezone.utc).isoformat(),
        "reporter_name": "Reporter",
        "reporter_contact": "rep@example.test",
    }
    client.post("/api/v1/items", data={**shared, "report_type": "found"})
    lost = client.post("/api/v1/items", data={**shared, "report_type": "lost"})
    match_id = lost.json()["matches"][0]["id"]
    ver = client.post(
        "/api/v1/verifications/start",
        json={"match_id": match_id, "claimant_name": "Owner", "claimant_contact": "owner@example.test"},
    ).json()
    client.post(
        f"/api/v1/verifications/{ver['verification_id']}/submit",
        json={"answers": [{"question_id": q["id"], "answer": "blue stitched initials AB SECRET-9941"} for q in ver["questions"]]},
    )
    rec = client.post(
        "/api/v1/recoveries",
        json={
            "match_id": match_id,
            "verification_id": ver["verification_id"],
            "pickup_location": "Desk",
            "pickup_time": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(),
        },
    ).json()

    assert client.post(f"/api/v1/recoveries/{rec['id']}/complete", json={"handoff_code": "LF-BAD1"}).status_code == 403
    assert client.post(f"/api/v1/recoveries/{rec['id']}/complete", json={"handoff_code": "LF-BAD2"}).status_code == 403
    locked = client.post(f"/api/v1/recoveries/{rec['id']}/complete", json={"handoff_code": "LF-BAD3"})
    assert locked.status_code == 429
    assert locked.json()["error"]["code"] == "RATE_LIMITED"


def test_dismiss_match_and_delete_item_and_rate_limit(tmp_path, monkeypatch):
    rate_limiter.reset()
    monkeypatch.setattr(main, "repository", SQLiteRepository(str(tmp_path / "db.sqlite")))
    monkeypatch.setattr(main, "agents", OfflineAgents())
    monkeypatch.setattr(main.settings, "gemini_route_limit_per_window", 4)
    client = TestClient(main.app)

    shared = {
        "title": "Silver Bottle",
        "description": "Insulated silver bottle found in lab.",
        "location_text": "Lab 2",
        "event_timestamp": datetime.now(timezone.utc).isoformat(),
        "reporter_name": "Finder",
        "reporter_contact": "f@example.test",
    }
    found = client.post("/api/v1/items", data={**shared, "report_type": "found"}).json()["item"]
    lost = client.post("/api/v1/items", data={**shared, "report_type": "lost"}).json()
    match_id = lost["matches"][0]["id"]

    dismiss = client.post(f"/api/v1/matches/{match_id}/dismiss", json={"reason": "Wrong size"})
    assert dismiss.status_code == 200
    assert dismiss.json()["status"] == "dismissed"
    assert client.get("/api/v1/matches").json()["matches"] == []

    deleted = client.delete(f"/api/v1/items/{found['id']}")
    assert deleted.status_code == 200
    assert client.get(f"/api/v1/items/{found['id']}").status_code == 404

    # 3rd & 4th items allowed, 5th hits rate limit (429)
    assert client.post("/api/v1/items", data={**shared, "report_type": "lost"}).status_code == 201
    assert client.post("/api/v1/items", data={**shared, "report_type": "lost"}).status_code == 201
    throttled = client.post("/api/v1/items", data={**shared, "report_type": "lost"})
    assert throttled.status_code == 429
    assert throttled.json()["error"]["code"] == "RATE_LIMITED"


def test_validation_errors_use_contract_envelope(tmp_path, monkeypatch):
    rate_limiter.reset()
    monkeypatch.setattr(main, "repository", SQLiteRepository(str(tmp_path / "db.sqlite")))
    client = TestClient(main.app)
    response = client.post("/api/v1/verifications/start", json={"unexpected": "field"})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"
    assert "detail" not in response.json()


def test_found_image_is_private_until_verification(tmp_path, monkeypatch):
    rate_limiter.reset()
    monkeypatch.setattr(main, "repository", SQLiteRepository(str(tmp_path / "db.sqlite")))
    monkeypatch.setattr(main, "agents", OfflineAgents())
    client = TestClient(main.app)
    image_bytes = BytesIO()
    Image.new("RGB", (2, 2), color="navy").save(image_bytes, format="PNG")
    response = client.post(
        "/api/v1/items",
        data={
            "report_type": "found",
            "title": "Navy bag",
            "description": "Found near the library.",
            "location_text": "Library",
            "event_timestamp": datetime.now(timezone.utc).isoformat(),
            "reporter_name": "Finder",
            "reporter_contact": "finder@example.test",
        },
        files={"image": ("item.png", image_bytes.getvalue(), "image/png")},
    )
    assert response.status_code == 201
    assert response.json()["item"]["image_url"] is None
    image_response = client.get(f"/api/v1/items/{response.json()['item']['id']}/image")
    assert image_response.status_code == 404


def test_gemini_agents_uses_models_generate_content():
    calls = []

    class FakeModels:
        def generate_content(self, **kwargs):
            calls.append(kwargs)
            return SimpleNamespace(
                text='{"category":"electronics","color_palette":["black"],"brand":"Sony","distinguishing_marks":["blue lanyard"],"ocr_text":[],"normalized_summary":"Black Sony headphones","hidden_details":["sticker inside earcup"]}'
            )

    agent = GeminiAgents()
    agent.client = SimpleNamespace(models=FakeModels())
    extracted = agent.extract("Sony Headphones", "Black wireless headphones", (b"fakeimg", "image/jpeg"))
    assert extracted.brand == "Sony"
    assert extracted.hidden_details == ["sticker inside earcup"]
    assert len(calls) == 1
    assert len(calls[0]["contents"]) == 2


def test_gemini_agents_falls_back_to_secondary_model():
    attempted_models = []

    class FlakyModels:
        def generate_content(self, **kwargs):
            attempted_models.append(kwargs["model"])
            if len(attempted_models) == 1:
                raise RuntimeError("503 UNAVAILABLE")
            return SimpleNamespace(
                text='{"category":"electronics","color_palette":["black"],"brand":"Sony","distinguishing_marks":[],"ocr_text":[],"normalized_summary":"Black Sony headphones","hidden_details":["serial tag"]}'
            )

    agent = GeminiAgents()
    agent.client = SimpleNamespace(models=FlakyModels())
    extracted = agent.extract("Sony Headphones", "Black headphones", None)
    assert len(attempted_models) == 2
    assert extracted.brand == "Sony"


def test_create_repository_falls_back_on_readonly_oserror(monkeypatch):
    from app import repository as repo_mod

    attempted = []
    real_sqlite = repo_mod.SQLiteRepository

    def fake_sqlite(path: str):
        attempted.append(path)
        if path == "./data/lost_found.db":
            raise OSError("Read-only file system")
        return real_sqlite(":memory:")

    monkeypatch.setattr(repo_mod, "SQLiteRepository", fake_sqlite)
    monkeypatch.setattr(repo_mod.settings, "db_backend", "sqlite")
    monkeypatch.setattr(repo_mod.settings, "sqlite_path", "./data/lost_found.db")
    monkeypatch.delenv("VERCEL", raising=False)
    monkeypatch.delenv("VERCEL_ENV", raising=False)

    created = repo_mod.create_repository()
    assert attempted[0] == "./data/lost_found.db"
    assert attempted[1] == "/tmp/lost_found.db"
    assert created is not None
