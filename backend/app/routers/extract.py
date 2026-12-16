from __future__ import annotations

from typing import Any

from fastapi import APIRouter, HTTPException

from app.db import get_connection
from app.schemas import ConflictResolveRequest, ExtractRequest, ValuesUpdateRequest
from app.services.ai_extractor import AIExtractionError, extract_from_image
from app.services.image_store import ImageValidationError, image_file_to_data_url
from app.services.merge_engine import (
    merge_extracted_into_db,
    resolve_field_conflict,
    save_manual_values,
)

router = APIRouter(prefix="/api", tags=["extract"])


@router.post("/visits/{visit_id}/extract")
def extract_visit_images(visit_id: int, body: ExtractRequest | None = None) -> dict[str, Any]:
    """Run vision-model extraction on pending/failed or specified images of a visit."""
    with get_connection() as conn:
        visit_row = conn.execute(
            """
            SELECT v.id, v.status, p.study_id
            FROM visits v
            JOIN patients p ON p.id = v.patient_id
            WHERE v.id = ?
            """,
            (visit_id,),
        ).fetchone()
        if visit_row is None:
            raise HTTPException(status_code=404, detail="访视记录不存在")

        study_id = int(visit_row["study_id"])
        settings_rows = conn.execute(
            "SELECT key, value FROM app_settings WHERE key IN ('ai_base_url', 'ai_api_key', 'ai_model_name')",
        ).fetchall()
        settings_map = {str(r["key"]): str(r["value"]) for r in settings_rows}
        base_url = settings_map.get("ai_base_url", "").strip()
        api_key = settings_map.get("ai_api_key", "").strip()
        model_name = settings_map.get("ai_model_name", "").strip()

        if not base_url:
            raise HTTPException(status_code=400, detail="请先配置模型服务的 Base URL")
        if not model_name:
            raise HTTPException(status_code=400, detail="请先配置模型名称（Model Name）")

        fields = conn.execute(
            """
            SELECT id, section, field_key, label, field_type, unit, options, ai_hint
            FROM crf_fields
            WHERE study_id = ? AND is_active = 1
            ORDER BY sort_order ASC, id ASC
            """,
            (study_id,),
        ).fetchall()

        if body is not None and body.image_ids is not None:
            requested_ids = [int(i) for i in body.image_ids]
            if not requested_ids:
                target_images = []
            else:
                placeholders = ",".join("?" for _ in requested_ids)
                target_images = conn.execute(
                    f"""
                    SELECT id, file_path, ocr_status
                    FROM visit_images
                    WHERE visit_id = ? AND id IN ({placeholders})
                    ORDER BY id ASC
                    """,
                    [visit_id, *requested_ids],
                ).fetchall()
                if not target_images:
                    raise HTTPException(status_code=404, detail="未找到指定的病历图片")
        else:
            target_images = conn.execute(
                """
                SELECT id, file_path, ocr_status
                FROM visit_images
                WHERE visit_id = ? AND ocr_status IN ('pending', 'failed')
                ORDER BY id ASC
                """,
                (visit_id,),
            ).fetchall()

        processed = 0
        succeeded = 0
        failed = 0
        total_filled = 0
        total_conflicts = 0
        total_skipped = 0
        results: list[dict[str, Any]] = []

        for img in target_images:
            image_id = int(img["id"])
            claimed = conn.execute(
                """
                UPDATE visit_images
                SET ocr_status = 'processing', ocr_error = ''
                WHERE id = ? AND visit_id = ? AND ocr_status != 'processing'
                """,
                (image_id, visit_id),
            )
            conn.commit()
            if claimed.rowcount != 1:
                results.append(
                    {
                        "image_id": image_id,
                        "status": "skipped",
                        "reason": "already_processing",
                    }
                )
                continue

            processed += 1
            try:
                data_url = image_file_to_data_url(str(img["file_path"]))
                raw_text, parsed_items = extract_from_image(
                    base_url=base_url,
                    api_key=api_key,
                    model_name=model_name,
                    fields=fields,
                    data_url=data_url,
                )
                counts = merge_extracted_into_db(
                    conn,
                    visit_id=visit_id,
                    image_id=image_id,
                    extracted=parsed_items,
                )
                conn.execute(
                    """
                    UPDATE visit_images
                    SET ocr_status = 'done', ocr_error = '', raw_ai_response = ?
                    WHERE id = ?
                    """,
                    (raw_text, image_id),
                )
                conn.commit()
                succeeded += 1
                total_filled += counts["filled"]
                total_conflicts += counts["conflicts"]
                total_skipped += counts["skipped"]
                results.append(
                    {
                        "image_id": image_id,
                        "status": "done",
                        **counts,
                    }
                )
            except AIExtractionError as exc:
                conn.rollback()
                conn.execute(
                    """
                    UPDATE visit_images
                    SET ocr_status = 'failed', ocr_error = ?, raw_ai_response = ?
                    WHERE id = ?
                    """,
                    (exc.user_message, exc.raw_response, image_id),
                )
                conn.commit()
                failed += 1
                results.append(
                    {
                        "image_id": image_id,
                        "status": "failed",
                        "error": exc.user_message,
                    }
                )
            except (ImageValidationError, ValueError) as exc:
                conn.rollback()
                conn.execute(
                    """
                    UPDATE visit_images
                    SET ocr_status = 'failed', ocr_error = ?
                    WHERE id = ?
                    """,
                    (str(exc), image_id),
                )
                conn.commit()
                failed += 1
                results.append(
                    {
                        "image_id": image_id,
                        "status": "failed",
                        "error": str(exc),
                    }
                )
            except Exception as exc:
                conn.rollback()
                err_msg = f"提取处理失败：{exc}"
                conn.execute(
                    """
                    UPDATE visit_images
                    SET ocr_status = 'failed', ocr_error = ?
                    WHERE id = ?
                    """,
                    (err_msg, image_id),
                )
                conn.commit()
                failed += 1
                results.append(
                    {
                        "image_id": image_id,
                        "status": "failed",
                        "error": err_msg,
                    }
                )

        latest_visit = conn.execute(
            "SELECT status FROM visits WHERE id = ?",
            (visit_id,),
        ).fetchone()
        current_status = str(latest_visit["status"]) if latest_visit is not None else "pending_extract"

        if current_status == "pending_extract" and succeeded > 0:
            conn.execute(
                """
                UPDATE visits
                SET status = 'pending_review', updated_at = datetime('now', 'localtime')
                WHERE id = ?
                """,
                (visit_id,),
            )
            conn.commit()
            current_status = "pending_review"

    return {
        "visit_id": visit_id,
        "visit_status": current_status,
        "processed": processed,
        "succeeded": succeeded,
        "failed": failed,
        "filled": total_filled,
        "conflicts": total_conflicts,
        "skipped": total_skipped,
        "results": results,
    }


@router.put("/visits/{visit_id}/values")
def update_visit_values(visit_id: int, body: ValuesUpdateRequest) -> dict[str, Any]:
    """Save manual edits for one or more CRF field values in a visit."""
    updates = [item.model_dump() for item in body.values]
    with get_connection() as conn:
        try:
            updated_count = save_manual_values(conn, visit_id=visit_id, updates=updates)
        except ValueError as exc:
            message = str(exc)
            status_code = 404 if "Visit" in message and "not found" in message else 400
            raise HTTPException(status_code=status_code, detail=message) from exc
    return {"ok": True, "updated": updated_count}


@router.post("/visits/{visit_id}/values/{field_id}/resolve")
def resolve_conflict(
    visit_id: int,
    field_id: int,
    body: ConflictResolveRequest,
) -> dict[str, Any]:
    """Resolve a pending field conflict by keeping current value or accepting conflict value."""
    with get_connection() as conn:
        try:
            resolve_field_conflict(
                conn,
                visit_id=visit_id,
                field_id=field_id,
                action=body.action,
            )
        except ValueError as exc:
            message = str(exc)
            status_code = 404 if "not found" in message else 400
            raise HTTPException(status_code=status_code, detail=message) from exc
    return {"ok": True, "action": body.action, "field_id": field_id}
