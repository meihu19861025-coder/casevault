from contextlib import contextmanager
import sqlite3
from typing import Iterator

from app.config import AppPaths, get_settings_paths

SCHEMA_SQL = """
-- 1. 课题表
CREATE TABLE IF NOT EXISTS studies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    visit_template TEXT NOT NULL DEFAULT '["基线"]',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

-- 2. eCRF 字段定义表
CREATE TABLE IF NOT EXISTS crf_fields (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    study_id INTEGER NOT NULL,
    section TEXT NOT NULL DEFAULT '基本信息',
    field_key TEXT NOT NULL,
    label TEXT NOT NULL,
    field_type TEXT NOT NULL CHECK (field_type IN ('text', 'number', 'date', 'select', 'multiselect', 'textarea')),
    unit TEXT NOT NULL DEFAULT '',
    options TEXT NOT NULL DEFAULT '[]',
    ai_hint TEXT NOT NULL DEFAULT '',
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1 CHECK (is_active IN (0, 1)),
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (study_id) REFERENCES studies(id) ON DELETE CASCADE,
    UNIQUE (study_id, field_key)
);

-- 3. 患者表
CREATE TABLE IF NOT EXISTS patients (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    study_id INTEGER NOT NULL,
    case_code TEXT NOT NULL,
    note TEXT NOT NULL DEFAULT '',
    enrolled_at TEXT NOT NULL DEFAULT (date('now', 'localtime')),
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (study_id) REFERENCES studies(id) ON DELETE CASCADE,
    UNIQUE (study_id, case_code)
);

-- 4. 访视节点表
CREATE TABLE IF NOT EXISTS visits (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    patient_id INTEGER NOT NULL,
    visit_name TEXT NOT NULL DEFAULT '基线',
    visit_date TEXT NOT NULL DEFAULT (date('now', 'localtime')),
    sort_order INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending_extract'
        CHECK (status IN ('pending_extract', 'pending_review', 'verified')),
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (patient_id) REFERENCES patients(id) ON DELETE CASCADE
);

-- 5. 病历照片表
CREATE TABLE IF NOT EXISTS visit_images (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    visit_id INTEGER NOT NULL,
    file_path TEXT NOT NULL,
    original_filename TEXT NOT NULL DEFAULT '',
    is_redacted INTEGER NOT NULL DEFAULT 1 CHECK (is_redacted IN (0, 1)),
    ocr_status TEXT NOT NULL DEFAULT 'pending'
        CHECK (ocr_status IN ('pending', 'processing', 'done', 'failed')),
    ocr_error TEXT NOT NULL DEFAULT '',
    raw_ai_response TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE CASCADE
);

-- 6. 病例字段值与溯源/冲突表
CREATE TABLE IF NOT EXISTS field_values (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    visit_id INTEGER NOT NULL,
    field_id INTEGER NOT NULL,
    value TEXT NOT NULL DEFAULT '',
    source TEXT NOT NULL DEFAULT 'manual' CHECK (source IN ('ai', 'manual')),
    source_image_id INTEGER NULL,
    confidence TEXT NOT NULL DEFAULT '' CHECK (confidence IN ('', 'high', 'medium', 'low')),
    evidence TEXT NOT NULL DEFAULT '',
    conflict_value TEXT NULL,
    conflict_image_id INTEGER NULL,
    conflict_confidence TEXT NOT NULL DEFAULT '' CHECK (conflict_confidence IN ('', 'high', 'medium', 'low')),
    conflict_evidence TEXT NOT NULL DEFAULT '',
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    FOREIGN KEY (visit_id) REFERENCES visits(id) ON DELETE CASCADE,
    FOREIGN KEY (field_id) REFERENCES crf_fields(id) ON DELETE CASCADE,
    FOREIGN KEY (source_image_id) REFERENCES visit_images(id) ON DELETE SET NULL,
    FOREIGN KEY (conflict_image_id) REFERENCES visit_images(id) ON DELETE SET NULL,
    UNIQUE (visit_id, field_id)
);

-- 7. 应用配置表（单行 key-value 存储）
CREATE TABLE IF NOT EXISTS app_settings (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL,
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

CREATE INDEX IF NOT EXISTS idx_crf_fields_study_order ON crf_fields(study_id, is_active, sort_order);
CREATE INDEX IF NOT EXISTS idx_patients_study_code ON patients(study_id, case_code);
CREATE INDEX IF NOT EXISTS idx_visits_patient_order ON visits(patient_id, sort_order);
CREATE INDEX IF NOT EXISTS idx_visit_images_visit ON visit_images(visit_id);
CREATE INDEX IF NOT EXISTS idx_field_values_visit ON field_values(visit_id);
"""

DEFAULT_SETTINGS = {
    "ai_base_url": "",
    "ai_api_key": "",
    "ai_model_name": "",
    "max_image_edge": "2048",
    "save_redacted_only": "true",
    "access_passcode": "",
}


def ensure_dirs() -> AppPaths:
    """Create data and uploads directories if they do not exist."""
    paths = get_settings_paths()
    paths.data_dir.mkdir(parents=True, exist_ok=True)
    paths.uploads_dir.mkdir(parents=True, exist_ok=True)
    return paths


def _open_connection() -> sqlite3.Connection:
    """Open a SQLite connection with Row factory, foreign keys, and WAL enabled."""
    paths = get_settings_paths()
    paths.data_dir.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(paths.db_path, check_same_thread=False, timeout=30.0)
    try:
        conn.row_factory = sqlite3.Row
        conn.execute("PRAGMA busy_timeout = 5000;")
        conn.execute("PRAGMA foreign_keys = ON;")
        conn.execute("PRAGMA journal_mode = WAL;")
    except Exception:
        conn.close()
        raise
    return conn


@contextmanager
def get_connection() -> Iterator[sqlite3.Connection]:
    """Yield a managed SQLite connection and close it on exit."""
    conn = _open_connection()
    try:
        yield conn
    finally:
        conn.close()


def init_db() -> None:
    """Initialize directories, SQLite schema, indexes, and default settings."""
    ensure_dirs()
    with get_connection() as conn:
        conn.executescript(SCHEMA_SQL)
        conn.executemany(
            "INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)",
            list(DEFAULT_SETTINGS.items()),
        )
        conn.commit()
