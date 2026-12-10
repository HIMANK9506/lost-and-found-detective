import io
from fastapi import HTTPException, UploadFile
from PIL import Image, ImageOps, UnidentifiedImageError

from .config import settings

ALLOWED_FORMATS = {"JPEG", "PNG", "WEBP"}
MAX_PIXELS = 40_000_000
FIRESTORE_SAFE_BYTES = 600_000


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
