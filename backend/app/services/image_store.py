from __future__ import annotations

import base64
from io import BytesIO
import ntpath
from pathlib import Path
import shutil
import uuid

from PIL import Image, ImageOps, UnidentifiedImageError

from app.config import ALLOWED_IMAGE_MIMES, MAX_UPLOAD_BYTES, get_settings_paths

MIN_IMAGE_EDGE = 256
MAX_IMAGE_EDGE = 4096
MAX_IMAGE_PIXELS = 40_000_000
JPEG_QUALITY = 88


class ImageValidationError(ValueError):
    """Raised when uploaded image data or a stored image path fails validation."""


def _validate_positive_id(value: int, field_name: str) -> int:
    """Validate that an entity identifier is a positive integer (excluding bool)."""
    if isinstance(value, bool):
        raise ImageValidationError(f"{field_name} must be a positive integer.")
    try:
        parsed = int(value)
    except (TypeError, ValueError) as exc:
        raise ImageValidationError(f"{field_name} must be a positive integer.") from exc
    if parsed <= 0:
        raise ImageValidationError(f"{field_name} must be a positive integer.")
    return parsed


def _to_rgb(image: Image.Image) -> Image.Image:
    """Convert any Pillow image mode (including alpha/palette) cleanly to RGB."""
    has_transparency = image.mode in ("RGBA", "LA", "PA") or (
        image.mode == "P" and "transparency" in image.info
    )
    if has_transparency:
        with image.convert("RGBA") as rgba:
            background = Image.new("RGB", rgba.size, (255, 255, 255))
            background.paste(rgba, mask=rgba.getchannel("A"))
            return background
    if image.mode != "RGB":
        return image.convert("RGB")
    return image


def save_uploaded_image(
    *,
    raw_bytes: bytes,
    content_type: str,
    study_id: int,
    visit_id: int,
    max_image_edge: int = 2048,
) -> str:
    """Validate, EXIF-orient, convert to RGB, resize, and store an uploaded image as JPEG."""
    valid_study_id = _validate_positive_id(study_id, "study_id")
    valid_visit_id = _validate_positive_id(visit_id, "visit_id")

    normalized_mime = (content_type or "").split(";", 1)[0].strip().lower()
    if normalized_mime not in ALLOWED_IMAGE_MIMES:
        raise ImageValidationError(f"Unsupported image MIME type: {content_type!r}")
    if not raw_bytes:
        raise ImageValidationError("Uploaded image is empty.")
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise ImageValidationError(
            f"Uploaded image exceeds maximum size of {MAX_UPLOAD_BYTES} bytes."
        )

    edge_limit = max(MIN_IMAGE_EDGE, min(MAX_IMAGE_EDGE, int(max_image_edge)))

    transposed: Image.Image | None = None
    rgb_image: Image.Image | None = None
    try:
        with Image.open(BytesIO(raw_bytes)) as opened:
            if opened.width * opened.height > MAX_IMAGE_PIXELS:
                raise ImageValidationError("图片像素尺寸过大")
            opened.load()
            transposed = ImageOps.exif_transpose(opened)
            try:
                rgb_image = _to_rgb(transposed)
                if rgb_image is opened:
                    rgb_image = opened.copy()
            finally:
                if (
                    transposed is not None
                    and transposed is not opened
                    and transposed is not rgb_image
                ):
                    transposed.close()
    except ImageValidationError:
        if rgb_image is not None:
            rgb_image.close()
        raise
    except (UnidentifiedImageError, Image.DecompressionBombError, OSError, ValueError) as exc:
        if rgb_image is not None:
            rgb_image.close()
        raise ImageValidationError("Uploaded bytes do not form a valid image.") from exc

    with rgb_image:
        if max(rgb_image.size) > edge_limit:
            rgb_image.thumbnail((edge_limit, edge_limit), Image.Resampling.LANCZOS)

        paths = get_settings_paths()
        uploads_root = paths.uploads_dir.resolve()
        target_dir = uploads_root / str(valid_study_id) / str(valid_visit_id)
        if not target_dir.resolve().is_relative_to(uploads_root):
            raise ImageValidationError("Target upload directory escapes uploads root.")
        target_dir.mkdir(parents=True, exist_ok=True)

        filename = f"{uuid.uuid4().hex}.jpg"
        target_file = target_dir / filename
        rgb_image.save(target_file, format="JPEG", quality=JPEG_QUALITY, optimize=True)

    return f"{valid_study_id}/{valid_visit_id}/{filename}"


def resolve_image_path(relative_path: str) -> Path:
    """Resolve a stored relative image path strictly within the uploads root directory."""
    cleaned = (relative_path or "").strip()
    if not cleaned:
        raise ImageValidationError("Image path must not be empty.")
    if "\\" in cleaned or cleaned.startswith("/"):
        raise ImageValidationError(
            f"Backslash or leading slash is not allowed in image path: {relative_path!r}"
        )
    drive, _ = ntpath.splitdrive(cleaned)
    if drive or Path(cleaned).is_absolute():
        raise ImageValidationError(f"Absolute or drive-qualified image paths are not allowed: {relative_path!r}")

    uploads_root = get_settings_paths().uploads_dir.resolve()
    try:
        candidate = (uploads_root / cleaned).resolve()
    except (OSError, ValueError) as exc:
        raise ImageValidationError(f"Invalid image path: {relative_path!r}") from exc
    if candidate == uploads_root or not candidate.is_relative_to(uploads_root):
        raise ImageValidationError(f"Image path escapes uploads directory: {relative_path!r}")
    return candidate


def image_file_to_data_url(relative_path: str) -> str:
    """Read a stored JPEG file and encode it as a base64 data URL."""
    path = resolve_image_path(relative_path)
    if not path.is_file():
        raise ImageValidationError(f"Image file not found: {relative_path!r}")
    encoded = base64.b64encode(path.read_bytes()).decode("ascii")
    return f"data:image/jpeg;base64,{encoded}"


def delete_image_file(relative_path: str) -> None:
    """Delete a single stored image file if it exists."""
    path = resolve_image_path(relative_path)
    if path.is_file():
        path.unlink(missing_ok=True)


def _delete_upload_subdir(*parts: str) -> None:
    uploads_root = get_settings_paths().uploads_dir.resolve()
    target_dir = uploads_root.joinpath(*parts).resolve()
    if target_dir == uploads_root or not target_dir.is_relative_to(uploads_root):
        raise ImageValidationError("Upload directory path escapes uploads root.")
    if target_dir.exists():
        shutil.rmtree(target_dir)


def delete_study_uploads(study_id: int) -> None:
    """Delete all uploaded image directories belonging to a study."""
    valid_study_id = _validate_positive_id(study_id, "study_id")
    _delete_upload_subdir(str(valid_study_id))


def delete_visit_uploads(study_id: int, visit_id: int) -> None:
    """Delete all uploaded images belonging to a single visit."""
    valid_study_id = _validate_positive_id(study_id, "study_id")
    valid_visit_id = _validate_positive_id(visit_id, "visit_id")
    _delete_upload_subdir(str(valid_study_id), str(valid_visit_id))
