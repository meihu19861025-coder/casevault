from __future__ import annotations

import base64
from io import BytesIO
from pathlib import Path

from PIL import Image
import pytest

from app.config import MAX_UPLOAD_BYTES
from app.services.image_store import (
    ImageValidationError,
    delete_image_file,
    delete_study_uploads,
    delete_visit_uploads,
    image_file_to_data_url,
    resolve_image_path,
    save_uploaded_image,
)


def _make_jpeg_with_exif_orientation(width: int, height: int, orientation: int) -> bytes:
    img = Image.new("RGB", (width, height), color=(120, 180, 220))
    exif = Image.Exif()
    exif[0x0112] = orientation
    buf = BytesIO()
    img.save(buf, format="JPEG", exif=exif.tobytes())
    return buf.getvalue()


def test_save_uploaded_image_fixes_exif_orientation_and_resizes_and_data_url(
    temp_data_dir: Path,
) -> None:
    raw = _make_jpeg_with_exif_orientation(3000, 1500, orientation=6)

    rel_path = save_uploaded_image(
        raw_bytes=raw,
        content_type="image/jpeg",
        study_id=12,
        visit_id=34,
        max_image_edge=1024,
    )

    parts = rel_path.split("/")
    assert len(parts) == 3
    assert parts[0] == "12"
    assert parts[1] == "34"
    assert parts[2].endswith(".jpg")
    assert len(parts[2]) == 32 + 4  # uuid4().hex + ".jpg"

    saved_path = resolve_image_path(rel_path)
    assert saved_path.is_file()
    assert saved_path == (temp_data_dir / "uploads" / "12" / "34" / parts[2]).resolve()

    with Image.open(saved_path) as saved_img:
        assert saved_img.format == "JPEG"
        assert saved_img.mode == "RGB"
        # Orientation 6 rotates 90 deg CW (270 CCW), turning 3000x1500 -> 1500x3000,
        # then downscaling to max_image_edge=1024 yields 512x1024.
        assert saved_img.size == (512, 1024)

    data_url = image_file_to_data_url(rel_path)
    assert data_url.startswith("data:image/jpeg;base64,")
    decoded = base64.b64decode(data_url.split(",", 1)[1])
    assert decoded == saved_path.read_bytes()


def test_save_uploaded_image_handles_rgba_png_webp_palette_and_grayscale(
    temp_data_dir: Path,
) -> None:
    # RGBA PNG with fully transparent black pixel -> should composite onto white
    rgba_img = Image.new("RGBA", (64, 64), (0, 0, 0, 0))
    rgba_buf = BytesIO()
    rgba_img.save(rgba_buf, format="PNG")
    rel_png = save_uploaded_image(
        raw_bytes=rgba_buf.getvalue(),
        content_type="image/png",
        study_id=1,
        visit_id=1,
    )
    with Image.open(resolve_image_path(rel_png)) as out_png:
        assert out_png.mode == "RGB"
        r, g, b = out_png.getpixel((32, 32))
        assert (r, g, b) == (255, 255, 255)

    # RGBA WebP
    webp_img = Image.new("RGBA", (64, 64), (10, 20, 30, 0))
    webp_buf = BytesIO()
    webp_img.save(webp_buf, format="WEBP")
    rel_webp = save_uploaded_image(
        raw_bytes=webp_buf.getvalue(),
        content_type="image/webp",
        study_id=1,
        visit_id=2,
    )
    with Image.open(resolve_image_path(rel_webp)) as out_webp:
        assert out_webp.mode == "RGB"
        r, g, b = out_webp.getpixel((32, 32))
        assert (r, g, b) == (255, 255, 255)

    # Grayscale L
    gray_img = Image.new("L", (40, 40), 128)
    gray_buf = BytesIO()
    gray_img.save(gray_buf, format="PNG")
    rel_gray = save_uploaded_image(
        raw_bytes=gray_buf.getvalue(),
        content_type="image/png",
        study_id=1,
        visit_id=3,
    )
    with Image.open(resolve_image_path(rel_gray)) as out_gray:
        assert out_gray.mode == "RGB"

    # Palette P with transparency
    pal_img = Image.new("RGBA", (32, 32), (0, 0, 0, 0)).convert("P")
    pal_buf = BytesIO()
    pal_img.save(pal_buf, format="PNG", transparency=0)
    rel_pal = save_uploaded_image(
        raw_bytes=pal_buf.getvalue(),
        content_type="image/png",
        study_id=1,
        visit_id=4,
    )
    with Image.open(resolve_image_path(rel_pal)) as out_pal:
        assert out_pal.mode == "RGB"


def test_save_uploaded_image_rejects_invalid_inputs(temp_data_dir: Path) -> None:
    valid_buf = BytesIO()
    Image.new("RGB", (32, 32), (255, 0, 0)).save(valid_buf, format="JPEG")
    valid_bytes = valid_buf.getvalue()

    with pytest.raises(ImageValidationError):
        save_uploaded_image(
            raw_bytes=valid_bytes,
            content_type="application/pdf",
            study_id=1,
            visit_id=1,
        )

    with pytest.raises(ImageValidationError):
        save_uploaded_image(
            raw_bytes=b"",
            content_type="image/jpeg",
            study_id=1,
            visit_id=1,
        )

    with pytest.raises(ImageValidationError):
        save_uploaded_image(
            raw_bytes=b"x" * (MAX_UPLOAD_BYTES + 1),
            content_type="image/jpeg",
            study_id=1,
            visit_id=1,
        )

    with pytest.raises(ImageValidationError):
        save_uploaded_image(
            raw_bytes=b"not-a-valid-image-at-all",
            content_type="image/jpeg",
            study_id=1,
            visit_id=1,
        )


def test_resolve_image_path_blocks_traversal_and_delete_helpers_clean_up(
    temp_data_dir: Path,
) -> None:
    for bad_path in [
        "",
        "   ",
        ".",
        "/",
        "../../etc/passwd",
        "1/2/../../../secret.txt",
        "/etc/passwd",
        str(temp_data_dir),
    ]:
        with pytest.raises(ImageValidationError):
            resolve_image_path(bad_path)

    buf = BytesIO()
    Image.new("RGB", (50, 50), (0, 128, 255)).save(buf, format="JPEG")
    raw = buf.getvalue()

    rel1 = save_uploaded_image(raw_bytes=raw, content_type="image/jpeg", study_id=7, visit_id=10)
    rel2 = save_uploaded_image(raw_bytes=raw, content_type="image/jpeg", study_id=7, visit_id=10)
    rel3 = save_uploaded_image(raw_bytes=raw, content_type="image/jpeg", study_id=7, visit_id=11)

    p1 = resolve_image_path(rel1)
    p2 = resolve_image_path(rel2)
    p3 = resolve_image_path(rel3)
    assert p1.is_file() and p2.is_file() and p3.is_file()

    # Delete single file
    delete_image_file(rel1)
    assert not p1.exists()
    # Deleting again should be safe
    delete_image_file(rel1)
    assert p2.is_file()

    # Delete visit uploads
    delete_visit_uploads(study_id=7, visit_id=10)
    assert not (temp_data_dir / "uploads" / "7" / "10").exists()
    assert p3.is_file()

    # Delete study uploads
    delete_study_uploads(study_id=7)
    assert not (temp_data_dir / "uploads" / "7").exists()
    # Deleting non-existent study/visit should not fail
    delete_visit_uploads(study_id=7, visit_id=999)
    delete_study_uploads(study_id=999)
