import json
import pytest


def _seed_study_visit_images(temp_data_dir):
    from app.db import get_connection, init_db

    init_db()
    with get_connection() as conn:
        study_id = conn.execute(
            "INSERT INTO studies (name) VALUES (?)", ("肝病队列",)
        ).lastrowid
        fields = {}
        field_specs = [
            ("alt", "谷丙转氨酶", "number", "[]"),
            ("exam_date", "检查日期", "date", "[]"),
            ("gender", "性别", "select", json.dumps(["男", "女"], ensure_ascii=False)),
            (
                "comorbidities",
                "合并症",
                "multiselect",
                json.dumps(["高血压", "糖尿病", "高血脂"], ensure_ascii=False),
            ),
            ("chief_complaint", "主诉", "text", "[]"),
        ]
        for idx, (key, label, ftype, opts) in enumerate(field_specs):
            fid = conn.execute(
                """
                INSERT INTO crf_fields (study_id, field_key, label, field_type, options, sort_order)
                VALUES (?, ?, ?, ?, ?, ?)
                """,
                (study_id, key, label, ftype, opts, idx),
            ).lastrowid
            fields[key] = fid

        patient_id = conn.execute(
            "INSERT INTO patients (study_id, case_code) VALUES (?, ?)",
            (study_id, "CASE-001"),
        ).lastrowid
        visit_id = conn.execute(
            "INSERT INTO visits (patient_id, visit_name, status) VALUES (?, ?, ?)",
            (patient_id, "基线", "pending_extract"),
        ).lastrowid
        img1_id = conn.execute(
            "INSERT INTO visit_images (visit_id, file_path) VALUES (?, ?)",
            (visit_id, "uploads/img1.jpg"),
        ).lastrowid
        img2_id = conn.execute(
            "INSERT INTO visit_images (visit_id, file_path) VALUES (?, ?)",
            (visit_id, "uploads/img2.jpg"),
        ).lastrowid
        conn.commit()

    return {
        "study_id": study_id,
        "patient_id": patient_id,
        "visit_id": visit_id,
        "fields": fields,
        "img1_id": img1_id,
        "img2_id": img2_id,
    }


def test_normalize_value_number():
    from app.services.merge_engine import normalize_value

    assert normalize_value("number", "45.2 U/L") == "45.2"
    assert normalize_value("number", "-3.50") == "-3.50"
    assert normalize_value("number", "未见异常") is None
    assert normalize_value("number", "   ") is None
    assert normalize_value("number", None) is None
    assert normalize_value("number", 0) == "0"
    assert normalize_value("number", float("nan")) is None
    assert normalize_value("number", float("inf")) is None
    assert normalize_value("number", "NaN") is None
    assert normalize_value("number", True) is None
    assert normalize_value("number", False) is None
    assert normalize_value("number", 0.00005) == "0.00005"
    assert normalize_value("number", "1.5e-3") == "0.0015"
    assert normalize_value("number", "1.5e-3 mg/L") == "0.0015"
    assert normalize_value("number", "2e3") == "2000"


def test_normalize_value_date():
    from app.services.merge_engine import normalize_value

    assert normalize_value("date", "2026年3月5日") == "2026-03-05"
    assert normalize_value("date", "2026/12/01") == "2026-12-01"
    assert normalize_value("date", "2026.1.9") == "2026-01-09"
    assert normalize_value("date", "2026-02-30") is None
    assert normalize_value("date", "2026-13-01") is None
    assert normalize_value("date", "2026-03-012") is None
    assert normalize_value("date", "待查") is None
    assert normalize_value("date", None) is None


def test_normalize_value_select():
    from app.services.merge_engine import normalize_value

    opts = json.dumps(["Positive", "Negative"], ensure_ascii=False)
    assert normalize_value("select", " positive ", opts) == "Positive"
    assert normalize_value("select", "NEGATIVE", ["Positive", "Negative"]) == "Negative"
    assert normalize_value("select", " Indeterminate ", opts) == "Indeterminate"
    assert normalize_value("select", "   ", opts) is None
    assert normalize_value("select", None, opts) is None


def test_normalize_value_multiselect():
    from app.services.merge_engine import normalize_value

    opts = ["高血压", "糖尿病", "ACEI"]
    res1 = normalize_value("multiselect", ["高血压", "acei", "高血压"], opts)
    assert json.loads(res1) == ["高血压", "ACEI"]

    res2 = normalize_value("multiselect", "糖尿病, 高血压；其他病", opts)
    assert json.loads(res2) == ["糖尿病", "高血压", "其他病"]

    assert normalize_value("multiselect", [], opts) is None
    assert normalize_value("multiselect", " , ; ", opts) is None
    assert normalize_value("multiselect", None, opts) is None


def test_normalize_value_text_and_textarea():
    from app.services.merge_engine import normalize_value

    assert normalize_value("text", "  头痛三天  ") == "头痛三天"
    assert normalize_value("text", "   ") is None
    assert normalize_value("text", None) is None
    assert normalize_value("textarea", "\n  病史不详 \t") == "病史不详"
    assert normalize_value("textarea", "") is None


def test_values_equivalent():
    from app.services.merge_engine import values_equivalent

    assert values_equivalent("number", "45.0", "45") is True
    assert values_equivalent("number", "45.2", "45.20") is True
    assert values_equivalent("number", "45.2", "45.3") is False
    assert values_equivalent("number", "NaN", "NaN") is False
    assert values_equivalent("number", "Infinity", "Infinity") is False

    assert values_equivalent("text", " Aspirin ", "aspirin") is True
    assert values_equivalent("text", "Aspirin", "Clopidogrel") is False

    assert (
        values_equivalent(
            "multiselect",
            json.dumps(["高血压", "糖尿病"], ensure_ascii=False),
            json.dumps(["糖尿病", "高血压"], ensure_ascii=False),
        )
        is True
    )
    assert (
        values_equivalent(
            "multiselect",
            json.dumps(["高血压"], ensure_ascii=False),
            json.dumps(["高血压", "糖尿病"], ensure_ascii=False),
        )
        is False
    )

    assert values_equivalent("date", "2026-03-05", "2026/3/5") is True


def test_merge_extracted_into_db_fills_skips_conflicts_and_transitions(temp_data_dir):
    from app.db import get_connection
    from app.services.merge_engine import merge_extracted_into_db

    ctx = _seed_study_visit_images(temp_data_dir)
    visit_id = ctx["visit_id"]
    img1_id = ctx["img1_id"]
    img2_id = ctx["img2_id"]
    alt_id = ctx["fields"]["alt"]
    date_id = ctx["fields"]["exam_date"]

    with get_connection() as conn:
        # First extraction fills empty fields and transitions pending_extract -> pending_review
        summary1 = merge_extracted_into_db(
            conn,
            visit_id=visit_id,
            image_id=img1_id,
            extracted=[
                {
                    "field_key": "alt",
                    "value": "45.0 U/L",
                    "confidence": "high",
                    "evidence": "ALT 45.0 U/L",
                },
                {
                    "field_key": "exam_date",
                    "value": "2026年3月5日",
                    "confidence": "medium",
                    "evidence": "检查日期 2026年3月5日",
                },
                {
                    "field_key": "chief_complaint",
                    "value": "   ",
                    "confidence": "low",
                    "evidence": "",
                },
            ],
        )
        assert summary1["filled"] == 2
        assert summary1["conflicts"] == 0
        assert summary1["skipped"] == 1

        alt_row = conn.execute(
            "SELECT * FROM field_values WHERE visit_id = ? AND field_id = ?",
            (visit_id, alt_id),
        ).fetchone()
        assert alt_row["value"] == "45.0"
        assert alt_row["source"] == "ai"
        assert alt_row["source_image_id"] == img1_id
        assert alt_row["confidence"] == "high"
        assert alt_row["evidence"] == "ALT 45.0 U/L"
        assert alt_row["conflict_value"] is None

        date_row = conn.execute(
            "SELECT * FROM field_values WHERE visit_id = ? AND field_id = ?",
            (visit_id, date_id),
        ).fetchone()
        assert date_row["value"] == "2026-03-05"

        visit_status = conn.execute(
            "SELECT status FROM visits WHERE id = ?", (visit_id,)
        ).fetchone()["status"]
        assert visit_status == "pending_review"

        # Mark visit as verified, then extract second image:
        # - alt is equivalent ("45" == "45.0") -> skipped
        # - exam_date differs ("2026-03-06") -> conflict recorded
        # - visit status verified -> pending_review
        conn.execute(
            "UPDATE visits SET status = 'verified' WHERE id = ?", (visit_id,)
        )
        conn.commit()

        summary2 = merge_extracted_into_db(
            conn,
            visit_id=visit_id,
            image_id=img2_id,
            extracted=[
                {
                    "field_key": "alt",
                    "value": "45",
                    "confidence": "high",
                    "evidence": "ALT: 45",
                },
                {
                    "field_key": "exam_date",
                    "value": "2026/03/06",
                    "confidence": "high",
                    "evidence": "日期 2026/03/06",
                },
            ],
        )
        assert summary2["filled"] == 0
        assert summary2["skipped"] == 1
        assert summary2["conflicts"] == 1

        alt_after = conn.execute(
            "SELECT * FROM field_values WHERE visit_id = ? AND field_id = ?",
            (visit_id, alt_id),
        ).fetchone()
        assert alt_after["value"] == "45.0"
        assert alt_after["source_image_id"] == img1_id
        assert alt_after["conflict_value"] is None

        date_after = conn.execute(
            "SELECT * FROM field_values WHERE visit_id = ? AND field_id = ?",
            (visit_id, date_id),
        ).fetchone()
        assert date_after["value"] == "2026-03-05"
        assert date_after["source"] == "ai"
        assert date_after["source_image_id"] == img1_id
        assert date_after["conflict_value"] == "2026-03-06"
        assert date_after["conflict_image_id"] == img2_id
        assert date_after["conflict_confidence"] == "high"
        assert date_after["conflict_evidence"] == "日期 2026/03/06"

        visit_status_after = conn.execute(
            "SELECT status FROM visits WHERE id = ?", (visit_id,)
        ).fetchone()["status"]
        assert visit_status_after == "pending_review"


def test_resolve_field_conflict_accept_and_keep(temp_data_dir):
    from app.db import get_connection
    from app.services.merge_engine import merge_extracted_into_db, resolve_field_conflict

    ctx = _seed_study_visit_images(temp_data_dir)
    visit_id = ctx["visit_id"]
    img1_id = ctx["img1_id"]
    img2_id = ctx["img2_id"]
    alt_id = ctx["fields"]["alt"]
    date_id = ctx["fields"]["exam_date"]

    with get_connection() as conn:
        merge_extracted_into_db(
            conn,
            visit_id=visit_id,
            image_id=img1_id,
            extracted=[
                {"field_key": "alt", "value": "40", "confidence": "medium", "evidence": "e1"},
                {"field_key": "exam_date", "value": "2026-03-05", "confidence": "high", "evidence": "d1"},
            ],
        )
        merge_extracted_into_db(
            conn,
            visit_id=visit_id,
            image_id=img2_id,
            extracted=[
                {"field_key": "alt", "value": "55", "confidence": "high", "evidence": "e2"},
                {"field_key": "exam_date", "value": "2026-03-08", "confidence": "low", "evidence": "d2"},
            ],
        )

        # Accept conflict on alt
        resolve_field_conflict(conn, visit_id=visit_id, field_id=alt_id, action="accept_conflict")
        alt_row = conn.execute(
            "SELECT * FROM field_values WHERE visit_id = ? AND field_id = ?",
            (visit_id, alt_id),
        ).fetchone()
        assert alt_row["value"] == "55"
        assert alt_row["source"] == "ai"
        assert alt_row["source_image_id"] == img2_id
        assert alt_row["confidence"] == "high"
        assert alt_row["evidence"] == "e2"
        assert alt_row["conflict_value"] is None
        assert alt_row["conflict_image_id"] is None
        assert alt_row["conflict_confidence"] == ""
        assert alt_row["conflict_evidence"] == ""

        # Keep current on exam_date
        resolve_field_conflict(conn, visit_id=visit_id, field_id=date_id, action="keep_current")
        date_row = conn.execute(
            "SELECT * FROM field_values WHERE visit_id = ? AND field_id = ?",
            (visit_id, date_id),
        ).fetchone()
        assert date_row["value"] == "2026-03-05"
        assert date_row["source_image_id"] == img1_id
        assert date_row["confidence"] == "high"
        assert date_row["evidence"] == "d1"
        assert date_row["conflict_value"] is None
        assert date_row["conflict_image_id"] is None
        assert date_row["conflict_confidence"] == ""
        assert date_row["conflict_evidence"] == ""

        with pytest.raises(ValueError):
            resolve_field_conflict(conn, visit_id=visit_id, field_id=date_id, action="invalid")


def test_save_manual_values_overrides_ai_and_clears_conflict(temp_data_dir):
    from app.db import get_connection
    from app.services.merge_engine import merge_extracted_into_db, save_manual_values

    ctx = _seed_study_visit_images(temp_data_dir)
    visit_id = ctx["visit_id"]
    img1_id = ctx["img1_id"]
    img2_id = ctx["img2_id"]
    alt_id = ctx["fields"]["alt"]
    comorb_id = ctx["fields"]["comorbidities"]
    complaint_id = ctx["fields"]["chief_complaint"]

    with get_connection() as conn:
        merge_extracted_into_db(
            conn,
            visit_id=visit_id,
            image_id=img1_id,
            extracted=[
                {"field_key": "alt", "value": "40", "confidence": "medium", "evidence": "e1"},
                {"field_key": "chief_complaint", "value": "乏力", "confidence": "high", "evidence": "cc1"},
            ],
        )
        merge_extracted_into_db(
            conn,
            visit_id=visit_id,
            image_id=img2_id,
            extracted=[
                {"field_key": "alt", "value": "52", "confidence": "high", "evidence": "e2"},
            ],
        )

        saved = save_manual_values(
            conn,
            visit_id=visit_id,
            updates=[
                {"field_id": alt_id, "value": "48.5"},
                {"field_id": comorb_id, "value": ["高血压", "糖尿病", "高血压"]},
                {"field_id": complaint_id, "value": None},
            ],
        )
        assert saved == 3

        alt_row = conn.execute(
            "SELECT * FROM field_values WHERE visit_id = ? AND field_id = ?",
            (visit_id, alt_id),
        ).fetchone()
        assert alt_row["value"] == "48.5"
        assert alt_row["source"] == "manual"
        assert alt_row["source_image_id"] is None
        assert alt_row["confidence"] == ""
        assert alt_row["evidence"] == ""
        assert alt_row["conflict_value"] is None
        assert alt_row["conflict_image_id"] is None
        assert alt_row["conflict_confidence"] == ""
        assert alt_row["conflict_evidence"] == ""

        comorb_row = conn.execute(
            "SELECT * FROM field_values WHERE visit_id = ? AND field_id = ?",
            (visit_id, comorb_id),
        ).fetchone()
        assert json.loads(comorb_row["value"]) == ["高血压", "糖尿病"]
        assert comorb_row["source"] == "manual"

        cc_row = conn.execute(
            "SELECT * FROM field_values WHERE visit_id = ? AND field_id = ?",
            (visit_id, complaint_id),
        ).fetchone()
        assert cc_row["value"] == ""
        assert cc_row["source"] == "manual"
        assert cc_row["source_image_id"] is None
        assert cc_row["confidence"] == ""
        assert cc_row["evidence"] == ""


def test_inactive_field_skipped_by_merge_but_writable_manually_and_refill_empty(temp_data_dir):
    from app.db import get_connection
    from app.services.merge_engine import merge_extracted_into_db, save_manual_values

    ctx = _seed_study_visit_images(temp_data_dir)
    study_id = ctx["study_id"]
    visit_id = ctx["visit_id"]
    img1_id = ctx["img1_id"]
    img2_id = ctx["img2_id"]
    alt_id = ctx["fields"]["alt"]

    with get_connection() as conn:
        inactive_id = conn.execute(
            """
            INSERT INTO crf_fields (study_id, field_key, label, field_type, is_active, sort_order)
            VALUES (?, 'archived_note', '归档备注', 'text', 0, 99)
            """,
            (study_id,),
        ).lastrowid
        conn.commit()

        # Inactive field and invalid/bool field_ids are skipped safely
        summary1 = merge_extracted_into_db(
            conn,
            visit_id=visit_id,
            image_id=img1_id,
            extracted=[
                {"field_key": "archived_note", "value": "不应写入", "confidence": "high"},
                {"field_id": True, "field_key": "alt", "value": "33"},
                {"field_id": "bad-id", "value": "123"},
            ],
        )
        assert summary1 == {"filled": 1, "conflicts": 0, "skipped": 2}
        assert (
            conn.execute(
                "SELECT 1 FROM field_values WHERE visit_id = ? AND field_id = ?",
                (visit_id, inactive_id),
            ).fetchone()
            is None
        )

        # Inactive field is still writable by save_manual_values
        saved = save_manual_values(
            conn,
            visit_id=visit_id,
            updates=[
                {"field_id": inactive_id, "value": "手动补充"},
                {"field_id": alt_id, "value": ""},
            ],
        )
        assert saved == 2
        assert (
            conn.execute(
                "SELECT value FROM field_values WHERE visit_id = ? AND field_id = ?",
                (visit_id, inactive_id),
            ).fetchone()["value"]
            == "手动补充"
        )

        # Re-filling an empty value == "" row via merge_extracted_into_db
        summary2 = merge_extracted_into_db(
            conn,
            visit_id=visit_id,
            image_id=img2_id,
            extracted=[{"field_key": "alt", "value": "41", "confidence": "medium", "evidence": "e2"}],
        )
        assert summary2 == {"filled": 1, "conflicts": 0, "skipped": 0}
        alt_row = conn.execute(
            "SELECT * FROM field_values WHERE visit_id = ? AND field_id = ?",
            (visit_id, alt_id),
        ).fetchone()
        assert alt_row["value"] == "41"
        assert alt_row["source"] == "ai"
        assert alt_row["source_image_id"] == img2_id


def test_validation_and_error_paths(temp_data_dir):
    from app.db import get_connection
    from app.services.merge_engine import (
        merge_extracted_into_db,
        resolve_field_conflict,
        save_manual_values,
    )

    ctx = _seed_study_visit_images(temp_data_dir)
    study_id = ctx["study_id"]
    visit_id = ctx["visit_id"]
    img1_id = ctx["img1_id"]
    alt_id = ctx["fields"]["alt"]

    with get_connection() as conn:
        # Second visit + image to test cross-visit image_id rejection
        patient2_id = conn.execute(
            "INSERT INTO patients (study_id, case_code) VALUES (?, ?)",
            (study_id, "CASE-002"),
        ).lastrowid
        visit2_id = conn.execute(
            "INSERT INTO visits (patient_id, visit_name) VALUES (?, ?)",
            (patient2_id, "基线"),
        ).lastrowid
        other_img_id = conn.execute(
            "INSERT INTO visit_images (visit_id, file_path) VALUES (?, ?)",
            (visit2_id, "uploads/other.jpg"),
        ).lastrowid
        conn.commit()

        # Nonexistent visit_id
        with pytest.raises(ValueError, match="Visit 999999 not found"):
            merge_extracted_into_db(conn, visit_id=999999, image_id=img1_id, extracted=[])
        with pytest.raises(ValueError, match="Visit 999999 not found"):
            save_manual_values(conn, visit_id=999999, updates=[])

        # Cross-visit or nonexistent image_id
        with pytest.raises(ValueError, match="not found for visit"):
            merge_extracted_into_db(
                conn,
                visit_id=visit_id,
                image_id=other_img_id,
                extracted=[{"field_key": "alt", "value": "50"}],
            )
        with pytest.raises(ValueError, match="not found for visit"):
            merge_extracted_into_db(
                conn,
                visit_id=visit_id,
                image_id=999999,
                extracted=[{"field_key": "alt", "value": "50"}],
            )

        # Atomic pre-validation in save_manual_values: item 1 valid, item 2 nonexistent -> zero writes
        with pytest.raises(ValueError, match="CRF field not found"):
            save_manual_values(
                conn,
                visit_id=visit_id,
                updates=[
                    {"field_id": alt_id, "value": "66"},
                    {"field_id": 999999, "value": "nope"},
                ],
            )
        assert (
            conn.execute(
                "SELECT 1 FROM field_values WHERE visit_id = ? AND field_id = ?",
                (visit_id, alt_id),
            ).fetchone()
            is None
        )

        # resolve_field_conflict: missing field_values row
        with pytest.raises(ValueError, match="Field value not found"):
            resolve_field_conflict(
                conn, visit_id=visit_id, field_id=alt_id, action="accept_conflict"
            )

        # resolve_field_conflict: row exists without pending conflict
        save_manual_values(conn, visit_id=visit_id, updates=[{"field_id": alt_id, "value": "66"}])
        with pytest.raises(ValueError, match="No pending conflict"):
            resolve_field_conflict(
                conn, visit_id=visit_id, field_id=alt_id, action="accept_conflict"
            )
