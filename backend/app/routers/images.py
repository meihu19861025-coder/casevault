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


def serialize_image(row: Any) -> dict[str, Any]:
    """Serialize a visit_images SQLite row into the API image payload."""
    img_id = int(row["id"])
    return {
        "id": img_id,
        "visit_id": int(row["visit_id"]),
        "url": f"/api/images/{img_id}/file",
        "original_filename": str(row["original_filename"]),
        "is_redacted": bool(row["is_redacted"]),
        "ocr_status": str(row["ocr_status"]),
        "ocr_error": str(row["ocr_error"]),
        "raw_ai_response": str(row["raw_ai_response"]),
        "created_at": str(row["created_at"]),
    }


def _cleanup_saved_files(saved_files: list[tuple[str, str]]) -> None:
    for rel_path, _ in saved_files:
        try:
            delete_image_file(rel_path)
        except ImageValidationError:
            pass


@router.post("/visits/{visit_id}/images", status_code=201)
async def upload_visit_images(
    visit_id: int,
    files: list[UploadFile] = File(...),
    is_redacted: bool = Form(True),
) -> list[dict[str, Any]]:
    """Validate, normalize, and batch-store uploaded medical record images for a visit."""
    if not files:
        raise HTTPException(status_code=400, detail="请至少选择一张图片")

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

    saved_files: list[tuple[str, str]] = []
    try:
        for upload in files:
            raw_bytes = await upload.read()
            relative_path = save_uploaded_image(
                raw_bytes=raw_bytes,
                content_type=upload.content_type or "",
                study_id=study_id,
                visit_id=visit_id,
                max_image_edge=max_image_edge,
            )
            saved_files.append((relative_path, (upload.filename or "").strip()))
    except ImageValidationError as exc:
        _cleanup_saved_files(saved_files)
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    except Exception:
        _cleanup_saved_files(saved_files)
        raise

    inserted_ids: list[int] = []
    try:
        with get_connection() as conn:
            for relative_path, original_filename in saved_files:
                cur = conn.execute(
                    """
                    INSERT INTO visit_images (visit_id, file_path, original_filename, is_redacted, ocr_status)
                    VALUES (?, ?, ?, ?, 'pending')
                    """,
                    (
                        visit_id,
                        relative_path,
                        original_filename,
                        1 if is_redacted else 0,
                    ),
                )
                inserted_ids.append(int(cur.lastrowid))
            conn.commit()

            placeholders = ",".join("?" for _ in inserted_ids)
            rows = conn.execute(
                f"""
                SELECT id, visit_id, original_filename, is_redacted, ocr_status, ocr_error, raw_ai_response, created_at
                FROM visit_images
                WHERE id IN ({placeholders})
                ORDER BY id ASC
                """,
                inserted_ids,
            ).fetchall()
    except Exception:
        _cleanup_saved_files(saved_files)
        raise

    return [serialize_image(row) for row in rows]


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
