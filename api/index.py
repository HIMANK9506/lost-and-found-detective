import os
import sys
from pathlib import Path

# Serverless filesystems are read-only outside /tmp
if os.getenv("VERCEL") or not os.access(Path(__file__).resolve().parent.parent, os.W_OK):
    os.environ.setdefault("SQLITE_PATH", "/tmp/lost_found.db")

BACKEND_DIR = Path(__file__).resolve().parent.parent / "backend"
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))

from app.main import app  # noqa: E402,F401
