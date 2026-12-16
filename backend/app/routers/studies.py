from __future__ import annotations

import json
import sqlite3
from typing import Any

from fastapi import APIRouter, HTTPException, Query

from app.db import get_connection
from app.presets import get_preset_by_id, list_presets
from app.schemas import FieldCreate, FieldReorderRequest, FieldUpdate, StudyCreate, StudyUpdate
from app.services.image_store import delete_study_uploads

router = APIRouter(prefix="/api", tags=["studies"])


def _normalize_visit_template(items: list[str] | None, fallback: list[str] | None = None) -> list[str]:
    source = items if items is not None else (fallback or ["基线"])
    seen: set[str] = set()
    cleaned: list[str] = []
    for item in source:
        name = str(item).strip()
        if name and name not in seen:
            seen.add(name)
            cleaned.append(name)
    return cleaned or ["基线"]


def _parse_json_list(raw: str | None, default: list[str] | None = None) -> list[str]:
    if not raw:
        return list(default or [])
    try:
        parsed = json.loads(raw)
    except json.JSONDecodeError:
        return list(default or [])
    if not isinstance(parsed, list):
        return list(default or [])
    return [str(x) for x in parsed]


def _serialize_field(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": int(row["id"]),
        "study_id": int(row["study_id"]),
        "section": str(row["section"]),
        "field_key": str(row["field_key"]),
        "label": str(row["label"]),
        "field_type": str(row["field_type"]),
        "unit": str(row["unit"]),
        "options": _parse_json_list(row["options"], []),
        "ai_hint": str(row["ai_hint"]),
        "sort_order": int(row["sort_order"]),
        "is_active": bool(row["is_active"]),
        "created_at": str(row["created_at"]),
    }


def _fetch_study_summary(conn: sqlite3.Connection, study_id: int) -> dict[str, Any] | None:
    row = conn.execute(
        """
        SELECT
            s.id,
            s.name,
            s.description,
            s.visit_template,
            s.created_at,
            s.updated_at,
            (SELECT COUNT(*) FROM crf_fields cf WHERE cf.study_id = s.id AND cf.is_active = 1) AS field_count,
            (SELECT COUNT(*) FROM patients p WHERE p.study_id = s.id) AS patient_count,
            (
                SELECT COUNT(*)
                FROM visits v
                JOIN patients p ON p.id = v.patient_id
                WHERE p.study_id = s.id AND v.status != 'verified'
            ) AS pending_visit_count
        FROM studies s
        WHERE s.id = ?
        """,
        (study_id,),
    ).fetchone()
    if row is None:
        return None
    return {
        "id": int(row["id"]),
        "name": str(row["name"]),
        "description": str(row["description"]),
        "visit_template": _parse_json_list(row["visit_template"], ["基线"]),
        "created_at": str(row["created_at"]),
        "updated_at": str(row["updated_at"]),
        "field_count": int(row["field_count"]),
        "patient_count": int(row["patient_count"]),
        "pending_visit_count": int(row["pending_visit_count"]),
    }


@router.get("/templates/presets")
def get_preset_templates() -> list[dict[str, Any]]:
    """Return built-in eCRF preset templates."""
    return list_presets()


@router.get("/studies")
def list_studies() -> list[dict[str, Any]]:
    """List all studies with active field, patient, and pending visit counts."""
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT
                s.id,
                s.name,
                s.description,
                s.visit_template,
                s.created_at,
                s.updated_at,
                (SELECT COUNT(*) FROM crf_fields cf WHERE cf.study_id = s.id AND cf.is_active = 1) AS field_count,
                (SELECT COUNT(*) FROM patients p WHERE p.study_id = s.id) AS patient_count,
                (
                    SELECT COUNT(*)
                    FROM visits v
                    JOIN patients p ON p.id = v.patient_id
                    WHERE p.study_id = s.id AND v.status != 'verified'
                ) AS pending_visit_count
            FROM studies s
            ORDER BY s.created_at DESC, s.id DESC
            """,
        ).fetchall()
    return [
        {
            "id": int(r["id"]),
            "name": str(r["name"]),
            "description": str(r["description"]),
            "visit_template": _parse_json_list(r["visit_template"], ["基线"]),
            "created_at": str(r["created_at"]),
            "updated_at": str(r["updated_at"]),
            "field_count": int(r["field_count"]),
            "patient_count": int(r["patient_count"]),
            "pending_visit_count": int(r["pending_visit_count"]),
        }
        for r in rows
    ]


@router.post("/studies", status_code=201)
def create_study(body: StudyCreate) -> dict[str, Any]:
    """Create a new study and optionally seed its eCRF fields from a preset template."""
    name = body.name.strip()
    if not name:
        raise HTTPException(status_code=400, detail="课题名称不能为空")

    preset = None
    if body.preset_id:
        preset = get_preset_by_id(body.preset_id)
        if preset is None:
            raise HTTPException(status_code=400, detail=f"未找到预设模板: {body.preset_id}")

    preset_visits = preset["visit_template"] if preset else ["基线"]
    visit_template = _normalize_visit_template(body.visit_template, fallback=preset_visits)

    with get_connection() as conn:
        cur = conn.execute(
            """
            INSERT INTO studies (name, description, visit_template)
            VALUES (?, ?, ?)
            """,
            (name, body.description.strip(), json.dumps(visit_template, ensure_ascii=False)),
        )
        study_id = int(cur.lastrowid)

        if preset and preset["fields"]:
            conn.executemany(
                """
                INSERT INTO crf_fields (
                    study_id, section, field_key, label, field_type,
                    unit, options, ai_hint, sort_order, is_active
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
                """,
                [
                    (
                        study_id,
                        f["section"],
                        f["field_key"],
                        f["label"],
                        f["field_type"],
                        f["unit"],
                        json.dumps(f.get("options", []), ensure_ascii=False),
                        f.get("ai_hint", ""),
                        idx,
                    )
                    for idx, f in enumerate(preset["fields"])
                ],
            )
        conn.commit()
        summary = _fetch_study_summary(conn, study_id)
    assert summary is not None
    return summary


@router.get("/studies/{study_id}")
def get_study(study_id: int) -> dict[str, Any]:
    """Return study details including summary counts and all CRF fields."""
    with get_connection() as conn:
        summary = _fetch_study_summary(conn, study_id)
        if summary is None:
            raise HTTPException(status_code=404, detail="课题不存在")
        field_rows = conn.execute(
            """
            SELECT * FROM crf_fields
            WHERE study_id = ? AND is_active = 1
            ORDER BY sort_order ASC, id ASC
            """,
            (study_id,),
        ).fetchall()
    summary["fields"] = [_serialize_field(r) for r in field_rows]
    return summary


@router.patch("/studies/{study_id}")
def update_study(study_id: int, body: StudyUpdate) -> dict[str, Any]:
    """Update study metadata and/or visit template."""
    with get_connection() as conn:
        existing = conn.execute("SELECT * FROM studies WHERE id = ?", (study_id,)).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="课题不存在")

        name = body.name.strip() if body.name is not None else str(existing["name"])
        if not name:
            raise HTTPException(status_code=400, detail="课题名称不能为空")
        description = (
            body.description.strip()
            if body.description is not None
            else str(existing["description"])
        )
        visit_template = (
            _normalize_visit_template(body.visit_template)
            if body.visit_template is not None
            else _parse_json_list(existing["visit_template"], ["基线"])
        )

        conn.execute(
            """
            UPDATE studies
            SET name = ?, description = ?, visit_template = ?, updated_at = datetime('now', 'localtime')
            WHERE id = ?
            """,
            (name, description, json.dumps(visit_template, ensure_ascii=False), study_id),
        )
        conn.commit()
        summary = _fetch_study_summary(conn, study_id)
    assert summary is not None
    return summary


@router.delete("/studies/{study_id}")
def delete_study(study_id: int) -> dict[str, Any]:
    """Delete a study, cascade DB records, and clean up stored upload directories."""
    with get_connection() as conn:
        existing = conn.execute("SELECT id FROM studies WHERE id = ?", (study_id,)).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="课题不存在")
        conn.execute("DELETE FROM studies WHERE id = ?", (study_id,))
        conn.commit()

    delete_study_uploads(study_id)
    return {"ok": True, "deleted_study_id": study_id}


@router.get("/studies/{study_id}/fields")
def list_study_fields(
    study_id: int,
    include_inactive: bool = Query(False),
) -> list[dict[str, Any]]:
    """List CRF fields belonging to a study."""
    with get_connection() as conn:
        exists = conn.execute("SELECT 1 FROM studies WHERE id = ?", (study_id,)).fetchone()
        if exists is None:
            raise HTTPException(status_code=404, detail="课题不存在")

        query = "SELECT * FROM crf_fields WHERE study_id = ?"
        if not include_inactive:
            query += " AND is_active = 1"
        query += " ORDER BY sort_order ASC, id ASC"
        rows = conn.execute(query, (study_id,)).fetchall()
    return [_serialize_field(r) for r in rows]


@router.post("/studies/{study_id}/fields", status_code=201)
def create_study_field(study_id: int, body: FieldCreate) -> dict[str, Any]:
    """Add a new CRF field to a study."""
    field_key = body.field_key.strip()
    label = body.label.strip()
    if not field_key or not label:
        raise HTTPException(status_code=400, detail="字段键名和显示名称不能为空")

    with get_connection() as conn:
        exists = conn.execute("SELECT 1 FROM studies WHERE id = ?", (study_id,)).fetchone()
        if exists is None:
            raise HTTPException(status_code=404, detail="课题不存在")

        sort_order = body.sort_order
        if sort_order is None:
            max_row = conn.execute(
                "SELECT COALESCE(MAX(sort_order), -1) AS max_order FROM crf_fields WHERE study_id = ?",
                (study_id,),
            ).fetchone()
            sort_order = int(max_row["max_order"]) + 1

        try:
            cur = conn.execute(
                """
                INSERT INTO crf_fields (
                    study_id, section, field_key, label, field_type,
                    unit, options, ai_hint, sort_order, is_active
                ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1)
                """,
                (
                    study_id,
                    body.section.strip() or "基本信息",
                    field_key,
                    label,
                    body.field_type,
                    body.unit.strip(),
                    json.dumps([o.strip() for o in body.options if o.strip()], ensure_ascii=False),
                    body.ai_hint.strip(),
                    sort_order,
                ),
            )
            conn.commit()
        except sqlite3.IntegrityError as exc:
            raise HTTPException(status_code=409, detail=f"字段键名 {field_key!r} 已存在") from exc

        row = conn.execute("SELECT * FROM crf_fields WHERE id = ?", (cur.lastrowid,)).fetchone()
    assert row is not None
    return _serialize_field(row)


@router.patch("/fields/{field_id}")
def update_field(field_id: int, body: FieldUpdate) -> dict[str, Any]:
    """Update CRF field attributes, soft-delete (is_active=False), or restore (is_active=True)."""
    with get_connection() as conn:
        existing = conn.execute("SELECT * FROM crf_fields WHERE id = ?", (field_id,)).fetchone()
        if existing is None:
            raise HTTPException(status_code=404, detail="字段不存在")

        section = body.section.strip() if body.section is not None else str(existing["section"])
        field_key = (
            body.field_key.strip() if body.field_key is not None else str(existing["field_key"])
        )
        label = body.label.strip() if body.label is not None else str(existing["label"])
        if not field_key or not label:
            raise HTTPException(status_code=400, detail="字段键名和显示名称不能为空")

        field_type = body.field_type if body.field_type is not None else str(existing["field_type"])
        unit = body.unit.strip() if body.unit is not None else str(existing["unit"])
        options_json = (
            json.dumps([o.strip() for o in body.options if o.strip()], ensure_ascii=False)
            if body.options is not None
            else str(existing["options"])
        )
        ai_hint = body.ai_hint.strip() if body.ai_hint is not None else str(existing["ai_hint"])
        sort_order = body.sort_order if body.sort_order is not None else int(existing["sort_order"])
        is_active = (
            (1 if bool(body.is_active) else 0)
            if body.is_active is not None
            else int(existing["is_active"])
        )

        try:
            conn.execute(
                """
                UPDATE crf_fields
                SET section = ?, field_key = ?, label = ?, field_type = ?,
                    unit = ?, options = ?, ai_hint = ?, sort_order = ?, is_active = ?
                WHERE id = ?
                """,
                (
                    section or "基本信息",
                    field_key,
                    label,
                    field_type,
                    unit,
                    options_json,
                    ai_hint,
                    sort_order,
                    is_active,
                    field_id,
                ),
            )
            conn.commit()
        except sqlite3.IntegrityError as exc:
            raise HTTPException(status_code=409, detail=f"字段键名 {field_key!r} 已存在") from exc

        row = conn.execute("SELECT * FROM crf_fields WHERE id = ?", (field_id,)).fetchone()
    assert row is not None
    return _serialize_field(row)


@router.put("/studies/{study_id}/fields/reorder")
def reorder_study_fields(study_id: int, body: FieldReorderRequest) -> list[dict[str, Any]]:
    """Persist display sort_order for CRF fields in a study."""
    with get_connection() as conn:
        exists = conn.execute("SELECT 1 FROM studies WHERE id = ?", (study_id,)).fetchone()
        if exists is None:
            raise HTTPException(status_code=404, detail="课题不存在")

        for idx, fid in enumerate(body.field_ids):
            conn.execute(
                "UPDATE crf_fields SET sort_order = ? WHERE id = ? AND study_id = ?",
                (idx, fid, study_id),
            )
        conn.commit()
        rows = conn.execute(
            "SELECT * FROM crf_fields WHERE study_id = ? ORDER BY sort_order ASC, id ASC",
            (study_id,),
        ).fetchall()
    return [_serialize_field(r) for r in rows]
