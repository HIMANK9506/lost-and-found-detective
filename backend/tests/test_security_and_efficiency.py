from io import BytesIO
from types import SimpleNamespace

from fastapi.testclient import TestClient

from app import main
from app.agents import GeminiAgents, LruCache
from app.repository import SQLiteRepository
from app.security import rate_limiter, sanitize_text


def test_sanitize_text_strips_scripts_tags_and_control_chars():
    dirty = "  Hello <script>alert(1)</script><b>World</b>\x00\x07!  "
    assert sanitize_text(dirty) == "Hello World!"


def test_lru_cache_eviction_and_ttl(monkeypatch):
    clock = [100.0]
    monkeypatch.setattr("app.agents.time.monotonic", lambda: clock[0])
    cache: LruCache[str] = LruCache(max_entries=2, ttl_seconds=10.0)
    cache.set("k1", "v1")
    cache.set("k2", "v2")
    assert cache.get("k1") == "v1"  # refreshes k1 so k2 is LRU
    cache.set("k3", "v3")
    assert cache.get("k2") is None
    assert cache.get("k1") == "v1"
    clock[0] = 111.0
    assert cache.get("k1") is None


def test_gemini_agents_caches_identical_json_requests():
    calls = []

    class CountingModels:
        def generate_content(self, **kwargs):
            calls.append(kwargs)
            return SimpleNamespace(
                text='{"category":"electronics","color_palette":["black"],"brand":"Sony","distinguishing_marks":[],"ocr_text":[],"normalized_summary":"Black Sony item","hidden_details":["scratch"]}'
            )

    agent = GeminiAgents()
    agent.client = SimpleNamespace(models=CountingModels())
    first = agent.extract("Sony Earbuds", "Black case", (b"imgbytes", "image/jpeg"))
    second = agent.extract("Sony Earbuds", "Black case", (b"imgbytes", "image/jpeg"))
    assert first == second
    assert len(calls) == 1


def test_health_endpoints_and_security_headers():
    client = TestClient(main.app)
    for path in ("/health", "/api/health"):
        resp = client.get(path)
        assert resp.status_code == 200
        assert resp.json()["status"] == "ok"
        assert resp.headers["x-content-type-options"] == "nosniff"
        assert resp.headers["x-frame-options"] == "DENY"
        assert "default-src 'self'" in resp.headers["content-security-policy"]


def test_create_item_rejects_spoofed_image_and_sanitizes_xss(tmp_path, monkeypatch):
    rate_limiter.reset()
    monkeypatch.setattr(main, "repository", SQLiteRepository(str(tmp_path / "db.sqlite")))
    client = TestClient(main.app)

    bad_img = client.post(
        "/api/v1/items",
        data={
            "report_type": "lost",
            "title": "Wallet",
            "description": "Black leather wallet lost near gate.",
            "location_text": "Gate 1",
            "event_timestamp": "2026-12-10T08:00:00Z",
            "reporter_name": "Alex",
            "reporter_contact": "alex@example.test",
        },
        files={"image": ("fake.png", BytesIO(b"not-a-real-image").getvalue(), "image/png")},
    )
    assert bad_img.status_code == 415
    assert bad_img.json()["error"]["code"] == "INVALID_IMAGE"

    xss_item = client.post(
        "/api/v1/items",
        data={
            "report_type": "lost",
            "title": "<script>alert(1)</script>Blue Keychain",
            "description": "<b>Metal</b> keychain lost near library.",
            "location_text": "<i>Library</i>",
            "event_timestamp": "2026-12-10T08:00:00Z",
            "reporter_name": "Alex",
            "reporter_contact": "alex@example.test",
        },
    )
    assert xss_item.status_code == 201
    item = xss_item.json()["item"]
    assert "<script>" not in item["title"]
    assert "<b>" not in item["description"]
    assert "<i>" not in item["location_text"]
