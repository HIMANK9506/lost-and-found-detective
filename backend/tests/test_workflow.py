from datetime import datetime, timedelta, timezone
from io import BytesIO

from fastapi.testclient import TestClient
from PIL import Image

from app import main
from app.repository import SQLiteRepository
from app.schemas import PrivateExtraction


class OfflineAgents:
    ready = False

    def extract(self, title, description, image):
        return PrivateExtraction(
            category="bag",
            color_palette=["navy"],
            brand=None,
            distinguishing_marks=["stitched initials"],
            ocr_text=[],
            normalized_summary=f"navy bag with stitched initials {description[:100]}",
            hidden_details=["blue stitched initials AB inside the front pocket"],
        )


def test_public_item_hides_contact_and_private_verification_facts(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "repository", SQLiteRepository(str(tmp_path / "db.sqlite")))
    monkeypatch.setattr(main, "agents", OfflineAgents())
    client = TestClient(main.app)

    response = client.post("/api/v1/items", data={
        "report_type": "found", "title": "Navy bag", "description": "Bag found in the library.",
        "location_text": "Library", "event_timestamp": datetime.now(timezone.utc).isoformat(),
        "reporter_name": "Finder", "reporter_contact": "private-contact@example.test",
    })
    assert response.status_code == 201
    serialized = response.text
    assert "private-contact@example.test" not in serialized
    assert "blue stitched initials AB inside the front pocket" not in serialized
    assert "stitched initials" not in serialized
    assert response.json()["item"]["image_url"] is None


def test_lost_found_verification_and_recovery_flow(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "repository", SQLiteRepository(str(tmp_path / "db.sqlite")))
    monkeypatch.setattr(main, "agents", OfflineAgents())
    client = TestClient(main.app)
    shared = {
        "title": "Navy bag with stitched initials",
        "description": "A navy bag with stitched initials was left near the library desk.",
        "location_text": "Library desk",
        "event_timestamp": datetime.now(timezone.utc).isoformat(),
        "reporter_name": "Reporter",
        "reporter_contact": "private-contact@example.test",
    }
    assert client.post("/api/v1/items", data={**shared, "report_type": "found"}).status_code == 201
    lost_response = client.post("/api/v1/items", data={**shared, "report_type": "lost"})
    assert lost_response.status_code == 201
    matches = lost_response.json()["matches"]
    assert matches
    match_id = matches[0]["id"]

    session = client.post("/api/v1/verifications/start", json={
        "match_id": match_id, "claimant_name": "Owner", "claimant_contact": "owner@example.test",
    })
    assert session.status_code == 201
    assert "blue stitched initials AB" not in session.text
    answers = [{"question_id": q["id"], "answer": "blue stitched initials AB inside the front pocket"} for q in session.json()["questions"]]
    result = client.post(f"/api/v1/verifications/{session.json()['verification_id']}/submit", json={"answers": answers})
    assert result.status_code == 200
    assert result.json()["status"] == "confirmed"
    assert "blue stitched initials AB" not in result.text

    recovery = client.post("/api/v1/recoveries", json={
        "match_id": match_id,
        "verification_id": session.json()["verification_id"],
        "pickup_location": "Security desk",
        "pickup_time": (datetime.now(timezone.utc) + timedelta(hours=1)).isoformat(),
    })
    assert recovery.status_code == 201
    recovery_id = recovery.json()["id"]
    invalid_code = "LF-0000" if result.json()["handoff_code"] != "LF-0000" else "LF-9999"
    wrong_code = client.post(f"/api/v1/recoveries/{recovery_id}/complete", json={"handoff_code": invalid_code})
    assert wrong_code.status_code == 403
    completed = client.post(f"/api/v1/recoveries/{recovery_id}/complete", json={"handoff_code": result.json()["handoff_code"]})
    assert completed.status_code == 200
    assert completed.json()["status"] == "recovered"


def test_validation_errors_use_contract_envelope(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "repository", SQLiteRepository(str(tmp_path / "db.sqlite")))
    client = TestClient(main.app)
    response = client.post("/api/v1/verifications/start", json={"unexpected": "field"})
    assert response.status_code == 422
    assert response.json()["error"]["code"] == "VALIDATION_ERROR"
    assert "detail" not in response.json()


def test_found_image_is_private_until_verification(tmp_path, monkeypatch):
    monkeypatch.setattr(main, "repository", SQLiteRepository(str(tmp_path / "db.sqlite")))
    monkeypatch.setattr(main, "agents", OfflineAgents())
    client = TestClient(main.app)
    image_bytes = BytesIO()
    Image.new("RGB", (2, 2), color="navy").save(image_bytes, format="PNG")
    response = client.post(
        "/api/v1/items",
        data={
            "report_type": "found", "title": "Navy bag", "description": "Found near the library.",
            "location_text": "Library", "event_timestamp": datetime.now(timezone.utc).isoformat(),
            "reporter_name": "Finder", "reporter_contact": "finder@example.test",
        },
        files={"image": ("item.png", image_bytes.getvalue(), "image/png")},
    )
    assert response.status_code == 201
    assert response.json()["item"]["image_url"] is None
    image_response = client.get(f"/api/v1/items/{response.json()['item']['id']}/image")
    assert image_response.status_code == 404


def test_gemini_agents_uses_models_generate_content():
    from types import SimpleNamespace
    from app.agents import GeminiAgents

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
    from types import SimpleNamespace
    from app.agents import GeminiAgents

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
