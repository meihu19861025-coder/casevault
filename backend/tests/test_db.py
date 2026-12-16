def test_init_db_creates_all_tables_indexes_and_default_settings(temp_data_dir):
    from app.config import get_settings_paths
    from app.db import init_db, get_connection

    init_db()
    paths = get_settings_paths()
    assert paths.db_path.exists()
    assert paths.uploads_dir.is_dir()

    with get_connection() as conn:
        tables = {
            row["name"]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='table'"
            ).fetchall()
        }
        expected_tables = {
            "studies",
            "crf_fields",
            "patients",
            "visits",
            "visit_images",
            "field_values",
            "app_settings",
        }
        assert expected_tables.issubset(tables)

        indexes = {
            row["name"]
            for row in conn.execute(
                "SELECT name FROM sqlite_master WHERE type='index'"
            ).fetchall()
        }
        assert "idx_crf_fields_study_order" in indexes
        assert "idx_patients_study_code" in indexes
        assert "idx_visits_patient_order" in indexes
        assert "idx_visit_images_visit" in indexes
        assert "idx_field_values_visit" in indexes

        fk_on = conn.execute("PRAGMA foreign_keys").fetchone()[0]
        assert fk_on == 1
        assert conn.execute("PRAGMA journal_mode").fetchone()[0].lower() == "wal"

        rows = {
            r["key"]: r["value"]
            for r in conn.execute("SELECT key, value FROM app_settings").fetchall()
        }
        assert rows["max_image_edge"] == "2048"
        assert rows["save_redacted_only"] == "true"
        assert rows["access_passcode"] == ""
        assert "ai_base_url" in rows
        assert "ai_api_key" in rows
        assert "ai_model_name" in rows


def test_foreign_key_cascade_deletes_patient_visits(temp_data_dir):
    from app.db import init_db, get_connection

    init_db()
    with get_connection() as conn:
        study_id = conn.execute(
            "INSERT INTO studies (name) VALUES (?)", ("测试课题",)
        ).lastrowid
        patient_id = conn.execute(
            "INSERT INTO patients (study_id, case_code) VALUES (?, ?)",
            (study_id, "CASE-001"),
        ).lastrowid
        conn.execute(
            "INSERT INTO visits (patient_id, visit_name) VALUES (?, ?)",
            (patient_id, "基线"),
        )
        conn.commit()

        conn.execute("DELETE FROM studies WHERE id = ?", (study_id,))
        conn.commit()

        remaining = conn.execute("SELECT COUNT(*) FROM visits").fetchone()[0]
        assert remaining == 0
