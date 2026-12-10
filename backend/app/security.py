import base64
import hashlib
import hmac
import io
import re
import secrets
import threading
import time
from collections import defaultdict, deque

from fastapi import HTTPException, Request, UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError

from .config import settings

ALLOWED_FORMATS = {"JPEG", "PNG", "WEBP"}
MAX_PIXELS = 40_000_000
FIRESTORE_SAFE_BYTES = 600_000
STOP_WORDS = {"this", "that", "with", "from", "near", "inside", "under", "item", "found", "lost", "black", "blue"}
_SCRIPT_STYLE_RE = re.compile(r"<(?:script|style)\b[^>]*>.*?</(?:script|style)>", re.IGNORECASE | re.DOTALL)
_HTML_TAG_RE = re.compile(r"<[^>]+>")
_CTRL_CHARS_RE = re.compile(r"[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]")


def sanitize_text(value: str) -> str:
    """Strip script/style blocks, HTML tags, and control characters from untrusted text."""
    if not value:
        return ""
    cleaned = _SCRIPT_STYLE_RE.sub(" ", value)
    cleaned = _HTML_TAG_RE.sub("", cleaned)
    cleaned = _CTRL_CHARS_RE.sub("", cleaned)
    return re.sub(r"[ \t]{2,}", " ", cleaned).strip()


class SlidingWindowRateLimiter:
    """Thread-safe in-memory sliding-window rate limiter per client IP and route scope."""

    def __init__(self) -> None:
        self._lock = threading.Lock()
        self._buckets: dict[tuple[str, str], deque[float]] = defaultdict(deque)

    def check(self, scope: str, key: str, limit: int, window_seconds: int) -> None:
        now = time.monotonic()
        cutoff = now - max(1, window_seconds)
        bucket_key = (scope, key or "unknown")
        with self._lock:
            bucket = self._buckets[bucket_key]
            while bucket and bucket[0] <= cutoff:
                bucket.popleft()
            if len(bucket) >= max(1, limit):
                raise HTTPException(
                    429,
                    detail={
                        "code": "RATE_LIMITED",
                        "message": "Too many requests in a short period. Please wait before trying again.",
                    },
                )
            bucket.append(now)

    def reset(self) -> None:
        with self._lock:
            self._buckets.clear()


rate_limiter = SlidingWindowRateLimiter()


def client_ip(request: Request) -> str:
    forwarded = request.headers.get("x-forwarded-for", "")
    if forwarded:
        return forwarded.split(",")[0].strip()
    return request.client.host if request.client else "unknown"


def generate_handoff_code() -> str:
    return f"LF-{secrets.token_hex(6).upper()}"


def hash_handoff_code(code: str, salt: str) -> str:
    return hashlib.pbkdf2_hmac(
        "sha256",
        code.strip().encode("utf-8"),
        salt.encode("utf-8"),
        100_000,
    ).hex()


def verify_handoff_code(code: str, salt: str, expected_hash: str) -> bool:
    if not salt or not expected_hash:
        return False
    candidate = hash_handoff_code(code, salt)
    return hmac.compare_digest(candidate, expected_hash)


def _derive_stream_key(secret: str, nonce: bytes, length: int) -> bytes:
    out = bytearray()
    counter = 0
    while len(out) < length:
        block = hashlib.sha256(secret.encode("utf-8") + nonce + counter.to_bytes(4, "big")).digest()
        out.extend(block)
        counter += 1
    return bytes(out[:length])


def seal_handoff_code(code: str, secret: str) -> str:
    nonce = secrets.token_bytes(16)
    plaintext = code.encode("utf-8")
    stream = _derive_stream_key(secret, nonce, len(plaintext))
    ciphertext = bytes(a ^ b for a, b in zip(plaintext, stream))
    tag = hmac.new(secret.encode("utf-8"), nonce + ciphertext, hashlib.sha256).digest()
    return base64.urlsafe_b64encode(nonce + tag + ciphertext).decode("ascii")


def unseal_handoff_code(sealed: str, secret: str) -> str | None:
    try:
        raw = base64.urlsafe_b64decode(sealed.encode("ascii"))
        if len(raw) <= 48:
            return None
        nonce, tag, ciphertext = raw[:16], raw[16:48], raw[48:]
        expected_tag = hmac.new(secret.encode("utf-8"), nonce + ciphertext, hashlib.sha256).digest()
        if not hmac.compare_digest(tag, expected_tag):
            return None
        stream = _derive_stream_key(secret, nonce, len(ciphertext))
        plaintext = bytes(a ^ b for a, b in zip(ciphertext, stream))
        return plaintext.decode("utf-8")
    except Exception:
        return None


def redact_private_text(text: str, private_facts: list[str]) -> str:
    if not text:
        return ""
    scrubbed = text
    # Scrub exact phrases and identifying tokens from private facts
    for fact in private_facts:
        clean_fact = fact.strip()
        if len(clean_fact) >= 4:
            scrubbed = re.sub(re.escape(clean_fact), "[redacted]", scrubbed, flags=re.IGNORECASE)
        for token in re.findall(r"[A-Za-z0-9_-]{4,}", clean_fact):
            if token.lower() in STOP_WORDS:
                continue
            scrubbed = re.sub(rf"(?<!\w){re.escape(token)}(?!\w)", "[redacted]", scrubbed, flags=re.IGNORECASE)
    # Scrub obvious serials, secret tags, and long numeric codes
    scrubbed = re.sub(r"\b(?:SECRET|PIN|CODE|TAG|ID|SN)[-:#]?[A-Za-z0-9-]{3,}\b", "[redacted]", scrubbed, flags=re.IGNORECASE)
    scrubbed = re.sub(r"#[A-Za-z0-9-]{4,}", "[redacted]", scrubbed)
    scrubbed = re.sub(r"\b\d{4,}\b", "[redacted]", scrubbed)
    return re.sub(r"\s{2,}", " ", scrubbed).strip()


def sanitize_public_description(
    raw_description: str,
    normalized_summary: str,
    private_facts: list[str],
    report_type: str,
) -> str:
    if report_type == "found":
        candidate = (normalized_summary or "").strip() or "Found item report logged for ownership verification."
        return redact_private_text(candidate, private_facts)[:300]
    return redact_private_text(raw_description, private_facts)[:500]


async def read_safe_image(upload: UploadFile | None) -> tuple[bytes, str] | None:
    if upload is None:
        return None
    limit = max(1, settings.max_upload_mb) * 1024 * 1024
    data = await upload.read(limit + 1)
    if not data:
        raise HTTPException(400, detail={"code": "INVALID_IMAGE", "message": "The uploaded image is empty."})
    if len(data) > limit:
        raise HTTPException(413, detail={"code": "IMAGE_TOO_LARGE", "message": f"Image must be {settings.max_upload_mb} MB or smaller."})
    try:
        with Image.open(io.BytesIO(data)) as source:
            if source.format not in ALLOWED_FORMATS:
                raise HTTPException(415, detail={"code": "UNSUPPORTED_IMAGE", "message": "Upload a JPEG, PNG, or WebP image."})
            if source.width * source.height > MAX_PIXELS:
                raise HTTPException(413, detail={"code": "IMAGE_DIMENSIONS_TOO_LARGE", "message": "Image dimensions are too large."})
            source.load()
            image = ImageOps.exif_transpose(source).convert("RGB")
            image.thumbnail((1280, 1280))
            for quality in (82, 72, 62, 52):
                output = io.BytesIO()
                image.save(output, format="JPEG", quality=quality, optimize=True, progressive=True)
                normalized = output.getvalue()
                if settings.db_backend.lower() != "firestore" or len(normalized) <= FIRESTORE_SAFE_BYTES:
                    return normalized, "image/jpeg"
    except (UnidentifiedImageError, OSError, Image.DecompressionBombError) as exc:
        raise HTTPException(415, detail={"code": "INVALID_IMAGE", "message": "The image file could not be decoded safely."}) from exc
    raise HTTPException(413, detail={"code": "IMAGE_TOO_LARGE", "message": "This image cannot be safely stored. Try a smaller or simpler image."})
