import json
import os
import sqlite3
from pathlib import Path
from typing import Any, Protocol

from .config import settings


class Repository(Protocol):
    def get(self, collection: str, key: str) -> dict[str, Any] | None: ...
    def put(self, collection: str, key: str, value: dict[str, Any]) -> None: ...
    def list(self, collection: str) -> list[dict[str, Any]]: ...
    def delete(self, collection: str, key: str) -> bool: ...


class SQLiteRepository:
    def __init__(self, path: str):
        self.path = path
        if path != ":memory:":
            Path(path).parent.mkdir(parents=True, exist_ok=True)
        with self._connect() as db:
            db.execute("CREATE TABLE IF NOT EXISTS records (collection TEXT NOT NULL, record_id TEXT NOT NULL, payload TEXT NOT NULL, PRIMARY KEY(collection, record_id))")

    def _connect(self):
        db = sqlite3.connect(self.path, timeout=10)
        db.row_factory = sqlite3.Row
        return db

    def get(self, collection: str, key: str) -> dict[str, Any] | None:
        with self._connect() as db:
            row = db.execute("SELECT payload FROM records WHERE collection=? AND record_id=?", (collection, key)).fetchone()
        return json.loads(row["payload"]) if row else None

    def put(self, collection: str, key: str, value: dict[str, Any]) -> None:
        payload = json.dumps(value, separators=(",", ":"), ensure_ascii=False)
        with self._connect() as db:
            db.execute("INSERT INTO records(collection, record_id, payload) VALUES(?,?,?) ON CONFLICT(collection, record_id) DO UPDATE SET payload=excluded.payload", (collection, key, payload))

    def list(self, collection: str) -> list[dict[str, Any]]:
        with self._connect() as db:
            rows = db.execute("SELECT payload FROM records WHERE collection=? ORDER BY rowid DESC LIMIT 1000", (collection,)).fetchall()
        return [json.loads(row["payload"]) for row in rows]

    def delete(self, collection: str, key: str) -> bool:
        with self._connect() as db:
            cursor = db.execute("DELETE FROM records WHERE collection=? AND record_id=?", (collection, key))
        return cursor.rowcount > 0


class FirestoreRepository:
    def __init__(self, project: str | None = None):
        from google.cloud import firestore

        if settings.firebase_service_account_json.strip():
            from google.oauth2 import service_account

            info = json.loads(settings.firebase_service_account_json)
            creds = service_account.Credentials.from_service_account_info(info)
            resolved_project = project or info.get("project_id") or None
            self.client = firestore.Client(project=resolved_project, credentials=creds)
        else:
            self.client = firestore.Client(project=project or None)

    def get(self, collection: str, key: str) -> dict[str, Any] | None:
        snapshot = self.client.collection(collection).document(key).get()
        return snapshot.to_dict() if snapshot.exists else None

    def put(self, collection: str, key: str, value: dict[str, Any]) -> None:
        self.client.collection(collection).document(key).set(value)

    def list(self, collection: str) -> list[dict[str, Any]]:
        return [snapshot.to_dict() for snapshot in self.client.collection(collection).limit(1000).stream()]

    def delete(self, collection: str, key: str) -> bool:
        doc_ref = self.client.collection(collection).document(key)
        exists = doc_ref.get().exists
        doc_ref.delete()
        return exists


def create_repository() -> Repository:
    backend = settings.db_backend.strip().lower()
    if backend == "firestore":
        return FirestoreRepository(settings.google_cloud_project)
    if backend == "sqlite":
        sqlite_path = settings.sqlite_path
        if (os.getenv("VERCEL") or os.getenv("VERCEL_ENV")) and sqlite_path.startswith("./"):
            sqlite_path = "/tmp/lost_found.db"
        try:
            return SQLiteRepository(sqlite_path)
        except OSError:
            try:
                return SQLiteRepository("/tmp/lost_found.db")
            except OSError:
                return SQLiteRepository(":memory:")
    raise ValueError("DB_BACKEND must be either 'sqlite' or 'firestore'.")


repository = create_repository()
