from __future__ import annotations

from typing import Any

from fastapi import APIRouter, File, Form, HTTPException, UploadFile
from fastapi.responses import FileResponse

from app.db import get_connection
from app.services.image_store import (
    ImageValidationError,
    delete_image_file,
    resolve_image_path,
    save_uploaded_image,
)

router = APIRouter(prefix="/api", tags=["images"])


@router.post("/visits/{visit_id}/images", status_code=201)
async def upload_visit_image(
    visit_id: int,
    file: UploadFile = File(...),
    is_redacted: bool = Form(True),
) -> dict[str, Any]:
    """Validate, normalize, and store an uploaded medical record image for a visit."""
    raw_bytes = await file.read()

    with get_connection() as conn:
        visit_row = conn.execute(
            """
            SELECT v.id, p.study_id
            FROM visits v
            JOIN patients p ON p.id = v.patient_id
            WHERE v.id = ?
            """,
            (visit_id,),
        ).fetchone()
        if visit_row is None:
            raise HTTPException(status_code=404, detail="访视记录不存在")

        study_id = int(visit_row["study_id"])
        edge_row = conn.execute(
            "SELECT value FROM app_settings WHERE key = 'max_image_edge'",
        ).fetchone()
        try:
            max_image_edge = int(edge_row["value"]) if edge_row is not None else 2048
        except ValueError:
            max_image_edge = 2048

    try:
        relative_path = save_uploaded_image(
            raw_bytes=raw_bytes,
            content_type=file.content_type or "",
            study_id=study_id,
            visit_id=visit_id,
            max_image_edge=max_image_edge,
        )
    except ImageValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    with get_connection() as conn:
        cur = conn.execute(
            """
            INSERT INTO visit_images (visit_id, file_path, original_filename, is_redacted, ocr_status)
            VALUES (?, ?, ?, ?, 'pending')
            """,
            (
                visit_id,
                relative_path,
                (file.filename or "").strip(),
                1 if is_redacted else 0,
            ),
        )
        conn.commit()
        row = conn.execute(
            """
            SELECT id, visit_id, file_path, original_filename, is_redacted, ocr_status, ocr_error, created_at
            FROM visit_images
            WHERE id = ?
            """,
            (cur.lastrowid,),
        ).fetchone()

    assert row is not None
    return {
        "id": int(row["id"]),
        "visit_id": int(row["visit_id"]),
        "file_path": str(row["file_path"]),
        "original_filename": str(row["original_filename"]),
        "is_redacted": bool(row["is_redacted"]),
        "ocr_status": str(row["ocr_status"]),
        "ocr_error": str(row["ocr_error"]),
        "created_at": str(row["created_at"]),
    }


@router.get("/images/{image_id}/file")
def get_image_file(image_id: int) -> FileResponse:
    """Serve the stored JPEG image file for a visit_images record."""
    with get_connection() as conn:
        row = conn.execute(
            "SELECT file_path FROM visit_images WHERE id = ?",
            (image_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="图片不存在")
        relative_path = str(row["file_path"])

    try:
        path = resolve_image_path(relative_path)
    except ImageValidationError as exc:
        raise HTTPException(status_code=404, detail="图片路径无效") from exc

    if not path.is_file():
        raise HTTPException(status_code=404, detail="图片文件不存在")
    return FileResponse(path, media_type="image/jpeg")


@router.delete("/images/{image_id}")
def delete_image(image_id: int) -> dict[str, Any]:
    """Clear dangling field conflicts referencing this image, delete DB row, and delete disk file."""
    with get_connection() as conn:
        row = conn.execute(
            "SELECT id, file_path FROM visit_images WHERE id = ?",
            (image_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="图片不存在")
        relative_path = str(row["file_path"])

        conn.execute(
            """
            UPDATE field_values
            SET conflict_value = NULL,
                conflict_image_id = NULL,
                conflict_confidence = '',
                conflict_evidence = '',
                updated_at = datetime('now', 'localtime')
            WHERE conflict_image_id = ?
            """,
            (image_id,),
        )
        conn.execute("DELETE FROM visit_images WHERE id = ?", (image_id,))
        conn.commit()

    try:
        delete_image_file(relative_path)
    except ImageValidationError:
        pass
    return {"ok": True, "deleted_image_id": image_id}
