from __future__ import annotations

import json
import sqlite3
from typing import Any

from fastapi import APIRouter, HTTPException, Query

from app.db import get_connection
from app.schemas import PatientCreate, PatientUpdate, VisitCreate, VisitUpdate
from app.services.image_store import delete_visit_uploads

router = APIRouter(prefix="/api", tags=["patients"])


def _parse_visit_template(raw: str | None) -> list[str]:
    if not raw:
        return ["基线"]
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return ["基线"]
    if not isinstance(parsed, list):
        return ["基线"]
    seen: set[str] = set()
    names: list[str] = []
    for item in parsed:
        name = str(item).strip()
        if name and name not in seen:
            seen.add(name)
            names.append(name)
    return names or ["基线"]


def _parse_json_list(raw: str | None) -> list[str]:
    if not raw:
        return []
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return []
    if not isinstance(parsed, list):
        return []
    return [str(item) for item in parsed if item is not None]


def _serialize_visit(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": int(row["id"]),
        "patient_id": int(row["patient_id"]),
        "visit_name": str(row["visit_name"]),
        "visit_date": str(row["visit_date"]),
        "sort_order": int(row["sort_order"]),
        "status": str(row["status"]),
        "created_at": str(row["created_at"]),
        "updated_at": str(row["updated_at"]),
    }


def _serialize_patient(row: sqlite3.Row, visits: list[dict[str, Any]]) -> dict[str, Any]:
    return {
        "id": int(row["id"]),
        "study_id": int(row["study_id"]),
        "case_code": str(row["case_code"]),
        "note": str(row["note"]),
        "enrolled_at": str(row["enrolled_at"]),
        "created_at": str(row["created_at"]),
        "visits": visits,
        "visit_count": len(visits),
        "pending_count": sum(1 for v in visits if v["status"] != "verified"),
    }


@router.get("/studies/{study_id}/patients")
def list_patients(
    study_id: int,
    q: str = Query(""),
    status: str = Query(""),
) -> list[dict[str, Any]]:
    """List patients in a study, optionally filtered by keyword and visit status."""
    with get_connection() as conn:
        exists = conn.execute("SELECT 1 FROM studies WHERE id = ?", (study_id,)).fetchone()
        if exists is None:
            raise HTTPException(status_code=404, detail="课题不存在")

        sql = "SELECT * FROM patients WHERE study_id = ?"
        params: list[Any] = [study_id]

        keyword = q.strip()
        if keyword:
            like_kw = f"%{keyword}%"
            sql += " AND (case_code LIKE ? OR note LIKE ?)"
            params.extend([like_kw, like_kw])

        status_filter = status.strip()
        if status_filter and status_filter != "all":
            sql += (
                " AND EXISTS ("
                "SELECT 1 FROM visits v WHERE v.patient_id = patients.id AND v.status = ?"
                ")"
            )
            params.append(status_filter)

        sql += " ORDER BY case_code ASC, id ASC"
        patient_rows = conn.execute(sql, params).fetchall()
        if not patient_rows:
            return []

        patient_ids = [int(r["id"]) for r in patient_rows]
        placeholders = ",".join("?" for _ in patient_ids)
        visit_rows = conn.execute(
            f"""
            SELECT * FROM visits
            WHERE patient_id IN ({placeholders})
            ORDER BY sort_order ASC, id ASC
            """,
            patient_ids,
        ).fetchall()

    visits_by_patient: dict[int, list[dict[str, Any]]] = {}
    for vr in visit_rows:
        visits_by_patient.setdefault(int(vr["patient_id"]), []).append(_serialize_visit(vr))

    return [
        _serialize_patient(pr, visits_by_patient.get(int(pr["id"]), []))
        for pr in patient_rows
    ]


@router.post("/studies/{study_id}/patients", status_code=201)
def create_patient(study_id: int, body: PatientCreate) -> dict[str, Any]:
    """Create a patient and auto-seed default visits from the study's visit_template."""
    case_code = body.case_code.strip()
    if not case_code:
        raise HTTPException(status_code=400, detail="患者研究编号不能为空")

    with get_connection() as conn:
        study = conn.execute(
            "SELECT id, visit_template FROM studies WHERE id = ?",
            (study_id,),
        ).fetchone()
        if study is None:
            raise HTTPException(status_code=404, detail="课题不存在")

        visit_names = _parse_visit_template(study["visit_template"])
        try:
            if body.enrolled_at:
                cur = conn.execute(
                    """
                    INSERT INTO patients (study_id, case_code, note, enrolled_at)
                    VALUES (?, ?, ?, ?)
                    """,
                    (study_id, case_code, body.note.strip(), body.enrolled_at.strip()),
                )
            else:
                cur = conn.execute(
                    """
                    INSERT INTO patients (study_id, case_code, note)
                    VALUES (?, ?, ?)
                    """,
                    (study_id, case_code, body.note.strip()),
                )
            patient_id = int(cur.lastrowid)

            for idx, visit_name in enumerate(visit_names):
                conn.execute(
                    """
                    INSERT INTO visits (patient_id, visit_name, sort_order)
                    VALUES (?, ?, ?)
                    """,
                    (patient_id, visit_name, idx),
                )
            conn.commit()
        except sqlite3.IntegrityError as exc:
            raise HTTPException(
                status_code=409,
                detail=f"研究编号 {case_code!r} 在当前课题中已存在",
            ) from exc

        patient_row = conn.execute("SELECT * FROM patients WHERE id = ?", (patient_id,)).fetchone()
        visit_rows = conn.execute(
            "SELECT * FROM visits WHERE patient_id = ? ORDER BY sort_order ASC, id ASC",
            (patient_id,),
        ).fetchall()

    assert patient_row is not None
    return _serialize_patient(patient_row, [_serialize_visit(v) for v in visit_rows])


@router.get("/patients/{patient_id}")
def get_patient(patient_id: int) -> dict[str, Any]:
    """Return a single patient and its visits."""
    with get_connection() as conn:
        patient_row = conn.execute("SELECT * FROM patients WHERE id = ?", (patient_id,)).fetchone()
        if patient_row is None:
            raise HTTPException(status_code=404, detail="患者不存在")
        visit_rows = conn.execute(
            "SELECT * FROM visits WHERE patient_id = ? ORDER BY sort_order ASC, id ASC",
            (patient_id,),
        ).fetchall()
    return _serialize_patient(patient_row, [_serialize_visit(v) for v in visit_rows])


@router.put("/patients/{patient_id}")
def update_patient(patient_id: int, body: PatientUpdate) -> dict[str, Any]:
    """Update patient case_code, note, or enrolled_at."""
    with get_connection() as conn:
        existing = conn.execute("SELECT * FROM patients WHERE id = ?", (patient_id,)).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="患者不存在")

        case_code = (
            body.case_code.strip() if body.case_code is not None else str(existing["case_code"])
        )
        if not case_code:
            raise HTTPException(status_code=400, detail="患者研究编号不能为空")
        note = body.note.strip() if body.note is not None else str(existing["note"])
        enrolled_at = (
            body.enrolled_at.strip()
            if body.enrolled_at is not None
            else str(existing["enrolled_at"])
        )

        try:
            conn.execute(
                """
                UPDATE patients
                SET case_code = ?, note = ?, enrolled_at = ?
                WHERE id = ?
                """,
                (case_code, note, enrolled_at, patient_id),
            )
            conn.commit()
        except sqlite3.IntegrityError as exc:
            raise HTTPException(
                status_code=409,
                detail=f"研究编号 {case_code!r} 在当前课题中已存在",
            ) from exc

        patient_row = conn.execute("SELECT * FROM patients WHERE id = ?", (patient_id,)).fetchone()
        visit_rows = conn.execute(
            "SELECT * FROM visits WHERE patient_id = ? ORDER BY sort_order ASC, id ASC",
            (patient_id,),
        ).fetchall()

    assert patient_row is not None
    return _serialize_patient(patient_row, [_serialize_visit(v) for v in visit_rows])


@router.delete("/patients/{patient_id}")
def delete_patient(patient_id: int) -> dict[str, Any]:
    """Delete a patient and remove uploaded files for all of their visits."""
    with get_connection() as conn:
        patient_row = conn.execute(
            "SELECT id, study_id FROM patients WHERE id = ?",
            (patient_id,),
        ).fetchone()
        if patient_row is None:
            raise HTTPException(status_code=404, detail="患者不存在")

        study_id = int(patient_row["study_id"])
        visit_ids = [
            int(r["id"])
            for r in conn.execute(
                "SELECT id FROM visits WHERE patient_id = ?",
                (patient_id,),
            ).fetchall()
        ]
        conn.execute("DELETE FROM patients WHERE id = ?", (patient_id,))
        conn.commit()

    for visit_id in visit_ids:
        delete_visit_uploads(study_id, visit_id)
    return {"ok": True, "deleted_patient_id": patient_id}


@router.post("/patients/{patient_id}/visits", status_code=201)
def create_visit(patient_id: int, body: VisitCreate) -> dict[str, Any]:
    """Create a follow-up visit for an existing patient."""
    visit_name = body.visit_name.strip()
    if not visit_name:
        raise HTTPException(status_code=400, detail="访视名称不能为空")

    with get_connection() as conn:
        exists = conn.execute("SELECT 1 FROM patients WHERE id = ?", (patient_id,)).fetchone()
        if exists is None:
            raise HTTPException(status_code=404, detail="患者不存在")

        sort_order = body.sort_order
        if sort_order is None:
            max_row = conn.execute(
                "SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM visits WHERE patient_id = ?",
                (patient_id,),
            ).fetchone()
            sort_order = int(max_row["max_order"]) + 1

        if body.visit_date:
            cur = conn.execute(
                """
                INSERT INTO visits (patient_id, visit_name, visit_date, sort_order)
                VALUES (?, ?, ?, ?)
                """,
                (patient_id, visit_name, body.visit_date.strip(), sort_order),
            )
        else:
            cur = conn.execute(
                """
                INSERT INTO visits (patient_id, visit_name, sort_order)
                VALUES (?, ?, ?)
                """,
                (patient_id, visit_name, sort_order),
            )
        conn.commit()
        row = conn.execute("SELECT * FROM visits WHERE id = ?", (cur.lastrowid,)).fetchone()
    assert row is not None
    return _serialize_visit(row)


@router.get("/visits/{visit_id}")
def get_visit_detail(visit_id: int) -> dict[str, Any]:
    """Return visit metadata, uploaded images, active CRF fields, and field values."""
    with get_connection() as conn:
        visit_row = conn.execute(
            """
            SELECT v.*, p.study_id, p.case_code
            FROM visits v
            JOIN patients p ON p.id = v.patient_id
            WHERE v.id = ?
            """,
            (visit_id,),
        ).fetchone()
        if visit_row is None:
            raise HTTPException(status_code=404, detail="访视记录不存在")

        study_id = int(visit_row["study_id"])
        image_rows = conn.execute(
            """
            SELECT id, visit_id, file_path, original_filename, is_redacted, ocr_status, ocr_error, created_at
            FROM visit_images
            WHERE visit_id = ?
            ORDER BY id ASC
            """,
            (visit_id,),
        ).fetchall()

        field_rows = conn.execute(
            """
            SELECT * FROM crf_fields
            WHERE study_id = ? AND is_active = 1
            ORDER BY sort_order ASC, id ASC
            """,
            (study_id,),
        ).fetchall()

        value_rows = conn.execute(
            """
            SELECT fv.*, cf.field_key
            FROM field_values fv
            JOIN crf_fields cf ON cf.id = fv.field_id
            WHERE fv.visit_id = ?
            ORDER BY cf.sort_order ASC, cf.id ASC
            """,
            (visit_id,),
        ).fetchall()

    result = _serialize_visit(visit_row)
    result["study_id"] = study_id
    result["case_code"] = str(visit_row["case_code"])
    result["images"] = [
        {
            "id": int(im["id"]),
            "visit_id": int(im["visit_id"]),
            "file_path": str(im["file_path"]),
            "original_filename": str(im["original_filename"]),
            "is_redacted": bool(im["is_redacted"]),
            "ocr_status": str(im["ocr_status"]),
            "ocr_error": str(im["ocr_error"]),
            "created_at": str(im["created_at"]),
        }
        for im in image_rows
    ]
    result["fields"] = [
        {
            "id": int(f["id"]),
            "study_id": int(f["study_id"]),
            "section": str(f["section"]),
            "field_key": str(f["field_key"]),
            "label": str(f["label"]),
            "field_type": str(f["field_type"]),
            "unit": str(f["unit"]),
            "options": _parse_json_list(f["options"]),
            "ai_hint": str(f["ai_hint"]),
            "sort_order": int(f["sort_order"]),
            "is_active": bool(f["is_active"]),
        }
        for f in field_rows
    ]
    result["values"] = [
        {
            "id": int(v["id"]),
            "visit_id": int(v["visit_id"]),
            "field_id": int(v["field_id"]),
            "field_key": str(v["field_key"]),
            "value": str(v["value"]),
            "source": str(v["source"]),
            "source_image_id": v["source_image_id"],
            "confidence": str(v["confidence"]),
            "evidence": str(v["evidence"]),
            "conflict_value": v["conflict_value"],
            "conflict_image_id": v["conflict_image_id"],
            "conflict_confidence": str(v["conflict_confidence"]),
            "conflict_evidence": str(v["conflict_evidence"]),
            "updated_at": str(v["updated_at"]),
        }
        for v in value_rows
    ]
    return result


@router.put("/visits/{visit_id}")
def update_visit(visit_id: int, body: VisitUpdate) -> dict[str, Any]:
    """Update visit name, date, sort_order, or verification status."""
    with get_connection() as conn:
        existing = conn.execute("SELECT * FROM visits WHERE id = ?", (visit_id,)).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="访视记录不存在")

        visit_name = (
            body.visit_name.strip() if body.visit_name is not None else str(existing["visit_name"])
        )
        if not visit_name:
            raise HTTPException(status_code=400, detail="访视名称不能为空")
        visit_date = (
            body.visit_date.strip() if body.visit_date is not None else str(existing["visit_date"])
        )
        sort_order = body.sort_order if body.sort_order is not None else int(existing["sort_order"])
        status = body.status if body.status is not None else str(existing["status"])

        conn.execute(
            """
            UPDATE visits
            SET visit_name = ?, visit_date = ?, sort_order = ?, status = ?,
                updated_at = datetime('now', 'localtime')
            WHERE id = ?
            """,
            (visit_name, visit_date, sort_order, status, visit_id),
        )
        conn.commit()
        row = conn.execute("SELECT * FROM visits WHERE id = ?", (visit_id,)).fetchone()
    assert row is not None
    return _serialize_visit(row)


@router.delete("/visits/{visit_id}")
def delete_visit(visit_id: int) -> dict[str, Any]:
    """Delete a visit and remove its uploaded image files from disk."""
    with get_connection() as conn:
        row = conn.execute(
            """
            SELECT v.id, p.study_id
            FROM visits v
            JOIN patients p ON p.id = v.patient_id
            WHERE v.id = ?
            """,
            (visit_id,),
        ).fetchone()
        if row is None:
            raise HTTPException(status_code=404, detail="访视记录不存在")

        study_id = int(row["study_id"])
        conn.execute("DELETE FROM visits WHERE id = ?", (visit_id,))
        conn.commit()

    delete_visit_uploads(study_id, visit_id)
    return {"ok": True, "deleted_visit_id": visit_id}
