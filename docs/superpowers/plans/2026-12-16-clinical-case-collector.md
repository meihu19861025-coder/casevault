# CaseVault（病例采集助手）Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Build CaseVault (病例采集助手), a responsive Web/PWA clinical case photo-collection, client-side redaction, multimodal AI eCRF extraction, side-by-side verification, and wide/long Excel export application running as a single-process local/LAN service.

**Architecture:** FastAPI + built-in `sqlite3` backend serves REST APIs (`/api/*`), processes/compresses uploaded images with Pillow, extracts structured fields via any OpenAI-compatible multimodal API, merges per-image results without silent overwrites, and exports wide/long `.xlsx` (with data dictionary) and `.csv`. React + Vite + TypeScript + Tailwind CSS frontend builds into `frontend/dist` and is served directly by FastAPI with SPA fallback, providing mobile native-camera capture, local Canvas black-box privacy redaction, and desktop split-screen review.

**Tech Stack:** Python 3.12, FastAPI, Uvicorn, `sqlite3`, `httpx`, `Pillow`, `openpyxl`, `python-multipart`, `pytest`; Node 24, React 19, Vite, TypeScript, Tailwind CSS v4, `react-router-dom`, `lucide-react`, `qrcode.react`.

---

## File Structure Map

### Backend (`backend/`)
- `backend/requirements.txt` — Python runtime & test dependencies (`fastapi`, `uvicorn[standard]`, `httpx`, `pillow`, `openpyxl`, `python-multipart`, `pydantic`, `pytest`).
- `backend/app/__init__.py` — Package marker.
- `backend/app/config.py` — Root/data/uploads/dist paths with `CASEVAULT_DATA_DIR` override and runtime defaults.
- `backend/app/db.py` — SQLite connection helper (`WAL`, `foreign_keys=ON`), 7-table schema + 5 indexes, default `app_settings` seeding.
- `backend/app/presets.py` — Built-in clinical eCRF templates (`blank`, `general_inpatient`, `oncology_followup`).
- `backend/app/schemas.py` — Pydantic v2 request/response models for settings, presets, studies, fields, patients, visits, images, extraction, and conflicts.
- `backend/app/auth.py` — Optional HMAC-SHA256 passcode token signing/verification, API key masking, and FastAPI dependency/middleware helpers.
- `backend/app/services/__init__.py` — Package marker.
- `backend/app/services/merge_engine.py` — Pure value normalization (`number`/`date`/`select`/`multiselect`/`text`), equivalence comparison, conflict detection, DB merge, and visit status transitions.
- `backend/app/services/image_store.py` — MIME/size validation, `ImageOps.exif_transpose()`, LANCZOS downscaling, RGB JPEG persistence, path-traversal-safe resolution, Data URL encoding, deletion.
- `backend/app/services/ai_extractor.py` — Anti-hallucination prompt builder, OpenAI-compatible multimodal HTTP client (`90s` timeout), fence-tolerant JSON parser, field normalization, classified `AIExtractionError`, connection tester.
- `backend/app/services/exporter.py` — Wide/long layout tabular builder, 2-sheet `openpyxl` `.xlsx` generator (`病例数据` + `数据字典`), UTF-8-SIG `.csv` generator.
- `backend/app/routers/__init__.py` — Package marker.
- `backend/app/routers/system.py` — `/api/health`, `/api/auth/login`, `/api/network-info`, `/api/settings`, `/api/settings/test-ai`.
- `backend/app/routers/studies.py` — `/api/templates/presets`, `/api/studies`, `/api/studies/{id}`, `/api/studies/{id}/fields`, `/api/fields/{id}`, `/api/studies/{id}/fields/reorder`.
- `backend/app/routers/patients.py` — `/api/studies/{id}/patients`, `/api/patients/{id}`, `/api/patients/{id}/visits`, `/api/visits/{id}`.
- `backend/app/routers/images.py` — `/api/visits/{id}/images`, `/api/images/{id}/file`, `/api/images/{id}` (clears dangling conflicts before delete).
- `backend/app/routers/extract.py` — `/api/visits/{id}/extract`, `/api/visits/{id}/values`, `/api/visits/{id}/values/{field_id}/resolve`.
- `backend/app/routers/export.py` — `/api/studies/{id}/export`.
- `backend/app/main.py` — FastAPI app factory, CORS, passcode auth middleware, router mounting, static/SPA fallback serving `frontend/dist`.

### Backend Tests (`backend/tests/`)
- `backend/tests/conftest.py` — Temp data dir isolation, fresh SQLite DB, FastAPI `TestClient` fixture.
- `backend/tests/test_db.py` — Schema tables, foreign keys, cascades, default settings seeding.
- `backend/tests/test_merge_engine.py` — Normalization, equivalence, empty fill, conflict staging, manual clear, conflict resolution, visit status transitions.
- `backend/tests/test_image_store.py` — EXIF orientation transpose, downscaling, MIME/size rejection, traversal guard, delete.
- `backend/tests/test_ai_extractor.py` — Mocked `httpx` standard JSON, fenced JSON, flat dict fallback, anti-hallucination empty skipping, 401/429/timeout/non-vision/malformed errors, test connection.
- `backend/tests/test_exporter.py` — Wide/long `.xlsx` sheets & values, status filtering, UTF-8-SIG `.csv`.
- `backend/tests/test_api_flow.py` — End-to-end HTTP integration tests across all routers including auth passcode and dangling conflict cleanup.

### Frontend (`frontend/`) & Launchers
- `frontend/package.json`, `frontend/tsconfig.json`, `frontend/tsconfig.app.json`, `frontend/vite.config.ts`, `frontend/index.html` — Vite + React + TypeScript + Tailwind v4 setup with `/api` proxy.
- `frontend/public/manifest.webmanifest`, `frontend/public/icon.svg` — PWA installable metadata and vector app icon.
- `frontend/src/index.css` — Tailwind v4 entry styles.
- `frontend/src/api/types.ts` — Shared TypeScript interfaces matching backend JSON contracts.
- `frontend/src/api/client.ts` — Fetch wrapper handling JSON, multipart upload, `401` auth events, and file downloads.
- `frontend/src/components/Layout.tsx` — Responsive app shell with navigation, "连接手机" QR trigger, and settings link.
- `frontend/src/components/QrConnectModal.tsx` — Fetches `/api/network-info` and renders selectable LAN URLs + QR code SVG.
- `frontend/src/components/PasscodeGate.tsx` — Optional passcode login overlay when `/api/health` reports `passcode_required: true`.
- `frontend/src/components/FieldBuilder.tsx` — eCRF field add/edit modal & sortable section groups.
- `frontend/src/components/ExportModal.tsx` — Wide/long + format + status export modal.
- `frontend/src/components/RedactionCanvas.tsx` — Touch/mouse pointer Canvas black-box & brush redaction queue emitting flattened JPEG blobs.
- `frontend/src/components/ImageViewer.tsx` — Thumbnail strip with OCR status badges, zoom/pan/90° rotation viewer, retry & delete controls.
- `frontend/src/components/DynamicForm.tsx` — Sectioned eCRF form supporting all 6 field types, `AI · 图N` source jump, amber conflict diff cards with accept/keep buttons, and save action.
- `frontend/src/pages/StudiesPage.tsx` — Study cards dashboard & create study modal with clinical presets and visit templates.
- `frontend/src/pages/StudySchemaPage.tsx` — Visit template editor + `FieldBuilder` + soft-deleted field recovery.
- `frontend/src/pages/PatientsPage.tsx` — Patient search/status filter, auto-suggested `CASE-00N` creation, follow-up visit creation, export trigger.
- `frontend/src/pages/VisitWorkspacePage.tsx` — Desktop split-screen / mobile-tab workspace combining capture, `RedactionCanvas`, `ImageViewer`, AI batch/single extract, and `DynamicForm`.
- `frontend/src/pages/SettingsPage.tsx` — AI provider quick-fills, masked API key, connection tester, privacy defaults, passcode setup, LAN QR panel.
- `frontend/src/App.tsx`, `frontend/src/main.tsx` — Router & root mount.
- `start.ps1`, `start.bat`, `README.md` — One-click Windows venv/build/launch scripts printing LAN URLs and concise usage guide.

---

### Task 1: Backend Environment, Configuration & SQLite Schema

**Files:**
- Create: `backend/requirements.txt`
- Create: `backend/app/__init__.py`
- Create: `backend/app/config.py`
- Create: `backend/app/db.py`
- Create: `backend/tests/__init__.py`
- Create: `backend/tests/conftest.py`
- Create: `backend/tests/test_db.py`

- [ ] **Step 1: Create `backend/requirements.txt` and Python virtual environment**

Create `backend/requirements.txt`:

```text
fastapi>=0.115.0,<1.0.0
uvicorn[standard]>=0.32.0,<1.0.0
httpx>=0.27.2,<1.0.0
pillow>=11.0.0,<12.0.0
openpyxl>=3.1.5,<4.0.0
python-multipart>=0.0.12,<1.0.0
pydantic>=2.9.0,<3.0.0
pytest>=8.3.0,<9.0.0
```

Create `.venv` and install dependencies in PowerShell:

```powershell
python -m venv .venv
.\.venv\Scripts\python.exe -m pip install --upgrade pip
.\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
```

Expected: All packages install cleanly with exit code 0.

- [ ] **Step 2: Write the failing DB schema test**

Create `backend/tests/__init__.py` (empty) and `backend/tests/conftest.py`:

```python
from pathlib import Path
import sys
import pytest

BACKEND_DIR = Path(__file__).resolve().parents[1]
if str(BACKEND_DIR) not in sys.path:
    sys.path.insert(0, str(BACKEND_DIR))


@pytest.fixture()
def temp_data_dir(tmp_path: Path, monkeypatch: pytest.MonkeyPatch) -> Path:
    data_dir = tmp_path / "data"
    data_dir.mkdir(parents=True, exist_ok=True)
    monkeypatch.setenv("CASEVAULT_DATA_DIR", str(data_dir))
    return data_dir
```

Create `backend/tests/test_db.py`:

```python
import sqlite3


def test_init_db_creates_all_tables_indexes_and_default_settings(temp_data_dir):
    from app.config import get_settings_paths
    from app.db import init_db, get_connection

    init_db()
    paths = get_settings_paths()
    assert paths.db_path.exists()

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
```

- [ ] **Step 3: Run test to verify it fails**

Run: `.\.venv\Scripts\python.exe -m pytest backend\tests\test_db.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'app'`.

- [ ] **Step 4: Implement `backend/app/__init__.py`, `backend/app/config.py`, and `backend/app/db.py`**

Create `backend/app/__init__.py` (empty).

Create `backend/app/config.py`:

```python
from dataclasses import dataclass
import os
from pathlib import Path

PROJECT_ROOT = Path(__file__).resolve().parents[2]
FRONTEND_DIST_DIR = PROJECT_ROOT / "frontend" / "dist"
MAX_UPLOAD_BYTES = 20 * 1024 * 1024
ALLOWED_IMAGE_MIMES = {"image/jpeg", "image/png", "image/webp"}
DEFAULT_AI_TIMEOUT_SECONDS = 90.0


@dataclass(frozen=True)
class AppPaths:
    data_dir: Path
    db_path: Path
    uploads_dir: Path


def get_settings_paths() -> AppPaths:
    override = os.environ.get("CASEVAULT_DATA_DIR", "").strip()
    data_dir = Path(override) if override else (PROJECT_ROOT / "data")
    uploads_dir = data_dir / "uploads"
    db_path = data_dir / "casevault.db"
    return AppPaths(data_dir=data_dir, db_path=db_path, uploads_dir=uploads_dir)
```

Create `backend/app/db.py`:

```python
from contextlib import contextmanager
import sqlite3
from typing import Iterator

from app.config import get_settings_paths

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS studies (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    visit_template TEXT NOT NULL DEFAULT '["基线"]',
    created_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime')),
    updated_at TEXT NOT NULL DEFAULT (datetime('now', 'localtime'))
);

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


def ensure_dirs() -> None:
    paths = get_settings_paths()
    paths.data_dir.mkdir(parents=True, exist_ok=True)
    paths.uploads_dir.mkdir(parents=True, exist_ok=True)


def _open_connection() -> sqlite3.Connection:
    ensure_dirs()
    paths = get_settings_paths()
    conn = sqlite3.connect(paths.db_path, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON;")
    conn.execute("PRAGMA journal_mode = WAL;")
    return conn


@contextmanager
def get_connection() -> Iterator[sqlite3.Connection]:
    conn = _open_connection()
    try:
        yield conn
    finally:
        conn.close()


def init_db() -> None:
    with get_connection() as conn:
        conn.executescript(SCHEMA_SQL)
        for key, value in DEFAULT_SETTINGS.items():
            conn.execute(
                "INSERT OR IGNORE INTO app_settings (key, value) VALUES (?, ?)",
                (key, value),
            )
        conn.commit()
```

- [ ] **Step 5: Run tests to verify they pass**

Run: `.\.venv\Scripts\python.exe -m pytest backend\tests\test_db.py -v`
Expected: `2 passed`.

- [ ] **Step 6: Commit Task 1**

```powershell
git add backend\requirements.txt backend\app\__init__.py backend\app\config.py backend\app\db.py backend\tests\__init__.py backend\tests\conftest.py backend\tests\test_db.py
git commit -m "feat(backend): initialize SQLite schema, config, and test harness"
```

---

### Task 2: Pure Value Normalization & Multi-Image Merge Engine

**Files:**
- Create: `backend/app/services/__init__.py`
- Create: `backend/app/services/merge_engine.py`
- Create: `backend/tests/test_merge_engine.py`

- [ ] **Step 1: Write failing tests for normalization, conflict detection, and DB merge**

Create `backend/tests/test_merge_engine.py`:

```python
import json


def test_normalize_value_by_field_type():
    from app.services.merge_engine import normalize_value

    assert normalize_value("number", "45.2 U/L") == "45.2"
    assert normalize_value("number", "-3.50") == "-3.50"
    assert normalize_value("number", "未见异常") is None
    assert normalize_value("date", "2026年3月5日") == "2026-03-05"
    assert normalize_value("date", "2026/12/01") == "2026-12-01"
    assert normalize_value("date", "2026.1.9") == "2026-01-09"
    assert normalize_value("select", " 男性 ", ["男", "女"]) == "男性"
    assert normalize_value("select", " 男 ", ["男", "女"]) == "男"
    assert normalize_value("multiselect", ["高血压", "糖尿病", "高血压"], ["高血压", "糖尿病"]) == json.dumps(
        ["高血压", "糖尿病"], ensure_ascii=False
    )
    assert normalize_value("text", "  ") is None
    assert normalize_value("text", None) is None


def test_values_equivalent_handles_numeric_and_whitespace():
    from app.services.merge_engine import values_equivalent

    assert values_equivalent("number", "45.0", "45") is True
    assert values_equivalent("number", "45.2", "45.20") is True
    assert values_equivalent("number", "45.2", "52") is False
    assert values_equivalent("text", " 慢性乙肝 ", "慢性乙肝") is True
    assert values_equivalent("multiselect", '["A","B"]', '["B","A"]') is True


def test_merge_extracted_into_db_fill_equivalent_conflict_and_status(temp_data_dir):
    from app.db import init_db, get_connection
    from app.services.merge_engine import merge_extracted_into_db, resolve_field_conflict, save_manual_values

    init_db()
    with get_connection() as conn:
        study_id = conn.execute("INSERT INTO studies (name) VALUES (?)", ("肝病课题",)).lastrowid
        f_alt = conn.execute(
            "INSERT INTO crf_fields (study_id, field_key, label, field_type, unit) VALUES (?, ?, ?, ?, ?)",
            (study_id, "alt", "谷丙转氨酶", "number", "U/L"),
        ).lastrowid
        f_diag = conn.execute(
            "INSERT INTO crf_fields (study_id, field_key, label, field_type) VALUES (?, ?, ?, ?)",
            (study_id, "diagnosis", "主要诊断", "text"),
        ).lastrowid
        patient_id = conn.execute(
            "INSERT INTO patients (study_id, case_code) VALUES (?, ?)", (study_id, "CASE-001")
        ).lastrowid
        visit_id = conn.execute(
            "INSERT INTO visits (patient_id, visit_name) VALUES (?, ?)", (patient_id, "基线")
        ).lastrowid
        img1 = conn.execute(
            "INSERT INTO visit_images (visit_id, file_path) VALUES (?, ?)", (visit_id, "1/1/a.jpg")
        ).lastrowid
        img2 = conn.execute(
            "INSERT INTO visit_images (visit_id, file_path) VALUES (?, ?)", (visit_id, "1/1/b.jpg")
        ).lastrowid
        conn.commit()

        # First image fills empty fields
        merge_extracted_into_db(
            conn,
            visit_id=visit_id,
            image_id=img1,
            extracted=[
                {"field_key": "alt", "value": "45.0", "confidence": "high", "evidence": "ALT: 45.0 U/L"},
                {"field_key": "diagnosis", "value": "肝硬化", "confidence": "high", "evidence": "诊断：肝硬化"},
            ],
        )
        row_alt = conn.execute(
            "SELECT * FROM field_values WHERE visit_id=? AND field_id=?", (visit_id, f_alt)
        ).fetchone()
        assert row_alt["value"] == "45.0"
        assert row_alt["source"] == "ai"
        assert row_alt["source_image_id"] == img1
        assert row_alt["conflict_value"] is None

        visit_status = conn.execute("SELECT status FROM visits WHERE id=?", (visit_id,)).fetchone()["status"]
        assert visit_status == "pending_review"

        # Second image has equivalent ALT (45 == 45.0) and conflicting diagnosis
        merge_extracted_into_db(
            conn,
            visit_id=visit_id,
            image_id=img2,
            extracted=[
                {"field_key": "alt", "value": "45", "confidence": "medium", "evidence": "ALT 45"},
                {"field_key": "diagnosis", "value": "原发性肝癌", "confidence": "high", "evidence": "原发性肝癌"},
            ],
        )
        row_alt = conn.execute(
            "SELECT * FROM field_values WHERE visit_id=? AND field_id=?", (visit_id, f_alt)
        ).fetchone()
        assert row_alt["conflict_value"] is None

        row_diag = conn.execute(
            "SELECT * FROM field_values WHERE visit_id=? AND field_id=?", (visit_id, f_diag)
        ).fetchone()
        assert row_diag["value"] == "肝硬化"
        assert row_diag["conflict_value"] == "原发性肝癌"
        assert row_diag["conflict_image_id"] == img2

        # Accept conflict
        resolve_field_conflict(conn, visit_id=visit_id, field_id=f_diag, action="accept_conflict")
        row_diag = conn.execute(
            "SELECT * FROM field_values WHERE visit_id=? AND field_id=?", (visit_id, f_diag)
        ).fetchone()
        assert row_diag["value"] == "原发性肝癌"
        assert row_diag["source"] == "ai"
        assert row_diag["source_image_id"] == img2
        assert row_diag["conflict_value"] is None

        # Manual edit sets source='manual' and clears any conflict
        conn.execute(
            "UPDATE field_values SET conflict_value='99', conflict_image_id=? WHERE visit_id=? AND field_id=?",
            (img1, visit_id, f_alt),
        )
        conn.commit()
        save_manual_values(conn, visit_id=visit_id, updates=[{"field_id": f_alt, "value": "48"}])
        row_alt = conn.execute(
            "SELECT * FROM field_values WHERE visit_id=? AND field_id=?", (visit_id, f_alt)
        ).fetchone()
        assert row_alt["value"] == "48"
        assert row_alt["source"] == "manual"
        assert row_alt["source_image_id"] is None
        assert row_alt["conflict_value"] is None


def test_verified_visit_reverts_to_pending_review_on_new_extraction(temp_data_dir):
    from app.db import init_db, get_connection
    from app.services.merge_engine import merge_extracted_into_db

    init_db()
    with get_connection() as conn:
        study_id = conn.execute("INSERT INTO studies (name) VALUES (?)", ("S1",)).lastrowid
        conn.execute(
            "INSERT INTO crf_fields (study_id, field_key, label, field_type) VALUES (?, 'age', '年龄', 'number')",
            (study_id,),
        )
        patient_id = conn.execute(
            "INSERT INTO patients (study_id, case_code) VALUES (?, 'CASE-001')", (study_id,)
        ).lastrowid
        visit_id = conn.execute(
            "INSERT INTO visits (patient_id, visit_name, status) VALUES (?, '基线', 'verified')",
            (patient_id,),
        ).lastrowid
        img1 = conn.execute(
            "INSERT INTO visit_images (visit_id, file_path) VALUES (?, '1/1/a.jpg')", (visit_id,)
        ).lastrowid
        conn.commit()

        merge_extracted_into_db(
            conn,
            visit_id=visit_id,
            image_id=img1,
            extracted=[{"field_key": "age", "value": "55", "confidence": "high", "evidence": "55岁"}],
        )
        status = conn.execute("SELECT status FROM visits WHERE id=?", (visit_id,)).fetchone()["status"]
        assert status == "pending_review"
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.\.venv\Scripts\python.exe -m pytest backend\tests\test_merge_engine.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'app.services'`.

- [ ] **Step 3: Implement `backend/app/services/__init__.py` and `backend/app/services/merge_engine.py`**

Create `backend/app/services/__init__.py` (empty).

Create `backend/app/services/merge_engine.py`:

```python
from decimal import Decimal, InvalidOperation
import json
import re
import sqlite3
from typing import Any

NUMBER_RE = re.compile(r"-?\d+(?:\.\d+)?")
DATE_RE = re.compile(r"(\d{4})\s*[-/.年]\s*(\d{1,2})\s*[-/.月]\s*(\d{1,2})\s*日?")
VALID_CONFIDENCES = {"high", "medium", "low"}


def _clean_confidence(raw: Any) -> str:
    val = str(raw or "").strip().lower()
    return val if val in VALID_CONFIDENCES else ""


def _parse_options(options_raw: str | list[str] | None) -> list[str]:
    if options_raw is None:
        return []
    if isinstance(options_raw, list):
        return [str(x).strip() for x in options_raw if str(x).strip()]
    try:
        parsed = json.loads(options_raw)
        if isinstance(parsed, list):
            return [str(x).strip() for x in parsed if str(x).strip()]
    except (json.JSONDecodeError, TypeError):
        pass
    return []


def normalize_value(
    field_type: str,
    raw_value: Any,
    options: str | list[str] | None = None,
) -> str | None:
    if raw_value is None:
        return None

    if field_type == "multiselect":
        items: list[str] = []
        if isinstance(raw_value, list):
            items = [str(x).strip() for x in raw_value if str(x).strip()]
        else:
            text = str(raw_value).strip()
            if not text:
                return None
            if text.startswith("["):
                try:
                    parsed = json.loads(text)
                    if isinstance(parsed, list):
                        items = [str(x).strip() for x in parsed if str(x).strip()]
                except json.JSONDecodeError:
                    items = [text]
            else:
                items = [part.strip() for part in re.split(r"[,，;；、]", text) if part.strip()]
        deduped = list(dict.fromkeys(items))
        return json.dumps(deduped, ensure_ascii=False) if deduped else None

    text = str(raw_value).strip()
    if not text or text.lower() in {"null", "none", "n/a", "na", "未知", "无"} and field_type in {"number", "date"}:
        return None
    if not text:
        return None

    if field_type == "number":
        match = NUMBER_RE.search(text.replace(",", ""))
        return match.group(0) if match else None

    if field_type == "date":
        match = DATE_RE.search(text)
        if match:
            year, month, day = int(match.group(1)), int(match.group(2)), int(match.group(3))
            if 1 <= month <= 12 and 1 <= day <= 31:
                return f"{year:04d}-{month:02d}-{day:02d}"
        return text

    if field_type == "select":
        opt_list = _parse_options(options)
        for opt in opt_list:
            if opt.lower() == text.lower():
                return opt
        return text

    return text


def values_equivalent(field_type: str, left: str, right: str) -> bool:
    l_str = (left or "").strip()
    r_str = (right or "").strip()
    if l_str == r_str:
        return True

    if field_type == "number":
        try:
            return Decimal(l_str) == Decimal(r_str)
        except InvalidOperation:
            return l_str == r_str

    if field_type == "multiselect":
        try:
            l_items = set(json.loads(l_str)) if l_str else set()
            r_items = set(json.loads(r_str)) if r_str else set()
            return l_items == r_items
        except (json.JSONDecodeError, TypeError):
            return l_str == r_str

    return l_str.casefold() == r_str.casefold()


def merge_extracted_into_db(
    conn: sqlite3.Connection,
    *,
    visit_id: int,
    image_id: int,
    extracted: list[dict[str, Any]],
) -> dict[str, int]:
    visit_row = conn.execute(
        """
        SELECT v.id, v.status, p.study_id
        FROM visits v
        JOIN patients p ON p.id = v.patient_id
        WHERE v.id = ?
        """,
        (visit_id,),
    ).fetchone()
    if not visit_row:
        raise ValueError(f"Visit {visit_id} not found")

    study_id = visit_row["study_id"]
    fields = conn.execute(
        """
        SELECT id, field_key, field_type, options
        FROM crf_fields
        WHERE study_id = ? AND is_active = 1
        """,
        (study_id,),
    ).fetchall()
    field_by_key = {row["field_key"]: row for row in fields}

    filled = 0
    conflicts = 0
    skipped = 0

    for item in extracted:
        key = str(item.get("field_key", "")).strip()
        if key not in field_by_key:
            skipped += 1
            continue
        field = field_by_key[key]
        norm_val = normalize_value(field["field_type"], item.get("value"), field["options"])
        if norm_val is None:
            skipped += 1
            continue

        conf = _clean_confidence(item.get("confidence"))
        evidence = str(item.get("evidence") or "").strip()[:500]

        existing = conn.execute(
            "SELECT * FROM field_values WHERE visit_id = ? AND field_id = ?",
            (visit_id, field["id"]),
        ).fetchone()

        if existing is None:
            conn.execute(
                """
                INSERT INTO field_values
                    (visit_id, field_id, value, source, source_image_id, confidence, evidence)
                VALUES (?, ?, ?, 'ai', ?, ?, ?)
                """,
                (visit_id, field["id"], norm_val, image_id, conf, evidence),
            )
            filled += 1
        elif not existing["value"].strip():
            conn.execute(
                """
                UPDATE field_values
                SET value = ?, source = 'ai', source_image_id = ?, confidence = ?, evidence = ?,
                    conflict_value = NULL, conflict_image_id = NULL, conflict_confidence = '', conflict_evidence = '',
                    updated_at = datetime('now', 'localtime')
                WHERE id = ?
                """,
                (norm_val, image_id, conf, evidence, existing["id"]),
            )
            filled += 1
        elif values_equivalent(field["field_type"], existing["value"], norm_val):
            skipped += 1
        else:
            conn.execute(
                """
                UPDATE field_values
                SET conflict_value = ?, conflict_image_id = ?, conflict_confidence = ?, conflict_evidence = ?,
                    updated_at = datetime('now', 'localtime')
                WHERE id = ?
                """,
                (norm_val, image_id, conf, evidence, existing["id"]),
            )
            conflicts += 1

    current_status = visit_row["status"]
    if current_status in {"pending_extract", "verified"}:
        conn.execute(
            """
            UPDATE visits
            SET status = 'pending_review', updated_at = datetime('now', 'localtime')
            WHERE id = ?
            """,
            (visit_id,),
        )
    else:
        conn.execute(
            "UPDATE visits SET updated_at = datetime('now', 'localtime') WHERE id = ?",
            (visit_id,),
        )

    conn.commit()
    return {"filled": filled, "conflicts": conflicts, "skipped": skipped}


def save_manual_values(
    conn: sqlite3.Connection,
    *,
    visit_id: int,
    updates: list[dict[str, Any]],
) -> int:
    visit_row = conn.execute(
        """
        SELECT v.id, p.study_id
        FROM visits v
        JOIN patients p ON p.id = v.patient_id
        WHERE v.id = ?
        """,
        (visit_id,),
    ).fetchone()
    if not visit_row:
        raise ValueError(f"Visit {visit_id} not found")

    study_id = visit_row["study_id"]
    fields = conn.execute(
        "SELECT id, field_type FROM crf_fields WHERE study_id = ?",
        (study_id,),
    ).fetchall()
    field_by_id = {row["id"]: row for row in fields}

    saved = 0
    for upd in updates:
        field_id = int(upd["field_id"])
        if field_id not in field_by_id:
            continue
        raw_val = upd.get("value", "")
        if isinstance(raw_val, list):
            val_str = json.dumps([str(x).strip() for x in raw_val if str(x).strip()], ensure_ascii=False)
        else:
            val_str = "" if raw_val is None else str(raw_val).strip()

        conn.execute(
            """
            INSERT INTO field_values
                (visit_id, field_id, value, source, source_image_id, confidence, evidence,
                 conflict_value, conflict_image_id, conflict_confidence, conflict_evidence, updated_at)
            VALUES (?, ?, ?, 'manual', NULL, '', '', NULL, NULL, '', '', datetime('now', 'localtime'))
            ON CONFLICT(visit_id, field_id) DO UPDATE SET
                value = excluded.value,
                source = 'manual',
                source_image_id = NULL,
                confidence = '',
                evidence = '',
                conflict_value = NULL,
                conflict_image_id = NULL,
                conflict_confidence = '',
                conflict_evidence = '',
                updated_at = datetime('now', 'localtime')
            """,
            (visit_id, field_id, val_str),
        )
        saved += 1

    conn.execute(
        "UPDATE visits SET updated_at = datetime('now', 'localtime') WHERE id = ?",
        (visit_id,),
    )
    conn.commit()
    return saved


def resolve_field_conflict(
    conn: sqlite3.Connection,
    *,
    visit_id: int,
    field_id: int,
    action: str,
) -> None:
    row = conn.execute(
        "SELECT * FROM field_values WHERE visit_id = ? AND field_id = ?",
        (visit_id, field_id),
    ).fetchone()
    if not row:
        raise ValueError("Field value not found")

    if action == "accept_conflict":
        if row["conflict_value"] is None:
            raise ValueError("No pending conflict for field")
        conn.execute(
            """
            UPDATE field_values
            SET value = conflict_value,
                source = 'ai',
                source_image_id = conflict_image_id,
                confidence = conflict_confidence,
                evidence = conflict_evidence,
                conflict_value = NULL,
                conflict_image_id = NULL,
                conflict_confidence = '',
                conflict_evidence = '',
                updated_at = datetime('now', 'localtime')
            WHERE id = ?
            """,
            (row["id"],),
        )
    elif action == "keep_current":
        conn.execute(
            """
            UPDATE field_values
            SET conflict_value = NULL,
                conflict_image_id = NULL,
                conflict_confidence = '',
                conflict_evidence = '',
                updated_at = datetime('now', 'localtime')
            WHERE id = ?
            """,
            (row["id"],),
        )
    else:
        raise ValueError(f"Unsupported conflict action: {action}")

    conn.commit()
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `.\.venv\Scripts\python.exe -m pytest backend\tests\test_merge_engine.py -v`
Expected: `4 passed`.

- [ ] **Step 5: Commit Task 2**

```powershell
git add backend\app\services\__init__.py backend\app\services\merge_engine.py backend\tests\test_merge_engine.py
git commit -m "feat(backend): add value normalization and multi-image merge engine"
```

---

### Task 3: Image Preprocessing & Secure Local Storage

**Files:**
- Create: `backend/app/services/image_store.py`
- Create: `backend/tests/test_image_store.py`

- [ ] **Step 1: Write failing tests for EXIF transpose, resizing, MIME validation, and path traversal guard**

Create `backend/tests/test_image_store.py`:

```python
from io import BytesIO
from pathlib import Path
from PIL import Image
import pytest


def _make_jpeg_bytes(width: int, height: int, orientation: int | None = None) -> bytes:
    img = Image.new("RGB", (width, height), color=(20, 120, 200))
    exif = Image.Exif()
    if orientation is not None:
        exif[274] = orientation  # Orientation tag
    buf = BytesIO()
    img.save(buf, format="JPEG", exif=exif.tobytes() if orientation else b"")
    return buf.getvalue()


def test_save_uploaded_image_fixes_exif_and_resizes(temp_data_dir):
    from app.services.image_store import save_uploaded_image, resolve_image_path, image_file_to_data_url

    # Orientation 6 = rotated 90 CW; 3000x1500 raw becomes 1500x3000 transposed, then scaled to max edge 1024 -> 512x1024
    raw_bytes = _make_jpeg_bytes(3000, 1500, orientation=6)
    rel_path = save_uploaded_image(
        raw_bytes=raw_bytes,
        content_type="image/jpeg",
        study_id=1,
        visit_id=2,
        max_image_edge=1024,
    )
    assert rel_path.startswith("1/2/") and rel_path.endswith(".jpg")

    abs_path = resolve_image_path(rel_path)
    assert abs_path.exists()
    with Image.open(abs_path) as saved:
        assert saved.size == (512, 1024)

    data_url = image_file_to_data_url(rel_path)
    assert data_url.startswith("data:image/jpeg;base64,")


def test_save_uploaded_image_rejects_bad_mime_and_oversized(temp_data_dir):
    from app.services.image_store import save_uploaded_image, ImageValidationError

    with pytest.raises(ImageValidationError):
        save_uploaded_image(
            raw_bytes=b"not-an-image",
            content_type="application/pdf",
            study_id=1,
            visit_id=1,
            max_image_edge=2048,
        )

    with pytest.raises(ImageValidationError):
        save_uploaded_image(
            raw_bytes=b"x" * (20 * 1024 * 1024 + 1),
            content_type="image/jpeg",
            study_id=1,
            visit_id=1,
            max_image_edge=2048,
        )


def test_resolve_image_path_blocks_traversal_and_deletes_safely(temp_data_dir):
    from app.services.image_store import resolve_image_path, delete_image_file, ImageValidationError

    with pytest.raises(ImageValidationError):
        resolve_image_path("../../etc/passwd")

    raw_bytes = _make_jpeg_bytes(400, 300)
    from app.services.image_store import save_uploaded_image

    rel = save_uploaded_image(
        raw_bytes=raw_bytes,
        content_type="image/jpeg",
        study_id=1,
        visit_id=1,
        max_image_edge=2048,
    )
    assert resolve_image_path(rel).exists()
    delete_image_file(rel)
    assert not resolve_image_path(rel).exists()
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.\.venv\Scripts\python.exe -m pytest backend\tests\test_image_store.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'app.services.image_store'`.

- [ ] **Step 3: Implement `backend/app/services/image_store.py`**

Create `backend/app/services/image_store.py`:

```python
import base64
from io import BytesIO
from pathlib import Path
import shutil
import uuid

from PIL import Image, ImageOps, UnidentifiedImageError

from app.config import ALLOWED_IMAGE_MIMES, MAX_UPLOAD_BYTES, get_settings_paths


class ImageValidationError(ValueError):
    pass


def save_uploaded_image(
    *,
    raw_bytes: bytes,
    content_type: str,
    study_id: int,
    visit_id: int,
    max_image_edge: int = 2048,
) -> str:
    mime = (content_type or "").split(";")[0].strip().lower()
    if mime not in ALLOWED_IMAGE_MIMES:
        raise ImageValidationError("仅支持 JPG、PNG、WebP 格式图片")

    if not raw_bytes:
        raise ImageValidationError("上传的图片文件为空")
    if len(raw_bytes) > MAX_UPLOAD_BYTES:
        raise ImageValidationError("单张图片大小不能超过 20 MB")

    try:
        with Image.open(BytesIO(raw_bytes)) as img:
            transposed = ImageOps.exif_transpose(img)
            if transposed.mode not in ("RGB", "L"):
                transposed = transposed.convert("RGB")
            elif transposed.mode == "L":
                transposed = transposed.convert("RGB")

            edge_limit = max(256, min(4096, int(max_image_edge)))
            width, height = transposed.size
            if max(width, height) > edge_limit:
                transposed.thumbnail((edge_limit, edge_limit), Image.Resampling.LANCZOS)

            paths = get_settings_paths()
            rel_dir = Path(str(study_id)) / str(visit_id)
            target_dir = paths.uploads_dir / rel_dir
            target_dir.mkdir(parents=True, exist_ok=True)

            filename = f"{uuid.uuid4().hex}.jpg"
            target_file = target_dir / filename
            transposed.save(target_file, format="JPEG", quality=88, optimize=True)
            return (rel_dir / filename).as_posix()
    except UnidentifiedImageError as exc:
        raise ImageValidationError("无法解析图片内容，请确认文件未损坏") from exc


def resolve_image_path(relative_path: str) -> Path:
    paths = get_settings_paths()
    uploads_root = paths.uploads_dir.resolve()
    candidate = (uploads_root / relative_path).resolve()
    try:
        candidate.relative_to(uploads_root)
    except ValueError as exc:
        raise ImageValidationError("非法图片路径") from exc
    return candidate


def image_file_to_data_url(relative_path: str) -> str:
    abs_path = resolve_image_path(relative_path)
    raw = abs_path.read_bytes()
    b64 = base64.b64encode(raw).decode("ascii")
    return f"data:image/jpeg;base64,{b64}"


def delete_image_file(relative_path: str) -> None:
    try:
        abs_path = resolve_image_path(relative_path)
    except ImageValidationError:
        return
    if abs_path.is_file():
        abs_path.unlink()


def delete_study_uploads(study_id: int) -> None:
    paths = get_settings_paths()
    target = (paths.uploads_dir / str(study_id)).resolve()
    if target.is_dir():
        shutil.rmtree(target, ignore_errors=True)


def delete_visit_uploads(study_id: int, visit_id: int) -> None:
    paths = get_settings_paths()
    target = (paths.uploads_dir / str(study_id) / str(visit_id)).resolve()
    if target.is_dir():
        shutil.rmtree(target, ignore_errors=True)
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `.\.venv\Scripts\python.exe -m pytest backend\tests\test_image_store.py -v`
Expected: `3 passed`.

- [ ] **Step 5: Commit Task 3**

```powershell
git add backend\app\services\image_store.py backend\tests\test_image_store.py
git commit -m "feat(backend): add EXIF-safe image preprocessing and secure file store"
```

---

### Task 4: OpenAI-Compatible Multimodal AI Extractor

**Files:**
- Create: `backend/app/services/ai_extractor.py`
- Create: `backend/tests/test_ai_extractor.py`

- [ ] **Step 1: Write failing tests covering prompt generation, JSON parsing, error classification, and connection testing**

Create `backend/tests/test_ai_extractor.py`:

```python
import json
import httpx
import pytest


SAMPLE_FIELDS = [
    {"field_key": "age", "label": "年龄", "field_type": "number", "unit": "岁", "options": "[]", "ai_hint": ""},
    {"field_key": "alt", "label": "谷丙转氨酶", "field_type": "number", "unit": "U/L", "options": "[]", "ai_hint": "ALT"},
    {"field_key": "visit_date", "label": "检查日期", "field_type": "date", "unit": "", "options": "[]", "ai_hint": ""},
]


def test_parse_ai_json_response_handles_fences_and_flat_dict():
    from app.services.ai_extractor import parse_ai_json_response

    fenced = """这是提取结果：
```json
{
  "fields": [
    {"field_key": "alt", "value": "45.2 U/L", "confidence": "high", "evidence": "ALT 45.2 U/L"},
    {"field_key": "age", "value": null, "confidence": "low", "evidence": ""}
  ]
}
```"""
    parsed = parse_ai_json_response(fenced)
    assert len(parsed) == 2
    assert parsed[0]["field_key"] == "alt"
    assert parsed[0]["value"] == "45.2 U/L"

    flat = '{"alt": "38", "visit_date": "2026年5月6日"}'
    parsed_flat = parse_ai_json_response(flat)
    assert {item["field_key"]: item["value"] for item in parsed_flat} == {
        "alt": "38",
        "visit_date": "2026年5月6日",
    }


def test_extract_from_image_success_via_mock_transport():
    from app.services.ai_extractor import extract_from_image

    captured = {}

    def handler(request: httpx.Request) -> httpx.Response:
        captured["url"] = str(request.url)
        captured["auth"] = request.headers.get("Authorization")
        captured["body"] = json.loads(request.content.decode("utf-8"))
        return httpx.Response(
            200,
            json={
                "choices": [
                    {
                        "message": {
                            "content": json.dumps(
                                {
                                    "fields": [
                                        {
                                            "field_key": "alt",
                                            "value": "45.2",
                                            "confidence": "high",
                                            "evidence": "ALT: 45.2 U/L",
                                        }
                                    ]
                                },
                                ensure_ascii=False,
                            )
                        }
                    }
                ]
            },
        )

    transport = httpx.MockTransport(handler)
    raw, items = extract_from_image(
        base_url="https://api.example.com/v1/",
        api_key="sk-test-123",
        model_name="qwen-vl-max",
        fields=SAMPLE_FIELDS,
        data_url="data:image/jpeg;base64,AAAA",
        transport=transport,
    )
    assert captured["url"] == "https://api.example.com/v1/chat/completions"
    assert captured["auth"] == "Bearer sk-test-123"
    assert captured["body"]["model"] == "qwen-vl-max"
    assert "严禁推测" in captured["body"]["messages"][0]["content"]
    assert len(items) == 1
    assert items[0]["field_key"] == "alt"
    assert "45.2" in raw


@pytest.mark.parametrize(
    "status_code,resp_json,expected_http,keyword",
    [
        (401, {"error": {"message": "invalid api key"}}, 502, "密钥"),
        (429, {"error": {"message": "rate limit"}}, 502, "限流"),
        (400, {"error": {"message": "model does not support image_url"}}, 400, "视觉"),
        (200, {"choices": [{"message": {"content": "这里不是JSON内容"}}]}, 502, "JSON"),
    ],
)
def test_extract_from_image_error_classification(status_code, resp_json, expected_http, keyword):
    from app.services.ai_extractor import extract_from_image, AIExtractionError

    def handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(status_code, json=resp_json)

    with pytest.raises(AIExtractionError) as exc_info:
        extract_from_image(
            base_url="https://api.example.com/v1",
            api_key="sk-test",
            model_name="gpt-4o",
            fields=SAMPLE_FIELDS,
            data_url="data:image/jpeg;base64,AAAA",
            transport=httpx.MockTransport(handler),
        )
    assert exc_info.value.http_status == expected_http
    assert keyword in exc_info.value.user_message


def test_extract_from_image_timeout_and_test_connection():
    from app.services.ai_extractor import extract_from_image, test_ai_connection, AIExtractionError

    def timeout_handler(request: httpx.Request) -> httpx.Response:
        raise httpx.ReadTimeout("timed out", request=request)

    with pytest.raises(AIExtractionError) as exc_info:
        extract_from_image(
            base_url="https://api.example.com/v1",
            api_key="sk-test",
            model_name="gpt-4o",
            fields=SAMPLE_FIELDS,
            data_url="data:image/jpeg;base64,AAAA",
            transport=httpx.MockTransport(timeout_handler),
        )
    assert exc_info.value.http_status == 504

    def ok_handler(_request: httpx.Request) -> httpx.Response:
        return httpx.Response(200, json={"choices": [{"message": {"content": "OK"}}]})

    result = test_ai_connection(
        base_url="http://127.0.0.1:11434/v1",
        api_key="",
        model_name="qwen2.5vl",
        transport=httpx.MockTransport(ok_handler),
    )
    assert result["ok"] is True
    assert result["latency_ms"] >= 0
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.\.venv\Scripts\python.exe -m pytest backend\tests\test_ai_extractor.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'app.services.ai_extractor'`.

- [ ] **Step 3: Implement `backend/app/services/ai_extractor.py`**

Create `backend/app/services/ai_extractor.py`:

```python
import json
import re
import time
from typing import Any

import httpx

from app.config import DEFAULT_AI_TIMEOUT_SECONDS


class AIExtractionError(Exception):
    def __init__(self, user_message: str, http_status: int = 502, raw_response: str = ""):
        super().__init__(user_message)
        self.user_message = user_message
        self.http_status = http_status
        self.raw_response = raw_response


SYSTEM_PROMPT = """你是一位严谨的临床科研数据录入助手。请根据用户提供的医学病历、检验单或检查报告图片，按指定字段清单提取结构化信息。

必须严格遵守以下规则：
1. 只提取图片中清晰可见的内容；未出现、被黑色遮挡打码、或模糊无法辨认的字段，必须省略或设 value 为 null。
2. 严禁推测、补充未写出的结论，严禁编造正常参考值。
3. 只能输出合法 JSON 对象，不要包含额外解释。输出格式如下：
{
  "fields": [
    {
      "field_key": "字段英文键名",
      "value": "提取到的值（多选用字符串数组）",
      "confidence": "high | medium | low",
      "evidence": "图片中对应的原始文字片段"
    }
  ]
}"""


def build_user_prompt(fields: list[dict[str, Any]]) -> str:
    schema_lines = []
    for f in fields:
        opts = f.get("options", "[]")
        if isinstance(opts, str):
            try:
                opts = json.loads(opts)
            except json.JSONDecodeError:
                opts = []
        schema_lines.append(
            {
                "field_key": f["field_key"],
                "label": f["label"],
                "type": f["field_type"],
                "unit": f.get("unit", ""),
                "options": opts,
                "hint": f.get("ai_hint", ""),
            }
        )
    return (
        "请从图片中提取以下 eCRF 字段（仅提取图片中明确存在的内容）：\n"
        + json.dumps(schema_lines, ensure_ascii=False, indent=2)
    )


def _strip_json_fences(text: str) -> str:
    cleaned = text.strip()
    fence_match = re.search(r"```(?:json)?\s*([\s\S]*?)```", cleaned, flags=re.IGNORECASE)
    if fence_match:
        return fence_match.group(1).strip()
    start = cleaned.find("{")
    end = cleaned.rfind("}")
    if start != -1 and end > start:
        return cleaned[start : end + 1]
    return cleaned


def parse_ai_json_response(raw_text: str) -> list[dict[str, Any]]:
    candidate = _strip_json_fences(raw_text)
    try:
        data = json.loads(candidate)
    except json.JSONDecodeError as exc:
        raise AIExtractionError(
            "AI 返回内容不是合法 JSON，请查看原始响应或更换支持结构化输出的视觉模型",
            http_status=502,
            raw_response=raw_text[:2000],
        ) from exc

    if isinstance(data, dict) and isinstance(data.get("fields"), list):
        items = []
        for item in data["fields"]:
            if isinstance(item, dict) and item.get("field_key"):
                items.append(
                    {
                        "field_key": str(item["field_key"]).strip(),
                        "value": item.get("value"),
                        "confidence": item.get("confidence", "medium"),
                        "evidence": item.get("evidence", ""),
                    }
                )
        return items

    if isinstance(data, dict):
        return [
            {
                "field_key": str(k).strip(),
                "value": v,
                "confidence": "medium",
                "evidence": "",
            }
            for k, v in data.items()
            if k != "fields"
        ]

    raise AIExtractionError(
        "AI 返回的 JSON 结构不符合字段列表格式",
        http_status=502,
        raw_response=raw_text[:2000],
    )


def _chat_completions_url(base_url: str) -> str:
    clean = (base_url or "").strip().rstrip("/")
    if not clean:
        raise AIExtractionError("请先在设置页配置 AI Base URL", http_status=400)
    if clean.endswith("/chat/completions"):
        return clean
    return f"{clean}/chat/completions"


def _build_headers(api_key: str) -> dict[str, str]:
    headers = {"Content-Type": "application/json"}
    if api_key.strip():
        headers["Authorization"] = f"Bearer {api_key.strip()}"
    return headers


def _classify_http_error(resp: httpx.Response) -> AIExtractionError:
    body_text = resp.text[:800]
    lower = body_text.lower()
    if resp.status_code in (401, 403):
        return AIExtractionError("AI 接口鉴权失败，请检查 API Key 是否有效或权限不足", 502, body_text)
    if resp.status_code == 429:
        return AIExtractionError("AI 接口请求限流（429），请稍后重试", 502, body_text)
    if resp.status_code == 400 and any(
        kw in lower for kw in ("image", "vision", "multimodal", "image_url", "content")
    ):
        return AIExtractionError(
            "当前配置的模型不支持视觉图片输入，请改用 qwen-vl-max、gpt-4o 或 gemini-2.5-flash 等多模态模型",
            400,
            body_text,
        )
    return AIExtractionError(f"AI 接口返回错误（HTTP {resp.status_code}）：{body_text[:200]}", 502, body_text)


def extract_from_image(
    *,
    base_url: str,
    api_key: str,
    model_name: str,
    fields: list[dict[str, Any]],
    data_url: str,
    timeout_seconds: float = DEFAULT_AI_TIMEOUT_SECONDS,
    transport: httpx.BaseTransport | None = None,
) -> tuple[str, list[dict[str, Any]]]:
    url = _chat_completions_url(base_url)
    if not (model_name or "").strip():
        raise AIExtractionError("请先在设置页配置模型名称（如 qwen-vl-max / gpt-4o）", http_status=400)

    payload = {
        "model": model_name.strip(),
        "temperature": 0.1,
        "messages": [
            {"role": "system", "content": SYSTEM_PROMPT},
            {
                "role": "user",
                "content": [
                    {"type": "text", "text": build_user_prompt(fields)},
                    {"type": "image_url", "image_url": {"url": data_url}},
                ],
            },
        ],
    }

    try:
        with httpx.Client(timeout=timeout_seconds, transport=transport) as client:
            resp = client.post(url, headers=_build_headers(api_key), json=payload)
    except httpx.TimeoutException as exc:
        raise AIExtractionError("AI 请求超时（90秒），请稍后重试或适当调小图片尺寸", 504) from exc
    except httpx.HTTPError as exc:
        raise AIExtractionError(f"无法连接 AI 接口：{exc}", 502) from exc

    if resp.status_code >= 400:
        raise _classify_http_error(resp)

    try:
        body = resp.json()
        content = body["choices"][0]["message"]["content"]
        if isinstance(content, list):
            content = "\n".join(
                part.get("text", "") for part in content if isinstance(part, dict)
            )
        raw_text = str(content or "")
    except (ValueError, KeyError, IndexError, TypeError) as exc:
        raise AIExtractionError("AI 响应格式异常，缺少有效内容字段", 502, resp.text[:1000]) from exc

    return raw_text, parse_ai_json_response(raw_text)


def test_ai_connection(
    *,
    base_url: str,
    api_key: str,
    model_name: str,
    transport: httpx.BaseTransport | None = None,
) -> dict[str, Any]:
    url = _chat_completions_url(base_url)
    if not (model_name or "").strip():
        raise AIExtractionError("请填写模型名称后再测试连接", http_status=400)

    payload = {
        "model": model_name.strip(),
        "max_tokens": 16,
        "messages": [{"role": "user", "content": "请回复 OK"}],
    }
    started = time.perf_counter()
    try:
        with httpx.Client(timeout=20.0, transport=transport) as client:
            resp = client.post(url, headers=_build_headers(api_key), json=payload)
    except httpx.TimeoutException as exc:
        raise AIExtractionError("连接测试超时，请检查接口地址与网络连通性", 504) from exc
    except httpx.HTTPError as exc:
        raise AIExtractionError(f"网络请求失败：{exc}", 502) from exc

    if resp.status_code >= 400:
        raise _classify_http_error(resp)

    latency_ms = int((time.perf_counter() - started) * 1000)
    return {"ok": True, "latency_ms": latency_ms, "message": f"连接成功（耗时 {latency_ms} ms）"}
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `.\.venv\Scripts\python.exe -m pytest backend\tests\test_ai_extractor.py -v`
Expected: `7 passed`.

- [ ] **Step 5: Commit Task 4**

```powershell
git add backend\app\services\ai_extractor.py backend\tests\test_ai_extractor.py
git commit -m "feat(backend): add OpenAI-compatible multimodal AI extractor and parser"
```

---

### Task 5: Wide/Long Excel (with Data Dictionary) & CSV Exporter

**Files:**
- Create: `backend/app/services/exporter.py`
- Create: `backend/tests/test_exporter.py`

- [ ] **Step 1: Write failing tests for wide/long `.xlsx` (2 sheets) and UTF-8-SIG `.csv`**

Create `backend/tests/test_exporter.py`:

```python
from io import BytesIO
from openpyxl import load_workbook


def _seed_export_fixture(conn):
    study_id = conn.execute(
        "INSERT INTO studies (name, visit_template) VALUES (?, ?)",
        ("肝胆随访", '["基线", "术后1月"]'),
    ).lastrowid
    f_age = conn.execute(
        "INSERT INTO crf_fields (study_id, section, field_key, label, field_type, unit, sort_order) "
        "VALUES (?, '基本信息', 'age', '年龄', 'number', '岁', 1)",
        (study_id,),
    ).lastrowid
    f_alt = conn.execute(
        "INSERT INTO crf_fields (study_id, section, field_key, label, field_type, unit, sort_order) "
        "VALUES (?, '肝功', 'alt', '谷丙转氨酶', 'number', 'U/L', 2)",
        (study_id,),
    ).lastrowid
    f_tags = conn.execute(
        "INSERT INTO crf_fields (study_id, section, field_key, label, field_type, options, sort_order) "
        "VALUES (?, '既往史', 'comorb', '合并症', 'multiselect', '[\"高血压\",\"糖尿病\"]', 3)",
        (study_id,),
    ).lastrowid

    p1 = conn.execute(
        "INSERT INTO patients (study_id, case_code, note, enrolled_at) VALUES (?, 'CASE-001', '男60', '2026-12-01')",
        (study_id,),
    ).lastrowid
    v1_base = conn.execute(
        "INSERT INTO visits (patient_id, visit_name, visit_date, sort_order, status) "
        "VALUES (?, '基线', '2026-12-01', 0, 'verified')",
        (p1,),
    ).lastrowid
    v1_m1 = conn.execute(
        "INSERT INTO visits (patient_id, visit_name, visit_date, sort_order, status) "
        "VALUES (?, '术后1月', '2027-01-01', 1, 'pending_review')",
        (p1,),
    ).lastrowid

    conn.execute(
        "INSERT INTO field_values (visit_id, field_id, value) VALUES (?, ?, '60')",
        (v1_base, f_age),
    )
    conn.execute(
        "INSERT INTO field_values (visit_id, field_id, value) VALUES (?, ?, '85')",
        (v1_base, f_alt),
    )
    conn.execute(
        "INSERT INTO field_values (visit_id, field_id, value) VALUES (?, ?, '[\"高血压\",\"糖尿病\"]')",
        (v1_base, f_tags),
    )
    conn.execute(
        "INSERT INTO field_values (visit_id, field_id, value) VALUES (?, ?, '32')",
        (v1_m1, f_alt),
    )
    conn.commit()
    return study_id


def test_export_wide_xlsx_has_two_sheets_and_expanded_visit_columns(temp_data_dir):
    from app.db import init_db, get_connection
    from app.services.exporter import export_study_data

    init_db()
    with get_connection() as conn:
        study_id = _seed_export_fixture(conn)
        content, filename, media_type = export_study_data(
            conn, study_id=study_id, fmt="xlsx", layout="wide", status="all"
        )

    assert filename.endswith(".xlsx")
    assert "spreadsheetml" in media_type
    wb = load_workbook(BytesIO(content))
    assert wb.sheetnames == ["病例数据", "数据字典"]

    ws = wb["病例数据"]
    headers = [cell.value for cell in ws[1]]
    assert headers[:3] == ["研究编号", "备注", "入组日期"]
    assert "基线_谷丙转氨酶(U/L)" in headers
    assert "术后1月_谷丙转氨酶(U/L)" in headers

    row1 = [cell.value for cell in ws[2]]
    assert row1[0] == "CASE-001"
    assert row1[headers.index("基线_谷丙转氨酶(U/L)")] == "85"
    assert row1[headers.index("术后1月_谷丙转氨酶(U/L)")] == "32"
    assert row1[headers.index("基线_合并症")] == "高血压; 糖尿病"

    dict_ws = wb["数据字典"]
    dict_headers = [cell.value for cell in dict_ws[1]]
    assert dict_headers == ["分区", "字段键名", "显示名称", "类型", "单位", "可选项", "AI提取说明"]
    assert dict_ws.max_row == 4


def test_export_long_csv_and_status_filter(temp_data_dir):
    from app.db import init_db, get_connection
    from app.services.exporter import export_study_data

    init_db()
    with get_connection() as conn:
        study_id = _seed_export_fixture(conn)
        csv_bytes, filename, media_type = export_study_data(
            conn, study_id=study_id, fmt="csv", layout="long", status="verified"
        )

    assert filename.endswith(".csv")
    assert "text/csv" in media_type
    assert csv_bytes.startswith(b"\xef\xbb\xbf")
    lines = csv_bytes.decode("utf-8-sig").strip().splitlines()
    assert len(lines) == 2  # header + 1 verified visit
    assert "基线" in lines[1]
    assert "术后1月" not in lines[1]
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.\.venv\Scripts\python.exe -m pytest backend\tests\test_exporter.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'app.services.exporter'`.

- [ ] **Step 3: Implement `backend/app/services/exporter.py`**

Create `backend/app/services/exporter.py`:

```python
import csv
from io import BytesIO, StringIO
import json
import sqlite3
from typing import Any

from openpyxl import Workbook
from openpyxl.styles import Font, PatternFill

STATUS_LABELS = {
    "pending_extract": "待提取",
    "pending_review": "待核对",
    "verified": "已核对",
}


def _format_cell_value(field_type: str, raw_val: str) -> str:
    if not raw_val:
        return ""
    if field_type == "multiselect":
        try:
            items = json.loads(raw_val)
            if isinstance(items, list):
                return "; ".join(str(x) for x in items)
        except json.JSONDecodeError:
            pass
    return raw_val


def _field_header(label: str, unit: str, prefix: str = "") -> str:
    base = f"{label}({unit})" if unit else label
    return f"{prefix}_{base}" if prefix else base


def _load_study_export_rows(
    conn: sqlite3.Connection, *, study_id: int, status: str
) -> tuple[sqlite3.Row, list[sqlite3.Row], list[sqlite3.Row], list[sqlite3.Row], dict[tuple[int, int], str]]:
    study = conn.execute("SELECT * FROM studies WHERE id = ?", (study_id,)).fetchone()
    if not study:
        raise ValueError(f"Study {study_id} not found")

    fields = conn.execute(
        """
        SELECT * FROM crf_fields
        WHERE study_id = ? AND is_active = 1
        ORDER BY sort_order ASC, id ASC
        """,
        (study_id,),
    ).fetchall()

    patients = conn.execute(
        "SELECT * FROM patients WHERE study_id = ? ORDER BY case_code ASC, id ASC",
        (study_id,),
    ).fetchall()

    visit_sql = """
        SELECT v.*
        FROM visits v
        JOIN patients p ON p.id = v.patient_id
        WHERE p.study_id = ?
    """
    params: list[Any] = [study_id]
    if status != "all":
        visit_sql += " AND v.status = ?"
        params.append(status)
    visit_sql += " ORDER BY v.patient_id ASC, v.sort_order ASC, v.id ASC"
    visits = conn.execute(visit_sql, params).fetchall()

    visit_ids = [v["id"] for v in visits]
    value_map: dict[tuple[int, int], str] = {}
    if visit_ids:
        placeholders = ",".join("?" for _ in visit_ids)
        rows = conn.execute(
            f"SELECT visit_id, field_id, value FROM field_values WHERE visit_id IN ({placeholders})",
            visit_ids,
        ).fetchall()
        for r in rows:
            value_map[(r["visit_id"], r["field_id"])] = r["value"]

    return study, fields, patients, visits, value_map


def _build_tabular(
    conn: sqlite3.Connection, *, study_id: int, layout: str, status: str
) -> tuple[str, list[str], list[list[str]], list[sqlite3.Row]]:
    study, fields, patients, visits, value_map = _load_study_export_rows(
        conn, study_id=study_id, status=status
    )

    if layout == "long":
        patient_by_id = {p["id"]: p for p in patients}
        headers = ["研究编号", "备注", "入组日期", "访视节点", "访视日期", "核对状态"] + [
            _field_header(f["label"], f["unit"]) for f in fields
        ]
        rows: list[list[str]] = []
        for v in visits:
            p = patient_by_id[v["patient_id"]]
            row = [
                p["case_code"],
                p["note"],
                p["enrolled_at"],
                v["visit_name"],
                v["visit_date"],
                STATUS_LABELS.get(v["status"], v["status"]),
            ]
            for f in fields:
                raw = value_map.get((v["id"], f["id"]), "")
                row.append(_format_cell_value(f["field_type"], raw))
            rows.append(row)
        return study["name"], headers, rows, fields

    if layout == "wide":
        try:
            template_visits = json.loads(study["visit_template"])
            if not isinstance(template_visits, list):
                template_visits = []
        except json.JSONDecodeError:
            template_visits = []

        visit_names: list[str] = [str(v) for v in template_visits]
        for v in visits:
            if v["visit_name"] not in visit_names:
                visit_names.append(v["visit_name"])
        if not visit_names:
            visit_names = ["基线"]

        visits_by_patient: dict[int, dict[str, sqlite3.Row]] = {}
        for v in visits:
            visits_by_patient.setdefault(v["patient_id"], {}).setdefault(v["visit_name"], v)

        headers = ["研究编号", "备注", "入组日期"]
        for v_name in visit_names:
            headers.append(f"{v_name}_访视日期")
            for f in fields:
                headers.append(_field_header(f["label"], f["unit"], prefix=v_name))

        rows = []
        for p in patients:
            p_visits = visits_by_patient.get(p["id"], {})
            if status != "all" and not p_visits:
                continue
            row = [p["case_code"], p["note"], p["enrolled_at"]]
            for v_name in visit_names:
                v = p_visits.get(v_name)
                row.append(v["visit_date"] if v else "")
                for f in fields:
                    raw = value_map.get((v["id"], f["id"]), "") if v else ""
                    row.append(_format_cell_value(f["field_type"], raw))
            rows.append(row)
        return study["name"], headers, rows, fields

    raise ValueError(f"Unsupported layout: {layout}")


def export_study_data(
    conn: sqlite3.Connection,
    *,
    study_id: int,
    fmt: str = "xlsx",
    layout: str = "wide",
    status: str = "all",
) -> tuple[bytes, str, str]:
    study_name, headers, rows, fields = _build_tabular(
        conn, study_id=study_id, layout=layout, status=status
    )
    safe_name = "".join(ch if ch.isalnum() or ch in ("-", "_") else "_" for ch in study_name).strip("_") or f"study_{study_id}"
    base_filename = f"{safe_name}_{layout}"

    if fmt == "csv":
        sio = StringIO()
        writer = csv.writer(sio)
        writer.writerow(headers)
        writer.writerows(rows)
        return sio.getvalue().encode("utf-8-sig"), f"{base_filename}.csv", "text/csv; charset=utf-8"

    if fmt == "xlsx":
        wb = Workbook()
        ws = wb.active
        ws.title = "病例数据"
        ws.append(headers)
        header_fill = PatternFill(start_color="E2E8F0", end_color="E2E8F0", fill_type="solid")
        header_font = Font(bold=True)
        for cell in ws[1]:
            cell.fill = header_fill
            cell.font = header_font
        for r in rows:
            ws.append(r)

        dict_ws = wb.create_sheet(title="数据字典")
        dict_headers = ["分区", "字段键名", "显示名称", "类型", "单位", "可选项", "AI提取说明"]
        dict_ws.append(dict_headers)
        for cell in dict_ws[1]:
            cell.fill = header_fill
            cell.font = header_font
        for f in fields:
            try:
                opts = ", ".join(json.loads(f["options"]))
            except json.JSONDecodeError:
                opts = f["options"]
            dict_ws.append(
                [
                    f["section"],
                    f["field_key"],
                    f["label"],
                    f["field_type"],
                    f["unit"],
                    opts,
                    f["ai_hint"],
                ]
            )

        out = BytesIO()
        wb.save(out)
        return (
            out.getvalue(),
            f"{base_filename}.xlsx",
            "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
        )

    raise ValueError(f"Unsupported format: {fmt}")
```

- [ ] **Step 4: Run tests to verify they pass**

Run: `.\.venv\Scripts\python.exe -m pytest backend\tests\test_exporter.py -v`
Expected: `2 passed`.

- [ ] **Step 5: Commit Task 5**

```powershell
git add backend\app\services\exporter.py backend\tests\test_exporter.py
git commit -m "feat(backend): add wide/long Excel (with dictionary) and CSV exporter"
```

---

### Task 6: FastAPI Application, Presets, Auth & All REST Routers

**Files:**
- Create: `backend/app/presets.py`
- Create: `backend/app/schemas.py`
- Create: `backend/app/auth.py`
- Create: `backend/app/routers/__init__.py`
- Create: `backend/app/routers/system.py`
- Create: `backend/app/routers/studies.py`
- Create: `backend/app/routers/patients.py`
- Create: `backend/app/routers/images.py`
- Create: `backend/app/routers/extract.py`
- Create: `backend/app/routers/export.py`
- Create: `backend/app/main.py`
- Create: `backend/tests/test_api_flow.py`

- [ ] **Step 1: Write failing end-to-end API integration tests**

Create `backend/tests/test_api_flow.py`:

```python
from io import BytesIO
from fastapi.testclient import TestClient
from PIL import Image


def _sample_jpeg_bytes(color=(10, 80, 150)) -> bytes:
    buf = BytesIO()
    Image.new("RGB", (600, 400), color=color).save(buf, format="JPEG")
    return buf.getvalue()


def test_full_study_patient_visit_image_conflict_and_export_flow(temp_data_dir):
    from app.main import create_app

    app = create_app()
    with TestClient(app) as client:
        # 1. Health & presets
        health = client.get("/api/health").json()
        assert health["ok"] is True
        assert health["passcode_required"] is False

        presets = client.get("/api/templates/presets").json()
        assert any(p["id"] == "general_inpatient" for p in presets)

        # 2. Create study with general_inpatient preset
        study = client.post(
            "/api/studies",
            json={
                "name": "测试队列",
                "description": "自动化测试",
                "visit_template": ["基线", "术后1月"],
                "preset_id": "general_inpatient",
            },
        ).json()
        study_id = study["id"]
        assert len(study["fields"]) >= 15

        # 3. Soft delete & restore a field
        first_field_id = study["fields"][0]["id"]
        r_del = client.patch(f"/api/fields/{first_field_id}", json={"is_active": False})
        assert r_del.status_code == 200
        active_fields = client.get(f"/api/studies/{study_id}/fields").json()
        assert all(f["id"] != first_field_id for f in active_fields)
        all_fields = client.get(f"/api/studies/{study_id}/fields?include_inactive=true").json()
        assert any(f["id"] == first_field_id and f["is_active"] is False for f in all_fields)
        client.patch(f"/api/fields/{first_field_id}", json={"is_active": True})

        # 4. Create patient -> auto-creates default visits from visit_template
        patient = client.post(
            f"/api/studies/{study_id}/patients",
            json={"case_code": "CASE-001", "note": "示例"},
        ).json()
        assert len(patient["visits"]) == 2
        visit_id = patient["visits"][0]["id"]
        assert patient["visits"][0]["visit_name"] == "基线"

        # 5. Upload 2 images
        up = client.post(
            f"/api/visits/{visit_id}/images",
            data={"is_redacted": "true"},
            files=[
                ("files", ("a.jpg", _sample_jpeg_bytes((20, 20, 20)), "image/jpeg")),
                ("files", ("b.jpg", _sample_jpeg_bytes((40, 40, 40)), "image/jpeg")),
            ],
        )
        assert up.status_code == 200
        images = up.json()
        assert len(images) == 2

        img_file = client.get(f"/api/images/{images[0]['id']}/file")
        assert img_file.status_code == 200
        assert img_file.headers["content-type"].startswith("image/jpeg")

        # 6. Save manual field value
        alt_field = next(f for f in active_fields if f["field_key"] == "alt")
        save_res = client.put(
            f"/api/visits/{visit_id}/values",
            json={"values": [{"field_id": alt_field["id"], "value": "42"}]},
        )
        assert save_res.status_code == 200

        # 7. Seed a conflict referencing image 2, test HTTP resolve, and test dangling conflict cleanup on delete
        from app.db import get_connection
        with get_connection() as conn:
            conn.execute(
                "UPDATE field_values SET conflict_value='99', conflict_image_id=? WHERE visit_id=? AND field_id=?",
                (images[1]["id"], visit_id, alt_field["id"]),
            )
            conn.commit()
        res_keep = client.post(
            f"/api/visits/{visit_id}/values/{alt_field['id']}/resolve",
            json={"action": "keep_current"},
        )
        assert res_keep.status_code == 200

        with get_connection() as conn:
            conn.execute(
                "UPDATE field_values SET conflict_value='88', conflict_image_id=? WHERE visit_id=? AND field_id=?",
                (images[1]["id"], visit_id, alt_field["id"]),
            )
            conn.commit()
        client.delete(f"/api/images/{images[1]['id']}")
        detail = client.get(f"/api/visits/{visit_id}").json()
        alt_val = detail["values"][str(alt_field["id"])]
        assert alt_val["conflict_value"] is None

        # 8. Export xlsx
        exp = client.get(f"/api/studies/{study_id}/export?format=xlsx&layout=wide&status=all")
        assert exp.status_code == 200
        assert "spreadsheetml" in exp.headers["content-type"]


def test_passcode_auth_and_api_key_masking(temp_data_dir):
    from app.main import create_app

    app = create_app()
    with TestClient(app) as client:
        # Configure API key and passcode
        res = client.put(
            "/api/settings",
            json={
                "ai_base_url": "https://api.example.com/v1",
                "ai_api_key": "sk-secret-987654",
                "ai_model_name": "qwen-vl-max",
                "access_passcode": "doc2026",
            },
        )
        assert res.status_code == 200
        assert res.json()["ai_api_key_masked"] == "sk-****7654"

        # Unauthenticated request now returns 401
        unauth = client.get("/api/studies")
        assert unauth.status_code == 401

        # Wrong passcode returns 401
        bad_login = client.post("/api/auth/login", json={"passcode": "wrong"})
        assert bad_login.status_code == 401

        # Correct passcode grants token and cookie
        good_login = client.post("/api/auth/login", json={"passcode": "doc2026"})
        assert good_login.status_code == 200
        token = good_login.json()["token"]
        authed = client.get("/api/studies", headers={"X-Access-Token": token})
        assert authed.status_code == 200
```

- [ ] **Step 2: Run test to verify it fails**

Run: `.\.venv\Scripts\python.exe -m pytest backend\tests\test_api_flow.py -v`
Expected: FAIL with `ModuleNotFoundError: No module named 'app.main'`.

- [ ] **Step 3: Create `backend/app/presets.py`, `backend/app/schemas.py`, and `backend/app/auth.py`**

Create `backend/app/presets.py`:

```python
from typing import Any

PRESET_TEMPLATES: list[dict[str, Any]] = [
    {
        "id": "blank",
        "name": "空白模板",
        "description": "仅创建空课题，按需求自由设计所有访视节点与采集字段。",
        "visit_template": ["基线"],
        "fields": [],
    },
    {
        "id": "general_inpatient",
        "name": "住院病例通用模板",
        "description": "含基本信息、血常规、肝肾功生化及出院/影像摘要（共18个常用科研字段）。",
        "visit_template": ["基线"],
        "fields": [
            {"section": "基本信息", "field_key": "gender", "label": "性别", "field_type": "select", "unit": "", "options": ["男", "女"], "ai_hint": "患者性别"},
            {"section": "基本信息", "field_key": "age", "label": "年龄", "field_type": "number", "unit": "岁", "options": [], "ai_hint": "年龄，只取数字"},
            {"section": "基本信息", "field_key": "admission_date", "label": "入院日期", "field_type": "date", "unit": "", "options": [], "ai_hint": "入院时间、收治日期"},
            {"section": "基本信息", "field_key": "discharge_date", "label": "出院日期", "field_type": "date", "unit": "", "options": [], "ai_hint": "出院时间"},
            {"section": "基本信息", "field_key": "primary_diagnosis", "label": "主要诊断", "field_type": "text", "unit": "", "options": [], "ai_hint": "出院诊断、初步诊断、主要诊断"},
            {"section": "基本信息", "field_key": "comorbidities", "label": "合并基础病", "field_type": "multiselect", "unit": "", "options": ["高血压", "糖尿病", "冠心病", "高脂血症", "慢性肾病"], "ai_hint": "既往史、伴随疾病"},
            {"section": "血常规", "field_key": "wbc", "label": "白细胞计数", "field_type": "number", "unit": "10^9/L", "options": [], "ai_hint": "WBC、白细胞"},
            {"section": "血常规", "field_key": "hb", "label": "血红蛋白", "field_type": "number", "unit": "g/L", "options": [], "ai_hint": "HGB、Hb、血红蛋白"},
            {"section": "血常规", "field_key": "plt", "label": "血小板计数", "field_type": "number", "unit": "10^9/L", "options": [], "ai_hint": "PLT、血小板"},
            {"section": "肝肾功生化", "field_key": "alt", "label": "谷丙转氨酶", "field_type": "number", "unit": "U/L", "options": [], "ai_hint": "ALT、丙氨酸氨基转移酶"},
            {"section": "肝肾功生化", "field_key": "ast", "label": "谷草转氨酶", "field_type": "number", "unit": "U/L", "options": [], "ai_hint": "AST、天门冬氨酸氨基转移酶"},
            {"section": "肝肾功生化", "field_key": "tbil", "label": "总胆红素", "field_type": "number", "unit": "μmol/L", "options": [], "ai_hint": "TBIL、TBil"},
            {"section": "肝肾功生化", "field_key": "alb", "label": "白蛋白", "field_type": "number", "unit": "g/L", "options": [], "ai_hint": "ALB、血清白蛋白"},
            {"section": "肝肾功生化", "field_key": "scr", "label": "血肌酐", "field_type": "number", "unit": "μmol/L", "options": [], "ai_hint": "Cr、SCr、肌酐"},
            {"section": "肝肾功生化", "field_key": "fbg", "label": "空腹血糖", "field_type": "number", "unit": "mmol/L", "options": [], "ai_hint": "GLU、FBG、葡萄糖"},
            {"section": "出院与影像摘要", "field_key": "imaging_summary", "label": "影像检查结论", "field_type": "textarea", "unit": "", "options": [], "ai_hint": "CT、MRI、超声检查提示或诊断意见"},
            {"section": "出院与影像摘要", "field_key": "treatment_plan", "label": "主要治疗/手术方案", "field_type": "textarea", "unit": "", "options": [], "ai_hint": "手术名称、核心用药、诊疗经过"},
            {"section": "出院与影像摘要", "field_key": "discharge_outcome", "label": "出院转归", "field_type": "select", "unit": "", "options": ["好转", "治愈", "未愈", "转院", "死亡"], "ai_hint": "出院情况、转归"},
        ],
    },
    {
        "id": "oncology_followup",
        "name": "肿瘤随访精简模板",
        "description": "面向肿瘤临床队列，含基线分期、病理、标志物与复发随访节点。",
        "visit_template": ["基线", "术后1月", "术后3月", "术后6月"],
        "fields": [
            {"section": "人口学与分期", "field_key": "gender", "label": "性别", "field_type": "select", "unit": "", "options": ["男", "女"], "ai_hint": ""},
            {"section": "人口学与分期", "field_key": "age", "label": "年龄", "field_type": "number", "unit": "岁", "options": [], "ai_hint": ""},
            {"section": "人口学与分期", "field_key": "tumor_site", "label": "原发部位", "field_type": "text", "unit": "", "options": [], "ai_hint": "原发肿瘤部位"},
            {"section": "人口学与分期", "field_key": "pathology_type", "label": "病理类型", "field_type": "text", "unit": "", "options": [], "ai_hint": "病理诊断、组织学类型"},
            {"section": "人口学与分期", "field_key": "tnm_stage", "label": "TNM分期", "field_type": "select", "unit": "", "options": ["I期", "II期", "III期", "IV期", "不详"], "ai_hint": "临床分期、病理分期"},
            {"section": "肿瘤标志物", "field_key": "cea", "label": "癌胚抗原(CEA)", "field_type": "number", "unit": "ng/mL", "options": [], "ai_hint": "CEA"},
            {"section": "肿瘤标志物", "field_key": "afp", "label": "甲胎蛋白(AFP)", "field_type": "number", "unit": "ng/mL", "options": [], "ai_hint": "AFP"},
            {"section": "肿瘤标志物", "field_key": "ca199", "label": "CA19-9", "field_type": "number", "unit": "U/mL", "options": [], "ai_hint": "CA199、糖类抗原19-9"},
            {"section": "治疗与结局", "field_key": "regimen", "label": "治疗方案", "field_type": "textarea", "unit": "", "options": [], "ai_hint": "手术、化疗、靶向或免疫治疗方案"},
            {"section": "治疗与结局", "field_key": "followup_status", "label": "随访状态", "field_type": "select", "unit": "", "options": ["无瘤生存", "带瘤生存", "局部复发", "远处转移", "死亡", "失访"], "ai_hint": "疗效评价、复发/转移情况"},
        ],
    },
]


def get_preset_by_id(preset_id: str) -> dict[str, Any] | None:
    for preset in PRESET_TEMPLATES:
        if preset["id"] == preset_id:
            return preset
    return None
```

Create `backend/app/schemas.py`:

```python
from typing import Any, Literal
from pydantic import BaseModel, Field

FieldType = Literal["text", "number", "date", "select", "multiselect", "textarea"]
VisitStatus = Literal["pending_extract", "pending_review", "verified"]


class LoginRequest(BaseModel):
    passcode: str


class SettingsUpdate(BaseModel):
    ai_base_url: str | None = None
    ai_api_key: str | None = None
    ai_model_name: str | None = None
    max_image_edge: int | None = Field(default=None, ge=256, le=4096)
    save_redacted_only: bool | None = None
    access_passcode: str | None = None


class TestAIRequest(BaseModel):
    ai_base_url: str | None = None
    ai_api_key: str | None = None
    ai_model_name: str | None = None


class StudyCreate(BaseModel):
    name: str = Field(min_length=1, max_length=120)
    description: str = ""
    visit_template: list[str] = Field(default_factory=lambda: ["基线"])
    preset_id: str | None = None


class StudyUpdate(BaseModel):
    name: str | None = Field(default=None, min_length=1, max_length=120)
    description: str | None = None
    visit_template: list[str] | None = None


class FieldCreate(BaseModel):
    section: str = "基本信息"
    field_key: str = Field(min_length=1, max_length=64)
    label: str = Field(min_length=1, max_length=120)
    field_type: FieldType = "text"
    unit: str = ""
    options: list[str] = Field(default_factory=list)
    ai_hint: str = ""
    sort_order: int | None = None


class FieldUpdate(BaseModel):
    section: str | None = None
    field_key: str | None = Field(default=None, min_length=1, max_length=64)
    label: str | None = Field(default=None, min_length=1, max_length=120)
    field_type: FieldType | None = None
    unit: str | None = None
    options: list[str] | None = None
    ai_hint: str | None = None
    sort_order: int | None = None
    is_active: bool | None = None


class FieldReorderRequest(BaseModel):
    field_ids: list[int]


class PatientCreate(BaseModel):
    case_code: str = Field(min_length=1, max_length=64)
    note: str = ""
    enrolled_at: str | None = None


class PatientUpdate(BaseModel):
    case_code: str | None = Field(default=None, min_length=1, max_length=64)
    note: str | None = None
    enrolled_at: str | None = None


class VisitCreate(BaseModel):
    visit_name: str = Field(min_length=1, max_length=64)
    visit_date: str | None = None


class VisitUpdate(BaseModel):
    visit_name: str | None = Field(default=None, min_length=1, max_length=64)
    visit_date: str | None = None
    status: VisitStatus | None = None


class ExtractRequest(BaseModel):
    image_ids: list[int] | None = None


class ValueUpdateItem(BaseModel):
    field_id: int
    value: Any = ""


class ValuesUpdateRequest(BaseModel):
    values: list[ValueUpdateItem]


class ConflictResolveRequest(BaseModel):
    action: Literal["accept_conflict", "keep_current"]
```

Create `backend/app/auth.py`:

```python
import hashlib
import hmac
import secrets
import sqlite3

from fastapi import Request
from fastapi.responses import JSONResponse

COOKIE_NAME = "casevault_token"


def mask_api_key(key: str) -> str:
    clean = (key or "").strip()
    if not clean:
        return ""
    if len(clean) <= 6:
        return "****"
    prefix = clean[:3] if len(clean) >= 8 else ""
    return f"{prefix}****{clean[-4:]}"


def is_masked_placeholder(value: str) -> bool:
    return "****" in (value or "")


def _get_or_create_secret(conn: sqlite3.Connection) -> str:
    row = conn.execute("SELECT value FROM app_settings WHERE key = '_auth_secret'").fetchone()
    if row and row["value"]:
        return row["value"]
    secret = secrets.token_hex(32)
    conn.execute(
        "INSERT OR REPLACE INTO app_settings (key, value) VALUES ('_auth_secret', ?)",
        (secret,),
    )
    conn.commit()
    return secret


def compute_access_token(conn: sqlite3.Connection, passcode: str) -> str:
    secret = _get_or_create_secret(conn)
    return hmac.new(secret.encode("utf-8"), passcode.encode("utf-8"), hashlib.sha256).hexdigest()


def verify_access_request(conn: sqlite3.Connection, request: Request) -> JSONResponse | None:
    row = conn.execute("SELECT value FROM app_settings WHERE key = 'access_passcode'").fetchone()
    passcode = (row["value"] if row else "").strip()
    if not passcode:
        return None

    expected = compute_access_token(conn, passcode)
    provided = request.headers.get("X-Access-Token") or request.cookies.get(COOKIE_NAME) or ""
    if not hmac.compare_digest(provided, expected):
        return JSONResponse(status_code=401, content={"detail": "需要访问口令验证"})
    return None
```

- [ ] **Step 4: Create all 6 router modules and `backend/app/main.py`**

Create `backend/app/routers/__init__.py` (empty).

Create `backend/app/routers/system.py`:

```python
import socket
from fastapi import APIRouter, HTTPException, Request, Response

from app.auth import COOKIE_NAME, compute_access_token, is_masked_placeholder, mask_api_key
from app.db import get_connection
from app.schemas import LoginRequest, SettingsUpdate, TestAIRequest
from app.services.ai_extractor import AIExtractionError, test_ai_connection

router = APIRouter(prefix="/api", tags=["system"])


def _read_settings_dict(conn) -> dict[str, str]:
    rows = conn.execute("SELECT key, value FROM app_settings").fetchall()
    return {r["key"]: r["value"] for r in rows}


def _format_settings_response(settings: dict[str, str]) -> dict:
    raw_key = settings.get("ai_api_key", "")
    return {
        "ai_base_url": settings.get("ai_base_url", ""),
        "ai_api_key_masked": mask_api_key(raw_key),
        "has_api_key": bool(raw_key.strip()),
        "ai_model_name": settings.get("ai_model_name", ""),
        "max_image_edge": int(settings.get("max_image_edge", "2048") or 2048),
        "save_redacted_only": settings.get("save_redacted_only", "true") == "true",
        "passcode_enabled": bool(settings.get("access_passcode", "").strip()),
    }


def _detect_lan_ipv4s() -> list[str]:
    ips: list[str] = []
    try:
        with socket.socket(socket.AF_INET, socket.SOCK_DGRAM) as s:
            s.connect(("8.8.8.8", 80))
            primary = s.getsockname()[0]
            if primary and not primary.startswith("127."):
                ips.append(primary)
    except OSError:
        pass
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            ip = info[4][0]
            if ip and not ip.startswith("127.") and ip not in ips:
                ips.append(ip)
    except OSError:
        pass
    return ips


@router.get("/health")
def health():
    with get_connection() as conn:
        settings = _read_settings_dict(conn)
        return {
            "ok": True,
            "passcode_required": bool(settings.get("access_passcode", "").strip()),
        }


@router.post("/auth/login")
def login(payload: LoginRequest, response: Response):
    with get_connection() as conn:
        settings = _read_settings_dict(conn)
        expected_passcode = settings.get("access_passcode", "").strip()
        if not expected_passcode:
            return {"ok": True, "token": ""}
        if payload.passcode != expected_passcode:
            raise HTTPException(status_code=401, detail="访问口令不正确")
        token = compute_access_token(conn, expected_passcode)
        response.set_cookie(COOKIE_NAME, token, httponly=True, samesite="lax")
        return {"ok": True, "token": token}


@router.get("/network-info")
def network_info(request: Request):
    port = request.url.port or (443 if request.url.scheme == "https" else 8000)
    scheme = request.url.scheme or "http"
    ips = _detect_lan_ipv4s()
    urls = [f"{scheme}://{ip}:{port}" for ip in ips]
    return {"port": port, "lan_ips": ips, "urls": urls, "local_url": f"{scheme}://127.0.0.1:{port}"}


@router.get("/settings")
def get_settings():
    with get_connection() as conn:
        return _format_settings_response(_read_settings_dict(conn))


@router.put("/settings")
def update_settings(payload: SettingsUpdate):
    with get_connection() as conn:
        updates: dict[str, str] = {}
        if payload.ai_base_url is not None:
            updates["ai_base_url"] = payload.ai_base_url.strip()
        if payload.ai_api_key is not None:
            val = payload.ai_api_key.strip()
            if val and not is_masked_placeholder(val):
                updates["ai_api_key"] = val
        if payload.ai_model_name is not None:
            updates["ai_model_name"] = payload.ai_model_name.strip()
        if payload.max_image_edge is not None:
            updates["max_image_edge"] = str(payload.max_image_edge)
        if payload.save_redacted_only is not None:
            updates["save_redacted_only"] = "true" if payload.save_redacted_only else "false"
        if payload.access_passcode is not None:
            updates["access_passcode"] = payload.access_passcode.strip()

        for k, v in updates.items():
            conn.execute(
                "INSERT OR REPLACE INTO app_settings (key, value, updated_at) VALUES (?, ?, datetime('now', 'localtime'))",
                (k, v),
            )
        conn.commit()
        return _format_settings_response(_read_settings_dict(conn))


@router.post("/settings/test-ai")
def test_ai(payload: TestAIRequest):
    with get_connection() as conn:
        saved = _read_settings_dict(conn)

    base_url = (payload.ai_base_url if payload.ai_base_url is not None else saved.get("ai_base_url", "")).strip()
    model_name = (payload.ai_model_name if payload.ai_model_name is not None else saved.get("ai_model_name", "")).strip()
    raw_key = payload.ai_api_key if payload.ai_api_key is not None else ""
    api_key = saved.get("ai_api_key", "") if (not raw_key.strip() or is_masked_placeholder(raw_key)) else raw_key.strip()

    try:
        return test_ai_connection(base_url=base_url, api_key=api_key, model_name=model_name)
    except AIExtractionError as exc:
        raise HTTPException(status_code=exc.http_status, detail=exc.user_message) from exc
```

Create `backend/app/routers/studies.py`:

```python
import json
import sqlite3
from fastapi import APIRouter, HTTPException

from app.db import get_connection
from app.presets import PRESET_TEMPLATES, get_preset_by_id
from app.schemas import FieldCreate, FieldReorderRequest, FieldUpdate, StudyCreate, StudyUpdate
from app.services.image_store import delete_study_uploads

router = APIRouter(prefix="/api", tags=["studies"])


def _row_to_field(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "study_id": row["study_id"],
        "section": row["section"],
        "field_key": row["field_key"],
        "label": row["label"],
        "field_type": row["field_type"],
        "unit": row["unit"],
        "options": json.loads(row["options"] or "[]"),
        "ai_hint": row["ai_hint"],
        "sort_order": row["sort_order"],
        "is_active": bool(row["is_active"]),
        "created_at": row["created_at"],
    }


def _row_to_study(row: sqlite3.Row, extra: dict | None = None) -> dict:
    data = {
        "id": row["id"],
        "name": row["name"],
        "description": row["description"],
        "visit_template": json.loads(row["visit_template"] or '["基线"]'),
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }
    if extra:
        data.update(extra)
    return data


@router.get("/templates/presets")
def list_presets():
    return [
        {
            "id": p["id"],
            "name": p["name"],
            "description": p["description"],
            "visit_template": p["visit_template"],
            "field_count": len(p["fields"]),
        }
        for p in PRESET_TEMPLATES
    ]


@router.get("/studies")
def list_studies():
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT s.*,
                (SELECT COUNT(*) FROM crf_fields f WHERE f.study_id = s.id AND f.is_active = 1) AS field_count,
                (SELECT COUNT(*) FROM patients p WHERE p.study_id = s.id) AS patient_count,
                (SELECT COUNT(*) FROM visits v JOIN patients p ON p.id = v.patient_id
                 WHERE p.study_id = s.id AND v.status != 'verified') AS pending_visit_count
            FROM studies s
            ORDER BY s.updated_at DESC, s.id DESC
            """
        ).fetchall()
        return [
            _row_to_study(
                r,
                {
                    "field_count": r["field_count"],
                    "patient_count": r["patient_count"],
                    "pending_visit_count": r["pending_visit_count"],
                },
            )
            for r in rows
        ]


@router.post("/studies")
def create_study(payload: StudyCreate):
    visit_tpl = [v.strip() for v in payload.visit_template if v.strip()]
    preset = get_preset_by_id(payload.preset_id) if payload.preset_id else None
    if not visit_tpl:
        visit_tpl = list(preset["visit_template"]) if preset else ["基线"]

    with get_connection() as conn:
        study_id = conn.execute(
            "INSERT INTO studies (name, description, visit_template) VALUES (?, ?, ?)",
            (payload.name.strip(), payload.description.strip(), json.dumps(visit_tpl, ensure_ascii=False)),
        ).lastrowid

        if preset:
            for idx, f in enumerate(preset["fields"], start=1):
                conn.execute(
                    """
                    INSERT INTO crf_fields (study_id, section, field_key, label, field_type, unit, options, ai_hint, sort_order)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        study_id,
                        f["section"],
                        f["field_key"],
                        f["label"],
                        f["field_type"],
                        f["unit"],
                        json.dumps(f["options"], ensure_ascii=False),
                        f["ai_hint"],
                        idx,
                    ),
                )
        conn.commit()
        study = conn.execute("SELECT * FROM studies WHERE id = ?", (study_id,)).fetchone()
        fields = conn.execute(
            "SELECT * FROM crf_fields WHERE study_id = ? AND is_active = 1 ORDER BY sort_order ASC, id ASC",
            (study_id,),
        ).fetchall()
        return _row_to_study(study, {"fields": [_row_to_field(f) for f in fields]})


@router.get("/studies/{study_id}")
def get_study(study_id: int):
    with get_connection() as conn:
        study = conn.execute("SELECT * FROM studies WHERE id = ?", (study_id,)).fetchone()
        if not study:
            raise HTTPException(status_code=404, detail="课题不存在")
        fields = conn.execute(
            "SELECT * FROM crf_fields WHERE study_id = ? AND is_active = 1 ORDER BY sort_order ASC, id ASC",
            (study_id,),
        ).fetchall()
        return _row_to_study(study, {"fields": [_row_to_field(f) for f in fields]})


@router.patch("/studies/{study_id}")
def update_study(study_id: int, payload: StudyUpdate):
    with get_connection() as conn:
        study = conn.execute("SELECT * FROM studies WHERE id = ?", (study_id,)).fetchone()
        if not study:
            raise HTTPException(status_code=404, detail="课题不存在")
        name = payload.name.strip() if payload.name is not None else study["name"]
        desc = payload.description.strip() if payload.description is not None else study["description"]
        if payload.visit_template is not None:
            tpl = [v.strip() for v in payload.visit_template if v.strip()] or ["基线"]
            tpl_json = json.dumps(tpl, ensure_ascii=False)
        else:
            tpl_json = study["visit_template"]

        conn.execute(
            "UPDATE studies SET name = ?, description = ?, visit_template = ?, updated_at = datetime('now', 'localtime') WHERE id = ?",
            (name, desc, tpl_json, study_id),
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM studies WHERE id = ?", (study_id,)).fetchone()
        return _row_to_study(updated)


@router.delete("/studies/{study_id}")
def delete_study(study_id: int):
    with get_connection() as conn:
        res = conn.execute("DELETE FROM studies WHERE id = ?", (study_id,))
        conn.commit()
        if res.rowcount == 0:
            raise HTTPException(status_code=404, detail="课题不存在")
    delete_study_uploads(study_id)
    return {"ok": True}


@router.get("/studies/{study_id}/fields")
def list_fields(study_id: int, include_inactive: bool = False):
    with get_connection() as conn:
        if not conn.execute("SELECT 1 FROM studies WHERE id = ?", (study_id,)).fetchone():
            raise HTTPException(status_code=404, detail="课题不存在")
        sql = "SELECT * FROM crf_fields WHERE study_id = ?"
        if not include_inactive:
            sql += " AND is_active = 1"
        sql += " ORDER BY sort_order ASC, id ASC"
        rows = conn.execute(sql, (study_id,)).fetchall()
        return [_row_to_field(r) for r in rows]


@router.post("/studies/{study_id}/fields")
def create_field(study_id: int, payload: FieldCreate):
    with get_connection() as conn:
        if not conn.execute("SELECT 1 FROM studies WHERE id = ?", (study_id,)).fetchone():
            raise HTTPException(status_code=404, detail="课题不存在")
        max_order = conn.execute(
            "SELECT COALESCE(MAX(sort_order), 0) FROM crf_fields WHERE study_id = ?", (study_id,)
        ).fetchone()[0]
        sort_order = payload.sort_order if payload.sort_order is not None else max_order + 1
        try:
            fid = conn.execute(
                """
                INSERT INTO crf_fields (study_id, section, field_key, label, field_type, unit, options, ai_hint, sort_order)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    study_id,
                    payload.section.strip() or "基本信息",
                    payload.field_key.strip(),
                    payload.label.strip(),
                    payload.field_type,
                    payload.unit.strip(),
                    json.dumps(payload.options, ensure_ascii=False),
                    payload.ai_hint.strip(),
                    sort_order,
                ),
            ).lastrowid
        except sqlite3.IntegrityError as exc:
            raise HTTPException(status_code=409, detail=f"字段键名 {payload.field_key} 已存在") from exc
        conn.commit()
        row = conn.execute("SELECT * FROM crf_fields WHERE id = ?", (fid,)).fetchone()
        return _row_to_field(row)


@router.patch("/fields/{field_id}")
def update_field(field_id: int, payload: FieldUpdate):
    with get_connection() as conn:
        row = conn.execute("SELECT * FROM crf_fields WHERE id = ?", (field_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="字段不存在")

        section = payload.section.strip() if payload.section is not None else row["section"]
        field_key = payload.field_key.strip() if payload.field_key is not None else row["field_key"]
        label = payload.label.strip() if payload.label is not None else row["label"]
        field_type = payload.field_type if payload.field_type is not None else row["field_type"]
        unit = payload.unit.strip() if payload.unit is not None else row["unit"]
        options = json.dumps(payload.options, ensure_ascii=False) if payload.options is not None else row["options"]
        ai_hint = payload.ai_hint.strip() if payload.ai_hint is not None else row["ai_hint"]
        sort_order = payload.sort_order if payload.sort_order is not None else row["sort_order"]
        is_active = (1 if payload.is_active else 0) if payload.is_active is not None else row["is_active"]

        try:
            conn.execute(
                """
                UPDATE crf_fields
                SET section=?, field_key=?, label=?, field_type=?, unit=?, options=?, ai_hint=?, sort_order=?, is_active=?
                WHERE id=?
                """,
                (section, field_key, label, field_type, unit, options, ai_hint, sort_order, is_active, field_id),
            )
        except sqlite3.IntegrityError as exc:
            raise HTTPException(status_code=409, detail=f"字段键名 {field_key} 冲突") from exc
        conn.commit()
        updated = conn.execute("SELECT * FROM crf_fields WHERE id = ?", (field_id,)).fetchone()
        return _row_to_field(updated)


@router.put("/studies/{study_id}/fields/reorder")
def reorder_fields(study_id: int, payload: FieldReorderRequest):
    with get_connection() as conn:
        for idx, fid in enumerate(payload.field_ids, start=1):
            conn.execute(
                "UPDATE crf_fields SET sort_order = ? WHERE id = ? AND study_id = ?",
                (idx, fid, study_id),
            )
        conn.commit()
    return {"ok": True}
```

Create `backend/app/routers/patients.py`:

```python
import json
import sqlite3
from fastapi import APIRouter, HTTPException

from app.db import get_connection
from app.routers.studies import _row_to_field
from app.schemas import PatientCreate, PatientUpdate, VisitCreate, VisitUpdate
from app.services.image_store import delete_visit_uploads

router = APIRouter(prefix="/api", tags=["patients"])


def _row_to_visit(row: sqlite3.Row) -> dict:
    return {
        "id": row["id"],
        "patient_id": row["patient_id"],
        "visit_name": row["visit_name"],
        "visit_date": row["visit_date"],
        "sort_order": row["sort_order"],
        "status": row["status"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
    }


@router.get("/studies/{study_id}/patients")
def list_patients(study_id: int, q: str = "", status: str = ""):
    with get_connection() as conn:
        if not conn.execute("SELECT 1 FROM studies WHERE id = ?", (study_id,)).fetchone():
            raise HTTPException(status_code=404, detail="课题不存在")

        patients = conn.execute(
            "SELECT * FROM patients WHERE study_id = ? ORDER BY id DESC", (study_id,)
        ).fetchall()
        patient_ids = [p["id"] for p in patients]
        visits_by_patient: dict[int, list[dict]] = {}
        if patient_ids:
            placeholders = ",".join("?" for _ in patient_ids)
            v_rows = conn.execute(
                f"SELECT * FROM visits WHERE patient_id IN ({placeholders}) ORDER BY sort_order ASC, id ASC",
                patient_ids,
            ).fetchall()
            for v in v_rows:
                visits_by_patient.setdefault(v["patient_id"], []).append(_row_to_visit(v))

        q_lower = q.strip().lower()
        result = []
        for p in patients:
            p_visits = visits_by_patient.get(p["id"], [])
            if q_lower and q_lower not in p["case_code"].lower() and q_lower not in p["note"].lower():
                continue
            if status and status != "all" and not any(v["status"] == status for v in p_visits):
                continue
            result.append(
                {
                    "id": p["id"],
                    "study_id": p["study_id"],
                    "case_code": p["case_code"],
                    "note": p["note"],
                    "enrolled_at": p["enrolled_at"],
                    "created_at": p["created_at"],
                    "visits": p_visits,
                }
            )
        return result


@router.post("/studies/{study_id}/patients")
def create_patient(study_id: int, payload: PatientCreate):
    with get_connection() as conn:
        study = conn.execute("SELECT * FROM studies WHERE id = ?", (study_id,)).fetchone()
        if not study:
            raise HTTPException(status_code=404, detail="课题不存在")

        try:
            if payload.enrolled_at:
                pid = conn.execute(
                    "INSERT INTO patients (study_id, case_code, note, enrolled_at) VALUES (?, ?, ?, ?)",
                    (study_id, payload.case_code.strip(), payload.note.strip(), payload.enrolled_at.strip()),
                ).lastrowid
            else:
                pid = conn.execute(
                    "INSERT INTO patients (study_id, case_code, note) VALUES (?, ?, ?)",
                    (study_id, payload.case_code.strip(), payload.note.strip()),
                ).lastrowid
        except sqlite3.IntegrityError as exc:
            raise HTTPException(status_code=409, detail=f"研究编号 {payload.case_code} 已存在") from exc

        try:
            tpl = json.loads(study["visit_template"])
            if not isinstance(tpl, list) or not tpl:
                tpl = ["基线"]
        except json.JSONDecodeError:
            tpl = ["基线"]

        for idx, v_name in enumerate(tpl):
            conn.execute(
                "INSERT INTO visits (patient_id, visit_name, sort_order) VALUES (?, ?, ?)",
                (pid, str(v_name).strip() or "基线", idx),
            )
        conn.commit()

        p = conn.execute("SELECT * FROM patients WHERE id = ?", (pid,)).fetchone()
        visits = conn.execute(
            "SELECT * FROM visits WHERE patient_id = ? ORDER BY sort_order ASC, id ASC", (pid,)
        ).fetchall()
        return {
            "id": p["id"],
            "study_id": p["study_id"],
            "case_code": p["case_code"],
            "note": p["note"],
            "enrolled_at": p["enrolled_at"],
            "created_at": p["created_at"],
            "visits": [_row_to_visit(v) for v in visits],
        }


@router.patch("/patients/{patient_id}")
def update_patient(patient_id: int, payload: PatientUpdate):
    with get_connection() as conn:
        p = conn.execute("SELECT * FROM patients WHERE id = ?", (patient_id,)).fetchone()
        if not p:
            raise HTTPException(status_code=404, detail="患者不存在")
        case_code = payload.case_code.strip() if payload.case_code is not None else p["case_code"]
        note = payload.note.strip() if payload.note is not None else p["note"]
        enrolled_at = payload.enrolled_at.strip() if payload.enrolled_at is not None else p["enrolled_at"]
        try:
            conn.execute(
                "UPDATE patients SET case_code=?, note=?, enrolled_at=? WHERE id=?",
                (case_code, note, enrolled_at, patient_id),
            )
        except sqlite3.IntegrityError as exc:
            raise HTTPException(status_code=409, detail=f"研究编号 {case_code} 已存在") from exc
        conn.commit()
        updated = conn.execute("SELECT * FROM patients WHERE id = ?", (patient_id,)).fetchone()
        return dict(updated)


@router.delete("/patients/{patient_id}")
def delete_patient(patient_id: int):
    with get_connection() as conn:
        rows = conn.execute(
            """
            SELECT v.id AS visit_id, p.study_id
            FROM visits v JOIN patients p ON p.id = v.patient_id
            WHERE p.id = ?
            """,
            (patient_id,),
        ).fetchall()
        res = conn.execute("DELETE FROM patients WHERE id = ?", (patient_id,))
        conn.commit()
        if res.rowcount == 0:
            raise HTTPException(status_code=404, detail="患者不存在")
    for r in rows:
        delete_visit_uploads(r["study_id"], r["visit_id"])
    return {"ok": True}


@router.post("/patients/{patient_id}/visits")
def create_visit(patient_id: int, payload: VisitCreate):
    with get_connection() as conn:
        if not conn.execute("SELECT 1 FROM patients WHERE id = ?", (patient_id,)).fetchone():
            raise HTTPException(status_code=404, detail="患者不存在")
        max_order = conn.execute(
            "SELECT COALESCE(MAX(sort_order), -1) FROM visits WHERE patient_id = ?", (patient_id,)
        ).fetchone()[0]
        if payload.visit_date:
            vid = conn.execute(
                "INSERT INTO visits (patient_id, visit_name, visit_date, sort_order) VALUES (?, ?, ?, ?)",
                (patient_id, payload.visit_name.strip(), payload.visit_date.strip(), max_order + 1),
            ).lastrowid
        else:
            vid = conn.execute(
                "INSERT INTO visits (patient_id, visit_name, sort_order) VALUES (?, ?, ?)",
                (patient_id, payload.visit_name.strip(), max_order + 1),
            ).lastrowid
        conn.commit()
        v = conn.execute("SELECT * FROM visits WHERE id = ?", (vid,)).fetchone()
        return _row_to_visit(v)


@router.get("/visits/{visit_id}")
def get_visit_detail(visit_id: int):
    with get_connection() as conn:
        row = conn.execute(
            """
            SELECT v.*, p.study_id, p.case_code, p.note AS patient_note, p.enrolled_at, s.name AS study_name
            FROM visits v
            JOIN patients p ON p.id = v.patient_id
            JOIN studies s ON s.id = p.study_id
            WHERE v.id = ?
            """,
            (visit_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="访视记录不存在")

        fields = conn.execute(
            "SELECT * FROM crf_fields WHERE study_id = ? AND is_active = 1 ORDER BY sort_order ASC, id ASC",
            (row["study_id"],),
        ).fetchall()
        images = conn.execute(
            "SELECT * FROM visit_images WHERE visit_id = ? ORDER BY id ASC", (visit_id,)
        ).fetchall()
        vals = conn.execute(
            "SELECT * FROM field_values WHERE visit_id = ?", (visit_id,)
        ).fetchall()

        values_map = {}
        for v in vals:
            values_map[str(v["field_id"])] = {
                "field_id": v["field_id"],
                "value": v["value"],
                "source": v["source"],
                "source_image_id": v["source_image_id"],
                "confidence": v["confidence"],
                "evidence": v["evidence"],
                "conflict_value": v["conflict_value"],
                "conflict_image_id": v["conflict_image_id"],
                "conflict_confidence": v["conflict_confidence"],
                "conflict_evidence": v["conflict_evidence"],
                "updated_at": v["updated_at"],
            }

        return {
            "visit": _row_to_visit(row),
            "patient": {
                "id": row["patient_id"],
                "study_id": row["study_id"],
                "study_name": row["study_name"],
                "case_code": row["case_code"],
                "note": row["patient_note"],
                "enrolled_at": row["enrolled_at"],
            },
            "fields": [_row_to_field(f) for f in fields],
            "images": [
                {
                    "id": img["id"],
                    "visit_id": img["visit_id"],
                    "url": f"/api/images/{img['id']}/file",
                    "original_filename": img["original_filename"],
                    "is_redacted": bool(img["is_redacted"]),
                    "ocr_status": img["ocr_status"],
                    "ocr_error": img["ocr_error"],
                    "raw_ai_response": img["raw_ai_response"],
                    "created_at": img["created_at"],
                }
                for img in images
            ],
            "values": values_map,
        }


@router.patch("/visits/{visit_id}")
def update_visit(visit_id: int, payload: VisitUpdate):
    with get_connection() as conn:
        v = conn.execute("SELECT * FROM visits WHERE id = ?", (visit_id,)).fetchone()
        if not v:
            raise HTTPException(status_code=404, detail="访视记录不存在")
        visit_name = payload.visit_name.strip() if payload.visit_name is not None else v["visit_name"]
        visit_date = payload.visit_date.strip() if payload.visit_date is not None else v["visit_date"]
        status = payload.status if payload.status is not None else v["status"]
        conn.execute(
            "UPDATE visits SET visit_name=?, visit_date=?, status=?, updated_at=datetime('now','localtime') WHERE id=?",
            (visit_name, visit_date, status, visit_id),
        )
        conn.commit()
        updated = conn.execute("SELECT * FROM visits WHERE id = ?", (visit_id,)).fetchone()
        return _row_to_visit(updated)


@router.delete("/visits/{visit_id}")
def delete_visit(visit_id: int):
    with get_connection() as conn:
        row = conn.execute(
            "SELECT p.study_id FROM visits v JOIN patients p ON p.id = v.patient_id WHERE v.id = ?",
            (visit_id,),
        ).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="访视记录不存在")
        conn.execute("DELETE FROM visits WHERE id = ?", (visit_id,))
        conn.commit()
    delete_visit_uploads(row["study_id"], visit_id)
    return {"ok": True}
```

Create `backend/app/routers/images.py`:

```python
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


@router.post("/visits/{visit_id}/images")
async def upload_images(
    visit_id: int,
    files: list[UploadFile] = File(...),
    is_redacted: bool = Form(True),
):
    with get_connection() as conn:
        visit = conn.execute(
            "SELECT v.id, p.study_id FROM visits v JOIN patients p ON p.id = v.patient_id WHERE v.id = ?",
            (visit_id,),
        ).fetchone()
        if not visit:
            raise HTTPException(status_code=404, detail="访视记录不存在")
        edge_row = conn.execute(
            "SELECT value FROM app_settings WHERE key = 'max_image_edge'"
        ).fetchone()
        max_edge = int((edge_row["value"] if edge_row else "2048") or 2048)

    created_items = []
    saved_paths: list[tuple[str, str]] = []
    try:
        for file in files:
            raw = await file.read()
            rel_path = save_uploaded_image(
                raw_bytes=raw,
                content_type=file.content_type or "image/jpeg",
                study_id=visit["study_id"],
                visit_id=visit_id,
                max_image_edge=max_edge,
            )
            saved_paths.append((rel_path, file.filename or "image.jpg"))
    except ImageValidationError as exc:
        for rel, _ in saved_paths:
            delete_image_file(rel)
        raise HTTPException(status_code=400, detail=str(exc)) from exc

    with get_connection() as conn:
        for rel_path, orig_name in saved_paths:
            img_id = conn.execute(
                """
                INSERT INTO visit_images (visit_id, file_path, original_filename, is_redacted)
                VALUES (?, ?, ?, ?)
                """,
                (visit_id, rel_path, orig_name, 1 if is_redacted else 0),
            ).lastrowid
            row = conn.execute("SELECT * FROM visit_images WHERE id = ?", (img_id,)).fetchone()
            created_items.append(
                {
                    "id": row["id"],
                    "visit_id": row["visit_id"],
                    "url": f"/api/images/{row['id']}/file",
                    "original_filename": row["original_filename"],
                    "is_redacted": bool(row["is_redacted"]),
                    "ocr_status": row["ocr_status"],
                    "ocr_error": row["ocr_error"],
                    "raw_ai_response": row["raw_ai_response"],
                    "created_at": row["created_at"],
                }
            )
        conn.commit()
    return created_items


@router.get("/images/{image_id}/file")
def get_image_file(image_id: int):
    with get_connection() as conn:
        row = conn.execute("SELECT file_path FROM visit_images WHERE id = ?", (image_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="图片不存在")
    try:
        abs_path = resolve_image_path(row["file_path"])
    except ImageValidationError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc
    if not abs_path.is_file():
        raise HTTPException(status_code=404, detail="图片文件已丢失")
    return FileResponse(abs_path, media_type="image/jpeg", headers={"Cache-Control": "private, max-age=86400"})


@router.delete("/images/{image_id}")
def delete_image(image_id: int):
    with get_connection() as conn:
        row = conn.execute("SELECT file_path FROM visit_images WHERE id = ?", (image_id,)).fetchone()
        if not row:
            raise HTTPException(status_code=404, detail="图片不存在")
        # Clear dangling conflicts pointing to the deleted image before ON DELETE SET NULL runs
        conn.execute(
            """
            UPDATE field_values
            SET conflict_value = NULL,
                conflict_image_id = NULL,
                conflict_confidence = '',
                conflict_evidence = ''
            WHERE conflict_image_id = ?
            """,
            (image_id,),
        )
        conn.execute("DELETE FROM visit_images WHERE id = ?", (image_id,))
        conn.commit()
    delete_image_file(row["file_path"])
    return {"ok": True}
```

Create `backend/app/routers/extract.py`:

```python
from fastapi import APIRouter, HTTPException

from app.db import get_connection
from app.schemas import ConflictResolveRequest, ExtractRequest, ValuesUpdateRequest
from app.services.ai_extractor import AIExtractionError, extract_from_image
from app.services.image_store import image_file_to_data_url
from app.services.merge_engine import merge_extracted_into_db, resolve_field_conflict, save_manual_values

router = APIRouter(prefix="/api", tags=["extract"])


@router.post("/visits/{visit_id}/extract")
def extract_visit_images(visit_id: int, payload: ExtractRequest):
    with get_connection() as conn:
        visit = conn.execute(
            "SELECT v.id, p.study_id FROM visits v JOIN patients p ON p.id = v.patient_id WHERE v.id = ?",
            (visit_id,),
        ).fetchone()
        if not visit:
            raise HTTPException(status_code=404, detail="访视记录不存在")

        settings_rows = conn.execute("SELECT key, value FROM app_settings").fetchall()
        settings = {r["key"]: r["value"] for r in settings_rows}
        base_url = settings.get("ai_base_url", "").strip()
        api_key = settings.get("ai_api_key", "").strip()
        model_name = settings.get("ai_model_name", "").strip()

        if not base_url or not model_name:
            raise HTTPException(status_code=400, detail="请先在设置页配置 AI Base URL 和模型名称")

        fields = [
            dict(r)
            for r in conn.execute(
                "SELECT * FROM crf_fields WHERE study_id = ? AND is_active = 1 ORDER BY sort_order ASC, id ASC",
                (visit["study_id"],),
            ).fetchall()
        ]
        if not fields:
            raise HTTPException(status_code=400, detail="当前课题尚未配置任何启用字段")

        if payload.image_ids:
            placeholders = ",".join("?" for _ in payload.image_ids)
            images = conn.execute(
                f"SELECT * FROM visit_images WHERE visit_id = ? AND id IN ({placeholders}) ORDER BY id ASC",
                [visit_id, *payload.image_ids],
            ).fetchall()
        else:
            images = conn.execute(
                "SELECT * FROM visit_images WHERE visit_id = ? AND ocr_status IN ('pending', 'failed') ORDER BY id ASC",
                (visit_id,),
            ).fetchall()

        if not images:
            raise HTTPException(status_code=400, detail="没有需要提取的图片")

    results = []
    for img in images:
        with get_connection() as conn:
            conn.execute(
                "UPDATE visit_images SET ocr_status = 'processing', ocr_error = '' WHERE id = ?",
                (img["id"],),
            )
            conn.commit()

        try:
            data_url = image_file_to_data_url(img["file_path"])
            raw_text, extracted = extract_from_image(
                base_url=base_url,
                api_key=api_key,
                model_name=model_name,
                fields=fields,
                data_url=data_url,
            )
            with get_connection() as conn:
                conn.execute(
                    "UPDATE visit_images SET ocr_status = 'done', ocr_error = '', raw_ai_response = ? WHERE id = ?",
                    (raw_text, img["id"]),
                )
                summary = merge_extracted_into_db(
                    conn, visit_id=visit_id, image_id=img["id"], extracted=extracted
                )
            results.append({"image_id": img["id"], "status": "done", **summary})
        except AIExtractionError as exc:
            with get_connection() as conn:
                conn.execute(
                    "UPDATE visit_images SET ocr_status = 'failed', ocr_error = ?, raw_ai_response = ? WHERE id = ?",
                    (exc.user_message, exc.raw_response, img["id"]),
                )
                conn.commit()
            results.append({"image_id": img["id"], "status": "failed", "error": exc.user_message})
        except Exception as exc:
            with get_connection() as conn:
                conn.execute(
                    "UPDATE visit_images SET ocr_status = 'failed', ocr_error = ? WHERE id = ?",
                    (f"内部处理异常：{exc}", img["id"]),
                )
                conn.commit()
            results.append({"image_id": img["id"], "status": "failed", "error": str(exc)})

    return {"results": results}


@router.put("/visits/{visit_id}/values")
def update_values(visit_id: int, payload: ValuesUpdateRequest):
    with get_connection() as conn:
        try:
            saved = save_manual_values(
                conn,
                visit_id=visit_id,
                updates=[item.model_dump() for item in payload.values],
            )
        except ValueError as exc:
            raise HTTPException(status_code=404, detail=str(exc)) from exc
        return {"ok": True, "saved": saved}


@router.post("/visits/{visit_id}/values/{field_id}/resolve")
def resolve_conflict(visit_id: int, field_id: int, payload: ConflictResolveRequest):
    with get_connection() as conn:
        try:
            resolve_field_conflict(conn, visit_id=visit_id, field_id=field_id, action=payload.action)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc
        return {"ok": True}
```

Create `backend/app/routers/export.py`:

```python
from urllib.parse import quote
from fastapi import APIRouter, HTTPException
from fastapi.responses import Response

from app.db import get_connection
from app.services.exporter import export_study_data

router = APIRouter(prefix="/api", tags=["export"])


@router.get("/studies/{study_id}/export")
def export_study(study_id: int, format: str = "xlsx", layout: str = "wide", status: str = "all"):
    with get_connection() as conn:
        try:
            content, filename, media_type = export_study_data(
                conn, study_id=study_id, fmt=format, layout=layout, status=status
            )
        except ValueError as exc:
            raise HTTPException(status_code=400, detail=str(exc)) from exc

    encoded = quote(filename)
    return Response(
        content=content,
        media_type=media_type,
        headers={"Content-Disposition": f"attachment; filename*=UTF-8''{encoded}"},
    )
```

Create `backend/app/main.py`:

```python
from pathlib import Path
from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse
from fastapi.staticfiles import StaticFiles

from app.auth import verify_access_request
from app.config import FRONTEND_DIST_DIR
from app.db import get_connection, init_db
from app.routers import export, extract, images, patients, studies, system


def create_app(dist_dir: Path | None = None) -> FastAPI:
    init_db()
    app = FastAPI(title="CaseVault 病例采集助手", version="1.0.0")

    app.add_middleware(
        CORSMiddleware,
        allow_origins=["*"],
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    @app.middleware("http")
    async def passcode_middleware(request: Request, call_next):
        path = request.url.path
        if path.startswith("/api/") and path not in {"/api/health", "/api/auth/login"}:
            with get_connection() as conn:
                denied = verify_access_request(conn, request)
                if denied is not None:
                    return denied
        return await call_next(request)

    app.include_router(system.router)
    app.include_router(studies.router)
    app.include_router(patients.router)
    app.include_router(images.router)
    app.include_router(extract.router)
    app.include_router(export.router)

    static_root = dist_dir or FRONTEND_DIST_DIR
    if static_root.is_dir():
        assets_dir = static_root / "assets"
        if assets_dir.is_dir():
            app.mount("/assets", StaticFiles(directory=assets_dir), name="assets")

        @app.get("/{full_path:path}")
        def spa_fallback(full_path: str):
            candidate = (static_root / full_path).resolve()
            if full_path and candidate.is_file():
                try:
                    candidate.relative_to(static_root.resolve())
                    return FileResponse(candidate)
                except ValueError:
                    pass
            return FileResponse(static_root / "index.html")

    return app


app = create_app()
```

- [ ] **Step 5: Run all backend tests**

Run: `.\.venv\Scripts\python.exe -m pytest backend\tests -v`
Expected: All tests across `test_db.py`, `test_merge_engine.py`, `test_image_store.py`, `test_ai_extractor.py`, `test_exporter.py`, and `test_api_flow.py` PASS (`17 passed`).

- [ ] **Step 6: Commit Task 6**

```powershell
git add backend\app\presets.py backend\app\schemas.py backend\app\auth.py backend\app\routers\ backend\app\main.py backend\tests\test_api_flow.py
git commit -m "feat(backend): add FastAPI routers, auth middleware, presets, and API tests"
```

---

### Task 7: Frontend Scaffold, PWA Assets, API Client, Layout & QR Modal

**Files:**
- Create: `frontend/package.json`
- Create: `frontend/tsconfig.json`
- Create: `frontend/vite.config.ts`
- Create: `frontend/index.html`
- Create: `frontend/public/manifest.webmanifest`
- Create: `frontend/public/icon.svg`
- Create: `frontend/src/index.css`
- Create: `frontend/src/api/types.ts`
- Create: `frontend/src/api/client.ts`
- Create: `frontend/src/components/Layout.tsx`
- Create: `frontend/src/components/QrConnectModal.tsx`
- Create: `frontend/src/components/PasscodeGate.tsx`

- [ ] **Step 1: Scaffold Vite React TypeScript app and install Tailwind v4, router, icons, and QR package**

Run from `c:\Users\梅虎\Downloads\gnz`:

```powershell
npm create vite@latest frontend -- --template react-ts
cd frontend
npm install
npm install react-router-dom lucide-react qrcode.react
npm install -D tailwindcss @tailwindcss/vite
```

- [ ] **Step 2: Configure `frontend/vite.config.ts`, `frontend/index.html`, `frontend/src/index.css`, and PWA files**

Update `frontend/vite.config.ts`:

```ts
import { defineConfig } from 'vite'
import react from '@vitejs/plugin-react'
import tailwindcss from '@tailwindcss/vite'

export default defineConfig({
  plugins: [react(), tailwindcss()],
  server: {
    host: true,
    port: 5173,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:8000',
        changeOrigin: true,
      },
    },
  },
})
```

Create `frontend/public/icon.svg`:

```xml
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 128 128" fill="none">
  <rect width="128" height="128" rx="28" fill="#0F4C81"/>
  <rect x="28" y="22" width="72" height="84" rx="10" fill="#FFFFFF"/>
  <path d="M56 38H72V50H84V66H72V78H56V66H44V50H56V38Z" fill="#0EA5E9"/>
  <rect x="40" y="88" width="48" height="6" rx="3" fill="#CBD5E1"/>
</svg>
```

Create `frontend/public/manifest.webmanifest`:

```json
{
  "name": "CaseVault 病例采集助手",
  "short_name": "CaseVault",
  "start_url": "/",
  "display": "standalone",
  "background_color": "#f8fafc",
  "theme_color": "#0f4c81",
  "icons": [
    {
      "src": "/icon.svg",
      "sizes": "any",
      "type": "image/svg+xml"
    }
  ]
}
```

Update `frontend/index.html`:

```html
<!doctype html>
<html lang="zh-CN">
  <head>
    <meta charset="UTF-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
    <meta name="theme-color" content="#0f4c81" />
    <link rel="icon" type="image/svg+xml" href="/icon.svg" />
    <link rel="manifest" href="/manifest.webmanifest" />
    <title>CaseVault · 病例采集助手</title>
  </head>
  <body class="bg-slate-50 text-slate-900 antialiased">
    <div id="root"></div>
    <script type="module" src="/src/main.tsx"></script>
  </body>
</html>
```

Replace `frontend/src/index.css`:

```css
@import "tailwindcss";

@layer base {
  html, body, #root {
    min-height: 100%;
  }
}
```

- [ ] **Step 3: Create `frontend/src/api/types.ts` and `frontend/src/api/client.ts`**

Create `frontend/src/api/types.ts`:

```ts
export type FieldType = 'text' | 'number' | 'date' | 'select' | 'multiselect' | 'textarea';
export type VisitStatus = 'pending_extract' | 'pending_review' | 'verified';
export type OcrStatus = 'pending' | 'processing' | 'done' | 'failed';

export interface PresetTemplate {
  id: string;
  name: string;
  description: string;
  visit_template: string[];
  field_count: number;
}

export interface CrfField {
  id: number;
  study_id: number;
  section: string;
  field_key: string;
  label: string;
  field_type: FieldType;
  unit: string;
  options: string[];
  ai_hint: string;
  sort_order: number;
  is_active: boolean;
  created_at: string;
}

export interface Study {
  id: number;
  name: string;
  description: string;
  visit_template: string[];
  created_at: string;
  updated_at: string;
  field_count?: number;
  patient_count?: number;
  pending_visit_count?: number;
  fields?: CrfField[];
}

export interface Visit {
  id: number;
  patient_id: number;
  visit_name: string;
  visit_date: string;
  sort_order: number;
  status: VisitStatus;
  created_at: string;
  updated_at: string;
}

export interface Patient {
  id: number;
  study_id: number;
  case_code: string;
  note: string;
  enrolled_at: string;
  created_at: string;
  visits: Visit[];
}

export interface VisitImage {
  id: number;
  visit_id: number;
  url: string;
  original_filename: string;
  is_redacted: boolean;
  ocr_status: OcrStatus;
  ocr_error: string;
  raw_ai_response: string;
  created_at: string;
}

export interface FieldValueRecord {
  field_id: number;
  value: string;
  source: 'ai' | 'manual';
  source_image_id: number | null;
  confidence: '' | 'high' | 'medium' | 'low';
  evidence: string;
  conflict_value: string | null;
  conflict_image_id: number | null;
  conflict_confidence: '' | 'high' | 'medium' | 'low';
  conflict_evidence: string;
  updated_at: string;
}

export interface VisitDetailResponse {
  visit: Visit;
  patient: {
    id: number;
    study_id: number;
    study_name: string;
    case_code: string;
    note: string;
    enrolled_at: string;
  };
  fields: CrfField[];
  images: VisitImage[];
  values: Record<string, FieldValueRecord>;
}

export interface AppSettings {
  ai_base_url: string;
  ai_api_key_masked: string;
  has_api_key: boolean;
  ai_model_name: string;
  max_image_edge: number;
  save_redacted_only: boolean;
  passcode_enabled: boolean;
}

export interface NetworkInfo {
  port: number;
  lan_ips: string[];
  urls: string[];
  local_url: string;
}
```

Create `frontend/src/api/client.ts`:

```ts
import type {
  AppSettings,
  CrfField,
  NetworkInfo,
  Patient,
  PresetTemplate,
  Study,
  Visit,
  VisitDetailResponse,
  VisitImage,
  VisitStatus,
} from './types';

const TOKEN_STORAGE_KEY = 'casevault_access_token';

export function getStoredToken(): string {
  return localStorage.getItem(TOKEN_STORAGE_KEY) || '';
}

export function setStoredToken(token: string): void {
  if (token) {
    localStorage.setItem(TOKEN_STORAGE_KEY, token);
  } else {
    localStorage.removeItem(TOKEN_STORAGE_KEY);
  }
}

let onUnauthorizedHandler: (() => void) | null = null;
export function setUnauthorizedHandler(fn: () => void): void {
  onUnauthorizedHandler = fn;
}

export class ApiError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.status = status;
  }
}

async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
  const headers = new Headers(init.headers);
  const token = getStoredToken();
  if (token) {
    headers.set('X-Access-Token', token);
  }
  if (!(init.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const resp = await fetch(path, { ...init, headers, credentials: 'include' });
  if (resp.status === 401) {
    onUnauthorizedHandler?.();
  }
  if (!resp.ok) {
    let detail = `请求失败 (${resp.status})`;
    try {
      const data = await resp.json();
      if (data?.detail) detail = String(data.detail);
    } catch {
      // ignore non-json error body
    }
    throw new ApiError(resp.status, detail);
  }
  return resp.json() as Promise<T>;
}

export const api = {
  health: () => request<{ ok: boolean; passcode_required: boolean }>('/api/health'),
  login: async (passcode: string) => {
    const res = await request<{ ok: boolean; token: string }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ passcode }),
    });
    setStoredToken(res.token);
    return res;
  },
  networkInfo: () => request<NetworkInfo>('/api/network-info'),
  getSettings: () => request<AppSettings>('/api/settings'),
  updateSettings: (payload: Record<string, unknown>) =>
    request<AppSettings>('/api/settings', { method: 'PUT', body: JSON.stringify(payload) }),
  testAi: (payload: Record<string, unknown> = {}) =>
    request<{ ok: boolean; latency_ms: number; message: string }>('/api/settings/test-ai', {
      method: 'POST',
      body: JSON.stringify(payload),
    }),

  getPresets: () => request<PresetTemplate[]>('/api/templates/presets'),
  listStudies: () => request<Study[]>('/api/studies'),
  createStudy: (payload: { name: string; description: string; visit_template: string[]; preset_id?: string | null }) =>
    request<Study>('/api/studies', { method: 'POST', body: JSON.stringify(payload) }),
  getStudy: (studyId: number) => request<Study>(`/api/studies/${studyId}`),
  updateStudy: (studyId: number, payload: { name?: string; description?: string; visit_template?: string[] }) =>
    request<Study>(`/api/studies/${studyId}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteStudy: (studyId: number) => request<{ ok: boolean }>(`/api/studies/${studyId}`, { method: 'DELETE' }),

  listFields: (studyId: number, includeInactive = false) =>
    request<CrfField[]>(`/api/studies/${studyId}/fields?include_inactive=${includeInactive}`),
  createField: (studyId: number, payload: Partial<CrfField>) =>
    request<CrfField>(`/api/studies/${studyId}/fields`, { method: 'POST', body: JSON.stringify(payload) }),
  updateField: (fieldId: number, payload: Partial<CrfField>) =>
    request<CrfField>(`/api/fields/${fieldId}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  reorderFields: (studyId: number, fieldIds: number[]) =>
    request<{ ok: boolean }>(`/api/studies/${studyId}/fields/reorder`, {
      method: 'PUT',
      body: JSON.stringify({ field_ids: fieldIds }),
    }),

  listPatients: (studyId: number, q = '', status = 'all') =>
    request<Patient[]>(`/api/studies/${studyId}/patients?q=${encodeURIComponent(q)}&status=${encodeURIComponent(status)}`),
  createPatient: (studyId: number, payload: { case_code: string; note?: string; enrolled_at?: string }) =>
    request<Patient>(`/api/studies/${studyId}/patients`, { method: 'POST', body: JSON.stringify(payload) }),
  deletePatient: (patientId: number) => request<{ ok: boolean }>(`/api/patients/${patientId}`, { method: 'DELETE' }),
  createVisit: (patientId: number, payload: { visit_name: string; visit_date?: string }) =>
    request<Visit>(`/api/patients/${patientId}/visits`, { method: 'POST', body: JSON.stringify(payload) }),
  getVisitDetail: (visitId: number) => request<VisitDetailResponse>(`/api/visits/${visitId}`),
  updateVisit: (visitId: number, payload: { visit_name?: string; visit_date?: string; status?: VisitStatus }) =>
    request<Visit>(`/api/visits/${visitId}`, { method: 'PATCH', body: JSON.stringify(payload) }),
  deleteVisit: (visitId: number) => request<{ ok: boolean }>(`/api/visits/${visitId}`, { method: 'DELETE' }),

  uploadImages: (visitId: number, files: { blob: Blob; filename: string }[], isRedacted: boolean) => {
    const fd = new FormData();
    fd.append('is_redacted', isRedacted ? 'true' : 'false');
    for (const item of files) {
      fd.append('files', item.blob, item.filename);
    }
    return request<VisitImage[]>(`/api/visits/${visitId}/images`, { method: 'POST', body: fd });
  },
  deleteImage: (imageId: number) => request<{ ok: boolean }>(`/api/images/${imageId}`, { method: 'DELETE' }),

  extractVisit: (visitId: number, imageIds?: number[]) =>
    request<{ results: Array<{ image_id: number; status: string; filled?: number; conflicts?: number; error?: string }> }>(
      `/api/visits/${visitId}/extract`,
      { method: 'POST', body: JSON.stringify(imageIds ? { image_ids: imageIds } : {}) }
    ),
  saveValues: (visitId: number, values: Array<{ field_id: number; value: unknown }>) =>
    request<{ ok: boolean; saved: number }>(`/api/visits/${visitId}/values`, {
      method: 'PUT',
      body: JSON.stringify({ values }),
    }),
  resolveConflict: (visitId: number, fieldId: number, action: 'accept_conflict' | 'keep_current') =>
    request<{ ok: boolean }>(`/api/visits/${visitId}/values/${fieldId}/resolve`, {
      method: 'POST',
      body: JSON.stringify({ action }),
    }),

  exportUrl: (studyId: number, format: 'xlsx' | 'csv', layout: 'wide' | 'long', status: string) =>
    `/api/studies/${studyId}/export?format=${format}&layout=${layout}&status=${encodeURIComponent(status)}`,
};
```

- [ ] **Step 4: Create `Layout.tsx`, `QrConnectModal.tsx`, and `PasscodeGate.tsx`**

Create `frontend/src/components/QrConnectModal.tsx`:

```tsx
import { useEffect, useState } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { Smartphone, X, Copy, Check } from 'lucide-react';
import { api } from '../api/client';
import type { NetworkInfo } from '../api/types';

export function QrConnectModal({ open, onClose }: { open: boolean; onClose: () => void }) {
  const [info, setInfo] = useState<NetworkInfo | null>(null);
  const [selectedUrl, setSelectedUrl] = useState('');
  const [copied, setCopied] = useState(false);

  useEffect(() => {
    if (!open) return;
    api.networkInfo().then((data) => {
      setInfo(data);
      const preferred = data.urls[0] || window.location.origin;
      setSelectedUrl(preferred);
    }).catch(() => {
      setSelectedUrl(window.location.origin);
    });
  }, [open]);

  if (!open) return null;

  const copyUrl = async () => {
    if (!selectedUrl) return;
    await navigator.clipboard.writeText(selectedUrl);
    setCopied(true);
    setTimeout(() => setCopied(false), 1500);
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2 font-semibold text-slate-900">
            <Smartphone className="h-5 w-5 text-sky-600" />
            <span>连接手机拍照采集</span>
          </div>
          <button onClick={onClose} className="rounded-lg p-1 text-slate-400 hover:bg-slate-100 hover:text-slate-600">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 flex flex-col items-center gap-4">
          <p className="text-center text-sm text-slate-600">
            确保手机与本机连接在<strong>同一 Wi-Fi</strong>，用手机相机或浏览器扫码即可打开并添加到主屏幕：
          </p>

          {selectedUrl && (
            <div className="rounded-xl border border-slate-200 bg-white p-4">
              <QRCodeSVG value={selectedUrl} size={184} />
            </div>
          )}

          {info && info.urls.length > 1 && (
            <select
              value={selectedUrl}
              onChange={(e) => setSelectedUrl(e.target.value)}
              className="w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
            >
              {info.urls.map((u) => (
                <option key={u} value={u}>{u}</option>
              ))}
            </select>
          )}

          <div className="flex w-full items-center gap-2 rounded-lg bg-slate-100 px-3 py-2">
            <span className="flex-1 truncate font-mono text-xs text-slate-700">{selectedUrl}</span>
            <button
              onClick={copyUrl}
              className="inline-flex items-center gap-1 rounded-md bg-white px-2.5 py-1 text-xs font-medium text-slate-700 shadow-sm hover:bg-slate-50"
            >
              {copied ? <Check className="h-3.5 w-3.5 text-emerald-600" /> : <Copy className="h-3.5 w-3.5" />}
              {copied ? '已复制' : '复制'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
```

Create `frontend/src/components/PasscodeGate.tsx`:

```tsx
import { useState, type FormEvent } from 'react';
import { Lock } from 'lucide-react';
import { api } from '../api/client';

export function PasscodeGate({ onSuccess }: { onSuccess: () => void }) {
  const [passcode, setPasscode] = useState('');
  const [error, setError] = useState('');
  const [loading, setLoading] = useState(false);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setLoading(true);
    try {
      await api.login(passcode);
      onSuccess();
    } catch (err) {
      setError(err instanceof Error ? err.message : '口令验证失败');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-100 p-4">
      <form onSubmit={handleSubmit} className="w-full max-w-sm rounded-2xl bg-white p-6 shadow-lg">
        <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-full bg-sky-50 text-sky-600">
          <Lock className="h-6 w-6" />
        </div>
        <h1 className="text-center text-lg font-semibold text-slate-900">CaseVault 访问验证</h1>
        <p className="mt-1 text-center text-sm text-slate-500">当前工作站已启用访问口令保护</p>
        <input
          type="password"
          value={passcode}
          onChange={(e) => setPasscode(e.target.value)}
          placeholder="请输入访问口令"
          autoFocus
          className="mt-4 w-full rounded-xl border border-slate-300 px-3.5 py-2.5 text-sm outline-none focus:border-sky-500"
        />
        {error && <p className="mt-2 text-xs text-rose-600">{error}</p>}
        <button
          type="submit"
          disabled={loading || !passcode.trim()}
          className="mt-4 w-full rounded-xl bg-sky-600 py-2.5 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-50"
        >
          {loading ? '验证中...' : '解锁进入'}
        </button>
      </form>
    </div>
  );
}
```

Create `frontend/src/components/Layout.tsx`:

```tsx
import { useState, type ReactNode } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { FolderHeart, Settings, Smartphone } from 'lucide-react';
import { QrConnectModal } from './QrConnectModal';

export function Layout({ children }: { children: ReactNode }) {
  const [qrOpen, setQrOpen] = useState(false);
  const location = useLocation();

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur">
        <div className="mx-auto flex h-14 max-w-7xl items-center justify-between px-4">
          <Link to="/" className="flex items-center gap-2 font-semibold text-slate-900">
            <span className="flex h-8 w-8 items-center justify-center rounded-lg bg-sky-700 text-white">
              <FolderHeart className="h-4 w-4" />
            </span>
            <span>CaseVault</span>
            <span className="hidden text-xs font-normal text-slate-500 sm:inline">病例采集助手</span>
          </Link>

          <div className="flex items-center gap-2">
            <button
              onClick={() => setQrOpen(true)}
              className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <Smartphone className="h-4 w-4 text-sky-600" />
              <span className="hidden sm:inline">连接手机</span>
            </button>
            <Link
              to="/settings"
              className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-sm font-medium ${
                location.pathname === '/settings'
                  ? 'bg-sky-50 text-sky-700'
                  : 'border border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
              }`}
            >
              <Settings className="h-4 w-4" />
              <span className="hidden sm:inline">设置</span>
            </Link>
          </div>
        </div>
      </header>

      <main className="mx-auto max-w-7xl p-4 sm:p-6">{children}</main>
      <QrConnectModal open={qrOpen} onClose={() => setQrOpen(false)} />
    </div>
  );
}
```

- [ ] **Step 5: Verify frontend dependencies & TypeScript compile on Task 7 files**

Run: `cd frontend; npx tsc --noEmit`
Expected: Exit code 0 (note: fix any unused default Vite template code if needed before continuing).

- [ ] **Step 6: Commit Task 7**

```powershell
git add frontend\
git commit -m "feat(frontend): scaffold Vite React PWA shell, API client, and QR modal"
```

---

### Task 8: Studies Dashboard & eCRF Schema Builder

**Files:**
- Create: `frontend/src/components/FieldBuilder.tsx`
- Create: `frontend/src/pages/StudiesPage.tsx`
- Create: `frontend/src/pages/StudySchemaPage.tsx`

- [ ] **Step 1: Implement `frontend/src/components/FieldBuilder.tsx`**

Build a focused component supporting:
- Grouping active fields by `section` with section headings.
- Adding a new field via inline modal (`section`, `label`, auto-suggested `field_key`, `field_type` among all 6 types, `unit`, comma/newline `options` editor for `select`/`multiselect`, `ai_hint`).
- Editing existing fields, moving up/down via `api.reorderFields`, and soft-deleting (`api.updateField(id, { is_active: false })`).
- Optional collapsible drawer showing soft-deleted fields (`is_active === false`) with a one-click "恢复字段" button (`is_active: true`).

Create `frontend/src/components/FieldBuilder.tsx`:

```tsx
import { useState, type FormEvent } from 'react';
import { ArrowDown, ArrowUp, Edit2, Plus, RotateCcw, Trash2, X } from 'lucide-react';
import type { CrfField, FieldType } from '../api/types';

const FIELD_TYPE_LABELS: Record<FieldType, string> = {
  text: '短文本',
  number: '数值',
  date: '日期',
  select: '单选',
  multiselect: '多选',
  textarea: '长文本/摘要',
};

interface FieldFormState {
  section: string;
  label: string;
  field_key: string;
  field_type: FieldType;
  unit: string;
  optionsText: string;
  ai_hint: string;
}

const EMPTY_FORM: FieldFormState = {
  section: '基本信息',
  label: '',
  field_key: '',
  field_type: 'text',
  unit: '',
  optionsText: '',
  ai_hint: '',
};

export function FieldBuilder({
  activeFields,
  inactiveFields,
  onCreate,
  onUpdate,
  onReorder,
}: {
  activeFields: CrfField[];
  inactiveFields: CrfField[];
  onCreate: (payload: Partial<CrfField>) => Promise<void>;
  onUpdate: (fieldId: number, payload: Partial<CrfField>) => Promise<void>;
  onReorder: (fieldIds: number[]) => Promise<void>;
}) {
  const [modalOpen, setModalOpen] = useState(false);
  const [editingId, setEditingId] = useState<number | null>(null);
  const [form, setForm] = useState<FieldFormState>(EMPTY_FORM);
  const [showInactive, setShowInactive] = useState(false);
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  const openCreate = () => {
    setEditingId(null);
    setForm({
      ...EMPTY_FORM,
      section: activeFields[activeFields.length - 1]?.section || '基本信息',
    });
    setError('');
    setModalOpen(true);
  };

  const openEdit = (f: CrfField) => {
    setEditingId(f.id);
    setForm({
      section: f.section,
      label: f.label,
      field_key: f.field_key,
      field_type: f.field_type,
      unit: f.unit,
      optionsText: f.options.join(', '),
      ai_hint: f.ai_hint,
    });
    setError('');
    setModalOpen(true);
  };

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSaving(true);
    const options = form.optionsText
      .split(/[,，\n]/)
      .map((s) => s.trim())
      .filter(Boolean);
    const key = form.field_key.trim() || `field_${Date.now()}`;
    try {
      const payload: Partial<CrfField> = {
        section: form.section.trim() || '基本信息',
        label: form.label.trim(),
        field_key: key,
        field_type: form.field_type,
        unit: form.unit.trim(),
        options: form.field_type === 'select' || form.field_type === 'multiselect' ? options : [],
        ai_hint: form.ai_hint.trim(),
      };
      if (editingId) {
        await onUpdate(editingId, payload);
      } else {
        await onCreate(payload);
      }
      setModalOpen(false);
    } catch (err) {
      setError(err instanceof Error ? err.message : '保存字段失败');
    } finally {
      setSaving(false);
    }
  };

  const moveField = async (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= activeFields.length) return;
    const ids = activeFields.map((f) => f.id);
    const [removed] = ids.splice(index, 1);
    ids.splice(target, 0, removed);
    await onReorder(ids);
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-base font-semibold text-slate-900">
          采集字段定义（共 {activeFields.length} 项）
        </h2>
        <div className="flex items-center gap-2">
          {inactiveFields.length > 0 && (
            <button
              onClick={() => setShowInactive((v) => !v)}
              className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-600 hover:bg-slate-50"
            >
              {showInactive ? '隐藏已停用' : `已停用字段 (${inactiveFields.length})`}
            </button>
          )}
          <button
            onClick={openCreate}
            className="inline-flex items-center gap-1.5 rounded-lg bg-sky-600 px-3.5 py-1.5 text-sm font-medium text-white hover:bg-sky-700"
          >
            <Plus className="h-4 w-4" />
            新增字段
          </button>
        </div>
      </div>

      {activeFields.length === 0 ? (
        <div className="rounded-xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
          暂无字段，点击右上角「新增字段」开始配置病例表。
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-slate-200 bg-white">
          <div className="divide-y divide-slate-100">
            {activeFields.map((f, idx) => (
              <div key={f.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-slate-50/70">
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="rounded bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{f.section}</span>
                    <span className="font-medium text-slate-900">{f.label}</span>
                    <span className="font-mono text-xs text-slate-400">{f.field_key}</span>
                    <span className="rounded bg-sky-50 px-2 py-0.5 text-xs text-sky-700">
                      {FIELD_TYPE_LABELS[f.field_type]}
                    </span>
                    {f.unit && <span className="text-xs text-slate-500">单位：{f.unit}</span>}
                  </div>
                  {f.ai_hint && <p className="mt-1 text-xs text-slate-500">AI 提示：{f.ai_hint}</p>}
                  {f.options.length > 0 && (
                    <p className="mt-0.5 text-xs text-slate-400">选项：{f.options.join(' / ')}</p>
                  )}
                </div>

                <div className="flex items-center gap-1">
                  <button
                    onClick={() => moveField(idx, -1)}
                    disabled={idx === 0}
                    title="上移"
                    className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"
                  >
                    <ArrowUp className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => moveField(idx, 1)}
                    disabled={idx === activeFields.length - 1}
                    title="下移"
                    className="rounded p-1.5 text-slate-400 hover:bg-slate-100 hover:text-slate-700 disabled:opacity-30"
                  >
                    <ArrowDown className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => openEdit(f)}
                    title="编辑"
                    className="rounded p-1.5 text-slate-500 hover:bg-slate-100 hover:text-sky-600"
                  >
                    <Edit2 className="h-4 w-4" />
                  </button>
                  <button
                    onClick={() => onUpdate(f.id, { is_active: false })}
                    title="停用（保留历史数据）"
                    className="rounded p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {showInactive && inactiveFields.length > 0 && (
        <div className="rounded-xl border border-slate-200 bg-slate-100/70 p-4">
          <h3 className="text-xs font-semibold text-slate-600">已停用字段（恢复后将继续用于录入和导出）</h3>
          <div className="mt-2 space-y-2">
            {inactiveFields.map((f) => (
              <div key={f.id} className="flex items-center justify-between rounded-lg bg-white px-3 py-2 text-sm">
                <span className="text-slate-600">
                  [{f.section}] {f.label} <span className="font-mono text-xs text-slate-400">({f.field_key})</span>
                </span>
                <button
                  onClick={() => onUpdate(f.id, { is_active: true })}
                  className="inline-flex items-center gap-1 rounded-md bg-emerald-50 px-2.5 py-1 text-xs font-medium text-emerald-700 hover:bg-emerald-100"
                >
                  <RotateCcw className="h-3.5 w-3.5" />
                  恢复启用
                </button>
              </div>
            ))}
          </div>
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleSubmit} className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-semibold text-slate-900">{editingId ? '编辑字段' : '新增字段'}</h3>
              <button type="button" onClick={() => setModalOpen(false)} className="rounded p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-2">
              <div>
                <label className="text-xs font-medium text-slate-700">所属分区</label>
                <input
                  value={form.section}
                  onChange={(e) => setForm({ ...form, section: e.target.value })}
                  required
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">字段类型</label>
                <select
                  value={form.field_type}
                  onChange={(e) => setForm({ ...form, field_type: e.target.value as FieldType })}
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                >
                  {Object.entries(FIELD_TYPE_LABELS).map(([val, text]) => (
                    <option key={val} value={val}>{text}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">中文显示名 *</label>
                <input
                  value={form.label}
                  onChange={(e) => setForm({ ...form, label: e.target.value })}
                  placeholder="例如：谷丙转氨酶"
                  required
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">英文键名（唯一）*</label>
                <input
                  value={form.field_key}
                  onChange={(e) => setForm({ ...form, field_key: e.target.value })}
                  placeholder="例如：alt"
                  required
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">单位（可选）</label>
                <input
                  value={form.unit}
                  onChange={(e) => setForm({ ...form, unit: e.target.value })}
                  placeholder="如：U/L、g/L"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">AI 同义词 / 提取提示</label>
                <input
                  value={form.ai_hint}
                  onChange={(e) => setForm({ ...form, ai_hint: e.target.value })}
                  placeholder="如：ALT、丙氨酸氨基转移酶"
                  className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              {(form.field_type === 'select' || form.field_type === 'multiselect') && (
                <div className="sm:col-span-2">
                  <label className="text-xs font-medium text-slate-700">可选项（逗号分隔）</label>
                  <input
                    value={form.optionsText}
                    onChange={(e) => setForm({ ...form, optionsText: e.target.value })}
                    placeholder="例如：男, 女"
                    className="mt-1 w-full rounded-lg border border-slate-300 px-3 py-2 text-sm"
                  />
                </div>
              )}
            </div>

            {error && <p className="mt-3 text-xs text-rose-600">{error}</p>}

            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setModalOpen(false)} className="rounded-lg border border-slate-300 px-4 py-2 text-sm">
                取消
              </button>
              <button type="submit" disabled={saving} className="rounded-lg bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-50">
                {saving ? '保存中...' : '保存字段'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 2: Implement `frontend/src/pages/StudiesPage.tsx`**

Create `frontend/src/pages/StudiesPage.tsx`:

```tsx
import { useEffect, useState, type FormEvent } from 'react';
import { Link } from 'react-router-dom';
import { ClipboardList, FileSpreadsheet, Plus, Settings2, Trash2, Users, X } from 'lucide-react';
import { api } from '../api/client';
import type { PresetTemplate, Study } from '../api/types';

export function StudiesPage() {
  const [studies, setStudies] = useState<Study[]>([]);
  const [presets, setPresets] = useState<PresetTemplate[]>([]);
  const [loading, setLoading] = useState(true);
  const [modalOpen, setModalOpen] = useState(false);

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [presetId, setPresetId] = useState('general_inpatient');
  const [visitText, setVisitText] = useState('基线');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState('');

  const load = async () => {
    setLoading(true);
    try {
      const [sList, pList] = await Promise.all([api.listStudies(), api.getPresets()]);
      setStudies(sList);
      setPresets(pList);
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    load();
  }, []);

  const handlePresetChange = (nextId: string) => {
    setPresetId(nextId);
    const found = presets.find((p) => p.id === nextId);
    if (found) {
      setVisitText(found.visit_template.join(', '));
    }
  };

  const handleCreate = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    setSubmitting(true);
    const visitTemplate = visitText
      .split(/[,，]/)
      .map((s) => s.trim())
      .filter(Boolean);
    try {
      await api.createStudy({
        name: name.trim(),
        description: description.trim(),
        visit_template: visitTemplate.length ? visitTemplate : ['基线'],
        preset_id: presetId,
      });
      setModalOpen(false);
      setName('');
      setDescription('');
      await load();
    } catch (err) {
      setError(err instanceof Error ? err.message : '创建课题失败');
    } finally {
      setSubmitting(false);
    }
  };

  const handleDelete = async (study: Study) => {
    if (!window.confirm(`确定删除课题「${study.name}」及其全部病例与照片吗？该操作不可恢复。`)) return;
    await api.deleteStudy(study.id);
    await load();
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-xl font-bold text-slate-900">我的科研课题 / 专病库</h1>
          <p className="mt-0.5 text-sm text-slate-500">选择课题进入病例拍照收集，或自定义 eCRF 字段模板</p>
        </div>
        <button
          onClick={() => setModalOpen(true)}
          className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2.5 text-sm font-medium text-white shadow-sm hover:bg-sky-700"
        >
          <Plus className="h-4 w-4" />
          新建课题
        </button>
      </div>

      {loading ? (
        <div className="rounded-xl bg-white p-8 text-center text-sm text-slate-500">正在加载课题列表...</div>
      ) : studies.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-12 text-center">
          <ClipboardList className="mx-auto h-10 w-10 text-slate-300" />
          <h2 className="mt-3 font-semibold text-slate-900">还没有课题</h2>
          <p className="mt-1 text-sm text-slate-500">点击「新建课题」，可一键套用住院病例或肿瘤随访内置模板。</p>
          <button
            onClick={() => setModalOpen(true)}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700"
          >
            <Plus className="h-4 w-4" />
            创建第一个课题
          </button>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {studies.map((s) => (
            <div key={s.id} className="flex flex-col justify-between rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
              <div>
                <div className="flex items-start justify-between gap-2">
                  <Link to={`/studies/${s.id}/patients`} className="text-lg font-semibold text-slate-900 hover:text-sky-700">
                    {s.name}
                  </Link>
                  <button
                    onClick={() => handleDelete(s)}
                    title="删除课题"
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
                <p className="mt-1 line-clamp-2 text-sm text-slate-500">{s.description || '暂无简介'}</p>
                <div className="mt-3 flex flex-wrap gap-1.5">
                  {s.visit_template.map((v) => (
                    <span key={v} className="rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{v}</span>
                  ))}
                </div>
              </div>

              <div className="mt-5 border-t border-slate-100 pt-3">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>{s.field_count ?? 0} 个字段</span>
                  <span>{s.patient_count ?? 0} 例患者</span>
                  <span className="text-amber-600">{s.pending_visit_count ?? 0} 访视待完成</span>
                </div>
                <div className="mt-3 flex gap-2">
                  <Link
                    to={`/studies/${s.id}/patients`}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-xl bg-sky-600 px-3 py-2 text-sm font-medium text-white hover:bg-sky-700"
                  >
                    <Users className="h-4 w-4" />
                    病例录入
                  </Link>
                  <Link
                    to={`/studies/${s.id}/schema`}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Settings2 className="h-4 w-4" />
                    字段表
                  </Link>
                </div>
              </div>
            </div>
          ))}
        </div>
      )}

      {modalOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleCreate} className="w-full max-w-lg rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <div className="flex items-center gap-2 font-semibold text-slate-900">
                <FileSpreadsheet className="h-5 w-5 text-sky-600" />
                <span>新建科研课题</span>
              </div>
              <button type="button" onClick={() => setModalOpen(false)} className="rounded p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>

            <div className="mt-4 space-y-3">
              <div>
                <label className="text-xs font-medium text-slate-700">课题名称 *</label>
                <input
                  value={name}
                  onChange={(e) => setName(e.target.value)}
                  placeholder="例如：肝硬化术后随访队列"
                  required
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="text-xs font-medium text-slate-700">套用内置临床模板</label>
                <select
                  value={presetId}
                  onChange={(e) => handlePresetChange(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                >
                  {presets.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}（{p.field_count} 字段）
                    </option>
                  ))}
                </select>
                <p className="mt-1 text-xs text-slate-500">
                  {presets.find((p) => p.id === presetId)?.description}
                </p>
              </div>

              <div>
                <label className="text-xs font-medium text-slate-700">默认访视节点（逗号分隔，新建患者时自动创建）</label>
                <input
                  value={visitText}
                  onChange={(e) => setVisitText(e.target.value)}
                  placeholder="基线"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>

              <div>
                <label className="text-xs font-medium text-slate-700">课题描述（可选）</label>
                <textarea
                  rows={2}
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
            </div>

            {error && <p className="mt-2 text-xs text-rose-600">{error}</p>}

            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setModalOpen(false)} className="rounded-xl border border-slate-300 px-4 py-2 text-sm">
                取消
              </button>
              <button type="submit" disabled={submitting} className="rounded-xl bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-50">
                {submitting ? '创建中...' : '创建课题'}
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 3: Implement `frontend/src/pages/StudySchemaPage.tsx`**

Create `frontend/src/pages/StudySchemaPage.tsx`:

```tsx
import { useCallback, useEffect, useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Plus, Save, X } from 'lucide-react';
import { api } from '../api/client';
import type { CrfField, Study } from '../api/types';
import { FieldBuilder } from '../components/FieldBuilder';

export function StudySchemaPage() {
  const { studyId } = useParams();
  const id = Number(studyId);
  const [study, setStudy] = useState<Study | null>(null);
  const [allFields, setAllFields] = useState<CrfField[]>([]);
  const [visitNodes, setVisitNodes] = useState<string[]>([]);
  const [newNode, setNewNode] = useState('');
  const [savedNotice, setSavedNotice] = useState('');

  const load = useCallback(async () => {
    const [s, fields] = await Promise.all([api.getStudy(id), api.listFields(id, true)]);
    setStudy(s);
    setVisitNodes(s.visit_template);
    setAllFields(fields);
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const saveVisitTemplate = async (next: string[]) => {
    const clean = next.length ? next : ['基线'];
    setVisitNodes(clean);
    await api.updateStudy(id, { visit_template: clean });
    setSavedNotice('访视模板已保存');
    setTimeout(() => setSavedNotice(''), 1500);
  };

  if (!study) {
    return <div className="rounded-xl bg-white p-8 text-center text-sm text-slate-500">加载课题模板中...</div>;
  }

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link to={`/studies/${id}/patients`} className="rounded-lg border border-slate-200 bg-white p-2 hover:bg-slate-50">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-slate-900">{study.name} · eCRF 模板配置</h1>
            <p className="text-xs text-slate-500">修改字段与访视节点立即生效；停用字段会保留历史病例数据</p>
          </div>
        </div>
        <Link
          to={`/studies/${id}/patients`}
          className="rounded-xl bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700"
        >
          前往病例列表
        </Link>
      </div>

      <div className="rounded-2xl border border-slate-200 bg-white p-5">
        <div className="flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-900">默认访视节点模板（新建患者时自动创建）</h2>
          {savedNotice && (
            <span className="inline-flex items-center gap-1 text-xs text-emerald-600">
              <Save className="h-3.5 w-3.5" />
              {savedNotice}
            </span>
          )}
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-2">
          {visitNodes.map((node, idx) => (
            <span key={`${node}-${idx}`} className="inline-flex items-center gap-1.5 rounded-lg bg-slate-100 px-3 py-1.5 text-sm text-slate-800">
              {node}
              {visitNodes.length > 1 && (
                <button
                  onClick={() => saveVisitTemplate(visitNodes.filter((_, i) => i !== idx))}
                  className="text-slate-400 hover:text-rose-600"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </span>
          ))}
          <div className="flex items-center gap-1.5">
            <input
              value={newNode}
              onChange={(e) => setNewNode(e.target.value)}
              placeholder="新增节点，如：术后3月"
              className="rounded-lg border border-slate-300 px-3 py-1.5 text-sm"
            />
            <button
              onClick={() => {
                if (!newNode.trim()) return;
                saveVisitTemplate([...visitNodes, newNode.trim()]);
                setNewNode('');
              }}
              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-sm hover:bg-slate-50"
            >
              <Plus className="h-4 w-4" />
              添加
            </button>
          </div>
        </div>
      </div>

      <FieldBuilder
        activeFields={allFields.filter((f) => f.is_active)}
        inactiveFields={allFields.filter((f) => !f.is_active)}
        onCreate={async (payload) => {
          await api.createField(id, payload);
          await load();
        }}
        onUpdate={async (fid, payload) => {
          await api.updateField(fid, payload);
          await load();
        }}
        onReorder={async (ids) => {
          await api.reorderFields(id, ids);
          await load();
        }}
      />
    </div>
  );
}
```

- [ ] **Step 4: Commit Task 8**

```powershell
git add frontend\src\components\FieldBuilder.tsx frontend\src\pages\StudiesPage.tsx frontend\src\pages\StudySchemaPage.tsx
git commit -m "feat(frontend): add studies dashboard and eCRF schema builder"
```

---

### Task 9: Patients & Visits Page + Export Modal

**Files:**
- Create: `frontend/src/components/ExportModal.tsx`
- Create: `frontend/src/pages/PatientsPage.tsx`

- [ ] **Step 1: Implement `frontend/src/components/ExportModal.tsx`**

Create `frontend/src/components/ExportModal.tsx`:

```tsx
import { useState } from 'react';
import { Download, X } from 'lucide-react';
import { api } from '../api/client';

export function ExportModal({
  studyId,
  open,
  onClose,
}: {
  studyId: number;
  open: boolean;
  onClose: () => void;
}) {
  const [format, setFormat] = useState<'xlsx' | 'csv'>('xlsx');
  const [layout, setLayout] = useState<'wide' | 'long'>('wide');
  const [status, setStatus] = useState('all');

  if (!open) return null;

  const handleDownload = () => {
    const url = api.exportUrl(studyId, format, layout, status);
    window.location.href = url;
    onClose();
  };

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
      <div className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
        <div className="flex items-center justify-between border-b border-slate-100 pb-3">
          <div className="flex items-center gap-2 font-semibold text-slate-900">
            <Download className="h-5 w-5 text-sky-600" />
            <span>导出科研数据表</span>
          </div>
          <button onClick={onClose} className="rounded p-1 text-slate-400 hover:bg-slate-100">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="mt-4 space-y-4 text-sm">
          <div>
            <label className="text-xs font-medium text-slate-700">表格结构</label>
            <div className="mt-1.5 grid grid-cols-2 gap-2">
              <button
                type="button"
                onClick={() => setLayout('wide')}
                className={`rounded-xl border p-3 text-left ${
                  layout === 'wide' ? 'border-sky-600 bg-sky-50 text-sky-900' : 'border-slate-200'
                }`}
              >
                <div className="font-medium">宽表（推荐）</div>
                <div className="mt-0.5 text-xs text-slate-500">1名患者1行，按访视展平列</div>
              </button>
              <button
                type="button"
                onClick={() => setLayout('long')}
                className={`rounded-xl border p-3 text-left ${
                  layout === 'long' ? 'border-sky-600 bg-sky-50 text-sky-900' : 'border-slate-200'
                }`}
              >
                <div className="font-medium">长表</div>
                <div className="mt-0.5 text-xs text-slate-500">1次访视1行，适合纵向分析</div>
              </button>
            </div>
          </div>

          <div>
            <label className="text-xs font-medium text-slate-700">文件格式</label>
            <select
              value={format}
              onChange={(e) => setFormat(e.target.value as 'xlsx' | 'csv')}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
            >
              <option value="xlsx">Excel (.xlsx，含「病例数据」与「数据字典」双工作表)</option>
              <option value="csv">CSV (.csv，UTF-8 BOM)</option>
            </select>
          </div>

          <div>
            <label className="text-xs font-medium text-slate-700">访视状态筛选</label>
            <select
              value={status}
              onChange={(e) => setStatus(e.target.value)}
              className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2"
            >
              <option value="all">全部访视记录</option>
              <option value="verified">仅已核对</option>
              <option value="pending_review">仅待核对</option>
            </select>
          </div>
        </div>

        <div className="mt-6 flex justify-end gap-2">
          <button onClick={onClose} className="rounded-xl border border-slate-300 px-4 py-2 text-sm">取消</button>
          <button
            onClick={handleDownload}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700"
          >
            <Download className="h-4 w-4" />
            立即下载
          </button>
        </div>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Implement `frontend/src/pages/PatientsPage.tsx`**

Create `frontend/src/pages/PatientsPage.tsx`:

```tsx
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { ArrowLeft, Download, Plus, Search, Settings2, Trash2, UserPlus, X } from 'lucide-react';
import { api } from '../api/client';
import type { Patient, Study, VisitStatus } from '../api/types';
import { ExportModal } from '../components/ExportModal';

const STATUS_BADGE: Record<VisitStatus, { label: string; cls: string }> = {
  pending_extract: { label: '待提取', cls: 'bg-slate-100 text-slate-600' },
  pending_review: { label: '待核对', cls: 'bg-amber-50 text-amber-700 border border-amber-200' },
  verified: { label: '已核对', cls: 'bg-emerald-50 text-emerald-700 border border-emerald-200' },
};

function suggestCaseCode(patients: Patient[]): string {
  const nextNum = patients.length + 1;
  return `CASE-${String(nextNum).padStart(3, '0')}`;
}

export function PatientsPage() {
  const { studyId } = useParams();
  const id = Number(studyId);
  const navigate = useNavigate();

  const [study, setStudy] = useState<Study | null>(null);
  const [patients, setPatients] = useState<Patient[]>([]);
  const [query, setQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState('all');
  const [createOpen, setCreateOpen] = useState(false);
  const [exportOpen, setExportOpen] = useState(false);

  const [caseCode, setCaseCode] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    const [s, list] = await Promise.all([
      api.getStudy(id),
      api.listPatients(id, query, statusFilter),
    ]);
    setStudy(s);
    setPatients(list);
  }, [id, query, statusFilter]);

  useEffect(() => {
    load();
  }, [load]);

  const openCreateModal = () => {
    setCaseCode(suggestCaseCode(patients));
    setNote('');
    setError('');
    setCreateOpen(true);
  };

  const handleCreatePatient = async (e: FormEvent) => {
    e.preventDefault();
    setError('');
    try {
      const created = await api.createPatient(id, { case_code: caseCode.trim(), note: note.trim() });
      setCreateOpen(false);
      if (created.visits[0]) {
        navigate(`/visits/${created.visits[0].id}`);
      } else {
        await load();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : '新建患者失败');
    }
  };

  const handleAddVisit = async (patientId: number) => {
    const visitName = window.prompt('请输入新增访视节点名称（例如：术后3月 / 复诊）：');
    if (!visitName?.trim()) return;
    const visit = await api.createVisit(patientId, { visit_name: visitName.trim() });
    navigate(`/visits/${visit.id}`);
  };

  const handleDeletePatient = async (p: Patient) => {
    if (!window.confirm(`确定删除患者「${p.case_code}」及其所有访视与病历照片吗？`)) return;
    await api.deletePatient(p.id);
    await load();
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <Link to="/" className="rounded-lg border border-slate-200 bg-white p-2 hover:bg-slate-50">
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <h1 className="text-xl font-bold text-slate-900">{study?.name || '患者列表'}</h1>
            <p className="text-xs text-slate-500">点击患者名下的访视标签直接进入拍照采集与双栏核对台</p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Link
            to={`/studies/${id}/schema`}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <Settings2 className="h-4 w-4" />
            模板字段
          </Link>
          <button
            onClick={() => setExportOpen(true)}
            className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-medium text-slate-700 hover:bg-slate-50"
          >
            <Download className="h-4 w-4" />
            导出 Excel
          </button>
          <button
            onClick={openCreateModal}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-sky-700"
          >
            <UserPlus className="h-4 w-4" />
            新建患者
          </button>
        </div>
      </div>

      <div className="flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400" />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="搜索研究编号或脱敏备注..."
            className="w-full rounded-xl border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm"
          />
        </div>
        <select
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value)}
          className="rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm"
        >
          <option value="all">全部状态</option>
          <option value="pending_extract">待提取</option>
          <option value="pending_review">待核对</option>
          <option value="verified">已核对</option>
        </select>
      </div>

      {patients.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-10 text-center text-sm text-slate-500">
          暂无匹配的患者记录。点击右上角「新建患者」开始拍照采集。
        </div>
      ) : (
        <div className="space-y-3">
          {patients.map((p) => (
            <div key={p.id} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex flex-wrap items-center gap-2.5">
                  <span className="font-mono text-base font-semibold text-slate-900">{p.case_code}</span>
                  {p.note && <span className="rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-600">{p.note}</span>}
                  <span className="text-xs text-slate-400">入组：{p.enrolled_at}</span>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    onClick={() => handleAddVisit(p.id)}
                    className="inline-flex items-center gap-1 rounded-lg border border-slate-200 px-2.5 py-1 text-xs font-medium text-slate-700 hover:bg-slate-50"
                  >
                    <Plus className="h-3.5 w-3.5" />
                    新增访视
                  </button>
                  <button
                    onClick={() => handleDeletePatient(p)}
                    className="rounded-lg p-1.5 text-slate-400 hover:bg-rose-50 hover:text-rose-600"
                    title="删除患者"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </div>
              </div>

              <div className="mt-3 flex flex-wrap gap-2">
                {p.visits.map((v) => {
                  const badge = STATUS_BADGE[v.status];
                  return (
                    <Link
                      key={v.id}
                      to={`/visits/${v.id}`}
                      className="inline-flex items-center gap-2 rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-sm hover:border-sky-400 hover:bg-sky-50/50"
                    >
                      <span className="font-medium text-slate-800">{v.visit_name}</span>
                      <span className={`rounded-md px-1.5 py-0.5 text-xs ${badge.cls}`}>{badge.label}</span>
                    </Link>
                  );
                })}
              </div>
            </div>
          ))}
        </div>
      )}

      {createOpen && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4">
          <form onSubmit={handleCreatePatient} className="w-full max-w-md rounded-2xl bg-white p-6 shadow-xl">
            <div className="flex items-center justify-between border-b border-slate-100 pb-3">
              <h3 className="font-semibold text-slate-900">新建入组患者</h3>
              <button type="button" onClick={() => setCreateOpen(false)} className="rounded p-1 text-slate-400 hover:bg-slate-100">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 space-y-3">
              <div>
                <label className="text-xs font-medium text-slate-700">匿名研究编号 *</label>
                <input
                  value={caseCode}
                  onChange={(e) => setCaseCode(e.target.value)}
                  required
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm"
                />
              </div>
              <div>
                <label className="text-xs font-medium text-slate-700">脱敏备注（切勿填真实姓名/住院号）</label>
                <input
                  value={note}
                  onChange={(e) => setNote(e.target.value)}
                  placeholder="例如：床号3 / 男性60岁"
                  className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
              </div>
              <p className="text-xs text-slate-500">
                创建后将自动生成默认访视节点（{study?.visit_template.join('、') || '基线'}）并进入采集台。
              </p>
            </div>
            {error && <p className="mt-2 text-xs text-rose-600">{error}</p>}
            <div className="mt-5 flex justify-end gap-2">
              <button type="button" onClick={() => setCreateOpen(false)} className="rounded-xl border border-slate-300 px-4 py-2 text-sm">
                取消
              </button>
              <button type="submit" className="rounded-xl bg-sky-600 px-4 py-2 text-sm font-medium text-white hover:bg-sky-700">
                创建并开始拍照
              </button>
            </div>
          </form>
        </div>
      )}

      <ExportModal studyId={id} open={exportOpen} onClose={() => setExportOpen(false)} />
    </div>
  );
}
```

- [ ] **Step 3: Commit Task 9**

```powershell
git add frontend\src\components\ExportModal.tsx frontend\src\pages\PatientsPage.tsx
git commit -m "feat(frontend): add patients list, visit creation, and export modal"
```

---

### Task 10: Client-Side Privacy Redaction Canvas & Interactive Image Viewer

**Files:**
- Create: `frontend/src/components/RedactionCanvas.tsx`
- Create: `frontend/src/components/ImageViewer.tsx`

- [ ] **Step 1: Implement `frontend/src/components/RedactionCanvas.tsx`**

Implement irreversible client-side black-box redaction (`#000000` solid rectangles and brush strokes via `PointerEvent` for mobile touch + desktop mouse) across a multi-image upload queue, respecting the `saveRedactedOnly` toggle and exporting flattened JPEG blobs (`0.9` quality).

Create `frontend/src/components/RedactionCanvas.tsx`:

```tsx
import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Brush, Check, Eraser, ShieldCheck, Square, Undo2, X } from 'lucide-react';

interface RectAction {
  kind: 'rect';
  x: number;
  y: number;
  w: number;
  h: number;
}
interface StrokeAction {
  kind: 'stroke';
  points: Array<{ x: number; y: number }>;
  radius: number;
}
type DrawAction = RectAction | StrokeAction;

export function RedactionCanvas({
  files,
  defaultRedactedOnly,
  onCancel,
  onConfirmUpload,
}: {
  files: File[];
  defaultRedactedOnly: boolean;
  onCancel: () => void;
  onConfirmUpload: (items: Array<{ blob: Blob; filename: string }>, isRedacted: boolean) => Promise<void>;
}) {
  const [index, setIndex] = useState(0);
  const [tool, setTool] = useState<'rect' | 'brush'>('rect');
  const [actionsByIdx, setActionsByIdx] = useState<Record<number, DrawAction[]>>({});
  const [saveRedactedOnly, setSaveRedactedOnly] = useState(defaultRedactedOnly);
  const [uploading, setUploading] = useState(false);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const dragStartRef = useRef<{ x: number; y: number } | null>(null);
  const activeStrokeRef = useRef<Array<{ x: number; y: number }>>([]);
  const previewRectRef = useRef<RectAction | null>(null);

  const currentFile = files[index];
  const currentActions = actionsByIdx[index] || [];

  const redraw = () => {
    const canvas = canvasRef.current;
    const img = imgRef.current;
    if (!canvas || !img) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);

    ctx.fillStyle = '#000000';
    ctx.strokeStyle = '#000000';
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';

    const list = actionsByIdx[index] || [];
    for (const act of list) {
      if (act.kind === 'rect') {
        ctx.fillRect(act.x, act.y, act.w, act.h);
      } else if (act.points.length > 0) {
        ctx.lineWidth = act.radius * 2;
        ctx.beginPath();
        ctx.moveTo(act.points[0].x, act.points[0].y);
        for (let i = 1; i < act.points.length; i++) {
          ctx.lineTo(act.points[i].x, act.points[i].y);
        }
        ctx.stroke();
      }
    }

    if (previewRectRef.current) {
      const r = previewRectRef.current;
      ctx.fillStyle = 'rgba(0, 0, 0, 0.75)';
      ctx.fillRect(r.x, r.y, r.w, r.h);
    }
  };

  useEffect(() => {
    if (!currentFile) return;
    const url = URL.createObjectURL(currentFile);
    const img = new Image();
    img.onload = () => {
      imgRef.current = img;
      const canvas = canvasRef.current;
      if (canvas) {
        canvas.width = img.naturalWidth;
        canvas.height = img.naturalHeight;
        redraw();
      }
    };
    img.src = url;
    return () => URL.revokeObjectURL(url);
  }, [currentFile]);

  useEffect(() => {
    redraw();
  }, [actionsByIdx, index]);

  const toCanvasPoint = (e: PointerEvent<HTMLCanvasElement>) => {
    const canvas = canvasRef.current!;
    const rect = canvas.getBoundingClientRect();
    return {
      x: ((e.clientX - rect.left) / rect.width) * canvas.width,
      y: ((e.clientY - rect.top) / rect.height) * canvas.height,
    };
  };

  const handlePointerDown = (e: PointerEvent<HTMLCanvasElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    const pt = toCanvasPoint(e);
    if (tool === 'rect') {
      dragStartRef.current = pt;
      previewRectRef.current = { kind: 'rect', x: pt.x, y: pt.y, w: 0, h: 0 };
    } else {
      activeStrokeRef.current = [pt];
    }
  };

  const handlePointerMove = (e: PointerEvent<HTMLCanvasElement>) => {
    const pt = toCanvasPoint(e);
    if (tool === 'rect' && dragStartRef.current) {
      const s = dragStartRef.current;
      previewRectRef.current = {
        kind: 'rect',
        x: Math.min(s.x, pt.x),
        y: Math.min(s.y, pt.y),
        w: Math.abs(pt.x - s.x),
        h: Math.abs(pt.y - s.y),
      };
      redraw();
    } else if (tool === 'brush' && activeStrokeRef.current.length > 0) {
      activeStrokeRef.current.push(pt);
      const canvas = canvasRef.current!;
      const ctx = canvas.getContext('2d')!;
      const radius = Math.max(18, Math.round(Math.max(canvas.width, canvas.height) * 0.018));
      const pts = activeStrokeRef.current;
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = radius * 2;
      ctx.lineCap = 'round';
      ctx.beginPath();
      ctx.moveTo(pts[pts.length - 2].x, pts[pts.length - 2].y);
      ctx.lineTo(pt.x, pt.y);
      ctx.stroke();
    }
  };

  const handlePointerUp = () => {
    if (tool === 'rect' && previewRectRef.current) {
      const r = previewRectRef.current;
      previewRectRef.current = null;
      dragStartRef.current = null;
      if (r.w > 4 && r.h > 4) {
        setActionsByIdx((prev) => ({
          ...prev,
          [index]: [...(prev[index] || []), r],
        }));
      } else {
        redraw();
      }
    } else if (tool === 'brush' && activeStrokeRef.current.length > 0) {
      const canvas = canvasRef.current!;
      const radius = Math.max(18, Math.round(Math.max(canvas.width, canvas.height) * 0.018));
      const stroke: StrokeAction = {
        kind: 'stroke',
        points: [...activeStrokeRef.current],
        radius,
      };
      activeStrokeRef.current = [];
      setActionsByIdx((prev) => ({
        ...prev,
        [index]: [...(prev[index] || []), stroke],
      }));
    }
  };

  const renderFileBlob = async (file: File, actions: DrawAction[]): Promise<{ blob: Blob; filename: string }> => {
    if (actions.length === 0 && !saveRedactedOnly) {
      return { blob: file, filename: file.name };
    }
    const url = URL.createObjectURL(file);
    try {
      const img = await new Promise<HTMLImageElement>((resolve, reject) => {
        const i = new Image();
        i.onload = () => resolve(i);
        i.onerror = reject;
        i.src = url;
      });
      const offscreen = document.createElement('canvas');
      offscreen.width = img.naturalWidth;
      offscreen.height = img.naturalHeight;
      const ctx = offscreen.getContext('2d')!;
      ctx.drawImage(img, 0, 0);
      ctx.fillStyle = '#000000';
      ctx.strokeStyle = '#000000';
      ctx.lineCap = 'round';
      ctx.lineJoin = 'round';
      for (const act of actions) {
        if (act.kind === 'rect') {
          ctx.fillRect(act.x, act.y, act.w, act.h);
        } else if (act.points.length > 0) {
          ctx.lineWidth = act.radius * 2;
          ctx.beginPath();
          ctx.moveTo(act.points[0].x, act.points[0].y);
          for (let i = 1; i < act.points.length; i++) {
            ctx.lineTo(act.points[i].x, act.points[i].y);
          }
          ctx.stroke();
        }
      }
      const blob = await new Promise<Blob>((resolve, reject) => {
        offscreen.toBlob((b) => (b ? resolve(b) : reject(new Error('导出脱敏图片失败'))), 'image/jpeg', 0.9);
      });
      const baseName = file.name.replace(/\.[^.]+$/, '') || 'case';
      return { blob, filename: `${baseName}_redacted.jpg` };
    } finally {
      URL.revokeObjectURL(url);
    }
  };

  const handleFinish = async () => {
    setUploading(true);
    try {
      const prepared = [];
      for (let i = 0; i < files.length; i++) {
        prepared.push(await renderFileBlob(files[i], actionsByIdx[i] || []));
      }
      const anyRedacted = Object.values(actionsByIdx).some((a) => a.length > 0) || saveRedactedOnly;
      await onConfirmUpload(prepared, anyRedacted);
    } finally {
      setUploading(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-slate-950 text-white">
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-4 py-3">
        <div className="flex items-center gap-2">
          <ShieldCheck className="h-5 w-5 text-emerald-400" />
          <span className="font-semibold text-sm sm:text-base">
            隐私脱敏打码（{index + 1} / {files.length}）
          </span>
        </div>
        <button onClick={onCancel} className="rounded-lg p-1.5 text-slate-300 hover:bg-slate-800">
          <X className="h-5 w-5" />
        </button>
      </div>

      <div className="flex flex-wrap items-center justify-between gap-2 bg-slate-900 px-4 py-2 text-xs">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setTool('rect')}
            className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 ${
              tool === 'rect' ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300'
            }`}
          >
            <Square className="h-3.5 w-3.5" />
            框选涂黑
          </button>
          <button
            onClick={() => setTool('brush')}
            className={`inline-flex items-center gap-1 rounded-lg px-3 py-1.5 ${
              tool === 'brush' ? 'bg-sky-600 text-white' : 'bg-slate-800 text-slate-300'
            }`}
          >
            <Brush className="h-3.5 w-3.5" />
            画笔涂抹
          </button>
          <button
            onClick={() =>
              setActionsByIdx((prev) => ({
                ...prev,
                [index]: (prev[index] || []).slice(0, -1),
              }))
            }
            disabled={currentActions.length === 0}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 text-slate-200 disabled:opacity-40"
          >
            <Undo2 className="h-3.5 w-3.5" />
            撤销
          </button>
          <button
            onClick={() => setActionsByIdx((prev) => ({ ...prev, [index]: [] }))}
            disabled={currentActions.length === 0}
            className="inline-flex items-center gap-1 rounded-lg bg-slate-800 px-3 py-1.5 text-slate-200 disabled:opacity-40"
          >
            <Eraser className="h-3.5 w-3.5" />
            重置
          </button>
        </div>

        <label className="inline-flex items-center gap-1.5 text-slate-300">
          <input
            type="checkbox"
            checked={saveRedactedOnly}
            onChange={(e) => setSaveRedactedOnly(e.target.checked)}
            className="rounded"
          />
          仅保留脱敏图（不上传原图）
        </label>
      </div>

      <div className="relative flex flex-1 items-center justify-center overflow-auto p-3">
        <canvas
          ref={canvasRef}
          onPointerDown={handlePointerDown}
          onPointerMove={handlePointerMove}
          onPointerUp={handlePointerUp}
          className="max-h-full max-w-full touch-none rounded border border-slate-700 bg-black object-contain"
        />
      </div>

      <div className="flex items-center justify-between border-t border-slate-800 bg-slate-900 px-4 py-3">
        <div className="flex items-center gap-2">
          {files.length > 1 && (
            <>
              <button
                onClick={() => setIndex((i) => Math.max(0, i - 1))}
                disabled={index === 0}
                className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs disabled:opacity-40"
              >
                上一张
              </button>
              <button
                onClick={() => setIndex((i) => Math.min(files.length - 1, i + 1))}
                disabled={index === files.length - 1}
                className="rounded-lg bg-slate-800 px-3 py-1.5 text-xs disabled:opacity-40"
              >
                下一张
              </button>
            </>
          )}
          <span className="text-xs text-slate-400">涂黑患者姓名、住院号、二维码后点击上传</span>
        </div>

        <button
          onClick={handleFinish}
          disabled={uploading}
          className="inline-flex items-center gap-1.5 rounded-xl bg-emerald-600 px-4 py-2 text-sm font-medium text-white hover:bg-emerald-700 disabled:opacity-50"
        >
          <Check className="h-4 w-4" />
          {uploading ? '上传处理中...' : `确认上传（${files.length} 张）`}
        </button>
      </div>
    </div>
  );
}
```

- [ ] **Step 2: Implement `frontend/src/components/ImageViewer.tsx`**

Create `frontend/src/components/ImageViewer.tsx`:

```tsx
import { useState } from 'react';
import { RefreshCw, RotateCw, Sparkles, Trash2, ZoomIn, ZoomOut } from 'lucide-react';
import type { OcrStatus, VisitImage } from '../api/types';

const OCR_BADGE: Record<OcrStatus, { text: string; cls: string }> = {
  pending: { text: '待提取', cls: 'bg-slate-700 text-slate-100' },
  processing: { text: '提取中', cls: 'bg-sky-600 text-white animate-pulse' },
  done: { text: '已提取', cls: 'bg-emerald-600 text-white' },
  failed: { text: '失败', cls: 'bg-rose-600 text-white' },
};

export function ImageViewer({
  images,
  selectedImageId,
  onSelectImage,
  onExtractSingle,
  onDeleteImage,
  extractingIds,
}: {
  images: VisitImage[];
  selectedImageId: number | null;
  onSelectImage: (id: number) => void;
  onExtractSingle: (id: number) => Promise<void>;
  onDeleteImage: (id: number) => Promise<void>;
  extractingIds: number[];
}) {
  const [zoom, setZoom] = useState(1);
  const [rotation, setRotation] = useState(0);

  const activeIndex = Math.max(0, images.findIndex((i) => i.id === selectedImageId));
  const active = images[activeIndex] || null;

  if (images.length === 0) {
    return (
      <div className="flex h-80 items-center justify-center rounded-2xl border border-dashed border-slate-300 bg-white text-sm text-slate-500">
        暂无病历图片，请点击上方「拍照采集」或「上传图片」
      </div>
    );
  }

  const isBusy = active ? extractingIds.includes(active.id) || active.ocr_status === 'processing' : false;

  return (
    <div className="flex flex-col gap-3">
      {active && (
        <div className="overflow-hidden rounded-2xl border border-slate-200 bg-slate-900">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 px-3 py-2 text-xs text-slate-200">
            <div className="flex items-center gap-2">
              <span className="font-medium">图 {activeIndex + 1}</span>
              <span className={`rounded px-1.5 py-0.5 ${OCR_BADGE[active.ocr_status].cls}`}>
                {OCR_BADGE[active.ocr_status].text}
              </span>
              {active.is_redacted && (
                <span className="rounded bg-emerald-950 px-1.5 py-0.5 text-emerald-300">已脱敏</span>
              )}
            </div>

            <div className="flex items-center gap-1">
              <button onClick={() => setZoom((z) => Math.max(0.5, z - 0.25))} className="rounded p-1.5 hover:bg-slate-800" title="缩小">
                <ZoomOut className="h-4 w-4" />
              </button>
              <span className="w-10 text-center">{Math.round(zoom * 100)}%</span>
              <button onClick={() => setZoom((z) => Math.min(3, z + 0.25))} className="rounded p-1.5 hover:bg-slate-800" title="放大">
                <ZoomIn className="h-4 w-4" />
              </button>
              <button onClick={() => setRotation((r) => (r + 90) % 360)} className="rounded p-1.5 hover:bg-slate-800" title="旋转90度">
                <RotateCw className="h-4 w-4" />
              </button>
              <button
                onClick={() => onExtractSingle(active.id)}
                disabled={isBusy}
                className="ml-1 inline-flex items-center gap-1 rounded-lg bg-sky-600 px-2.5 py-1 text-white hover:bg-sky-700 disabled:opacity-50"
              >
                {active.ocr_status === 'failed' ? <RefreshCw className="h-3.5 w-3.5" /> : <Sparkles className="h-3.5 w-3.5" />}
                {isBusy ? '提取中...' : active.ocr_status === 'failed' ? '重试提取' : 'AI 提取'}
              </button>
              <button
                onClick={() => onDeleteImage(active.id)}
                className="ml-1 rounded p-1.5 text-slate-400 hover:bg-rose-950 hover:text-rose-400"
                title="删除此图"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </div>
          </div>

          {active.ocr_status === 'failed' && active.ocr_error && (
            <div className="bg-rose-950/80 px-3 py-2 text-xs text-rose-200">
              提取失败：{active.ocr_error}
            </div>
          )}

          <div className="flex h-[420px] items-center justify-center overflow-auto p-3">
            <img
              src={active.url}
              alt={`图 ${activeIndex + 1}`}
              style={{
                transform: `scale(${zoom}) rotate(${rotation}deg)`,
                transformOrigin: 'center center',
              }}
              className="max-h-full max-w-full object-contain transition-transform duration-150"
            />
          </div>
        </div>
      )}

      <div className="flex gap-2 overflow-x-auto pb-1">
        {images.map((img, idx) => (
          <button
            key={img.id}
            onClick={() => {
              onSelectImage(img.id);
              setZoom(1);
              setRotation(0);
            }}
            className={`relative h-16 w-16 shrink-0 overflow-hidden rounded-xl border-2 ${
              img.id === active?.id ? 'border-sky-600' : 'border-slate-200'
            }`}
          >
            <img src={img.url} alt={`缩略图 ${idx + 1}`} className="h-full w-full object-cover" />
            <span className="absolute left-1 top-1 rounded bg-black/70 px-1 text-[10px] text-white">
              图{idx + 1}
            </span>
          </button>
        ))}
      </div>
    </div>
  );
}
```

- [ ] **Step 3: Commit Task 10**

```powershell
git add frontend\src\components\RedactionCanvas.tsx frontend\src\components\ImageViewer.tsx
git commit -m "feat(frontend): add irreversible RedactionCanvas and interactive ImageViewer"
```

---

### Task 11: Dynamic eCRF Form, Split-Screen Visit Workspace, Settings Page & App Router

**Files:**
- Create: `frontend/src/components/DynamicForm.tsx`
- Create: `frontend/src/pages/VisitWorkspacePage.tsx`
- Create: `frontend/src/pages/SettingsPage.tsx`
- Modify: `frontend/src/App.tsx`
- Modify: `frontend/src/main.tsx`

- [ ] **Step 1: Implement `frontend/src/components/DynamicForm.tsx`**

Create `frontend/src/components/DynamicForm.tsx`:

```tsx
import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Image as ImageIcon, Save, Sparkles } from 'lucide-react';
import type { CrfField, FieldValueRecord, VisitImage } from '../api/types';

function parseMultiselect(raw: string): string[] {
  if (!raw) return [];
  try {
    const arr = JSON.parse(raw);
    return Array.isArray(arr) ? arr.map(String) : [];
  } catch {
    return [];
  }
}

export function DynamicForm({
  fields,
  valuesMap,
  images,
  onJumpToImage,
  onSaveValues,
  onResolveConflict,
}: {
  fields: CrfField[];
  valuesMap: Record<string, FieldValueRecord>;
  images: VisitImage[];
  onJumpToImage: (imageId: number) => void;
  onSaveValues: (updates: Array<{ field_id: number; value: unknown }>) => Promise<void>;
  onResolveConflict: (fieldId: number, action: 'accept_conflict' | 'keep_current') => Promise<void>;
}) {
  const [draft, setDraft] = useState<Record<number, string>>({});
  const [dirty, setDirty] = useState(false);
  const [saving, setSaving] = useState(false);
  const [savedAt, setSavedAt] = useState('');

  useEffect(() => {
    const next: Record<number, string> = {};
    for (const f of fields) {
      next[f.id] = valuesMap[String(f.id)]?.value ?? '';
    }
    setDraft(next);
    setDirty(false);
  }, [fields, valuesMap]);

  const imageIndexMap = new Map<number, number>();
  images.forEach((img, idx) => imageIndexMap.set(img.id, idx + 1));

  const sections = Array.from(new Set(fields.map((f) => f.section)));

  const updateDraft = (fieldId: number, val: string) => {
    setDraft((prev) => ({ ...prev, [fieldId]: val }));
    setDirty(true);
  };

  const toggleMultiOption = (fieldId: number, option: string) => {
    const current = parseMultiselect(draft[fieldId] || '');
    const next = current.includes(option) ? current.filter((x) => x !== option) : [...current, option];
    updateDraft(fieldId, JSON.stringify(next));
  };

  const handleSave = async () => {
    setSaving(true);
    try {
      await onSaveValues(fields.map((f) => ({ field_id: f.id, value: draft[f.id] ?? '' })));
      setDirty(false);
      setSavedAt('已保存');
      setTimeout(() => setSavedAt(''), 1800);
    } finally {
      setSaving(false);
    }
  };

  if (fields.length === 0) {
    return (
      <div className="rounded-2xl border border-dashed border-slate-300 bg-white p-8 text-center text-sm text-slate-500">
        当前课题尚未配置任何字段，请先到「模板字段」页面添加。
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-4">
      <div className="sticky top-14 z-20 flex items-center justify-between rounded-xl border border-slate-200 bg-white/95 px-4 py-2.5 backdrop-blur">
        <span className="text-sm font-medium text-slate-700">
          {dirty ? '有未保存修改' : savedAt ? <span className="text-emerald-600">{savedAt}</span> : '表单已同步'}
        </span>
        <button
          onClick={handleSave}
          disabled={saving}
          className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-4 py-1.5 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-50"
        >
          <Save className="h-4 w-4" />
          {saving ? '保存中...' : '保存修改'}
        </button>
      </div>

      {sections.map((section) => (
        <div key={section} className="rounded-2xl border border-slate-200 bg-white p-4 shadow-sm">
          <h3 className="mb-3 border-b border-slate-100 pb-2 text-sm font-semibold text-slate-800">{section}</h3>
          <div className="space-y-4">
            {fields
              .filter((f) => f.section === section)
              .map((f) => {
                const record = valuesMap[String(f.id)];
                const val = draft[f.id] ?? '';
                const hasConflict = record?.conflict_value !== null && record?.conflict_value !== undefined;
                const isAi = record?.source === 'ai' && record?.value;
                const srcIdx = record?.source_image_id ? imageIndexMap.get(record.source_image_id) : undefined;
                const conflictIdx = record?.conflict_image_id ? imageIndexMap.get(record.conflict_image_id) : undefined;

                return (
                  <div
                    key={f.id}
                    className={`rounded-xl border p-3 ${
                      hasConflict
                        ? 'border-amber-300 bg-amber-50/40'
                        : isAi
                        ? 'border-sky-200 bg-sky-50/30'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <label className="text-sm font-medium text-slate-900">
                        {f.label}
                        {f.unit && <span className="ml-1 text-xs font-normal text-slate-500">({f.unit})</span>}
                      </label>

                      <div className="flex items-center gap-1.5">
                        {isAi && (
                          <button
                            type="button"
                            onClick={() => record.source_image_id && onJumpToImage(record.source_image_id)}
                            title={record.evidence ? `AI 原文依据：${record.evidence}` : '点击定位来源图片'}
                            className="inline-flex items-center gap-1 rounded-md bg-sky-100 px-2 py-0.5 text-xs font-medium text-sky-800 hover:bg-sky-200"
                          >
                            <Sparkles className="h-3 w-3" />
                            AI{srcIdx ? ` · 图${srcIdx}` : ''}
                            {record.source_image_id && <ImageIcon className="h-3 w-3" />}
                          </button>
                        )}
                        {record?.source === 'manual' && record.value && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-slate-100 px-2 py-0.5 text-xs text-slate-600">
                            <CheckCircle2 className="h-3 w-3 text-emerald-600" />
                            人工录入
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="mt-2">
                      {f.field_type === 'textarea' ? (
                        <textarea
                          rows={3}
                          value={val}
                          onChange={(e) => updateDraft(f.id, e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                        />
                      ) : f.field_type === 'select' ? (
                        <select
                          value={val}
                          onChange={(e) => updateDraft(f.id, e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                        >
                          <option value="">-- 请选择 --</option>
                          {f.options.map((opt) => (
                            <option key={opt} value={opt}>{opt}</option>
                          ))}
                          {val && !f.options.includes(val) && <option value={val}>{val} (AI提取)</option>}
                        </select>
                      ) : f.field_type === 'multiselect' ? (
                        <div className="flex flex-wrap gap-2">
                          {f.options.map((opt) => {
                            const selected = parseMultiselect(val).includes(opt);
                            return (
                              <button
                                key={opt}
                                type="button"
                                onClick={() => toggleMultiOption(f.id, opt)}
                                className={`rounded-lg border px-2.5 py-1 text-xs ${
                                  selected
                                    ? 'border-sky-600 bg-sky-600 text-white'
                                    : 'border-slate-300 bg-white text-slate-700'
                                }`}
                              >
                                {opt}
                              </button>
                            );
                          })}
                        </div>
                      ) : (
                        <input
                          type={f.field_type === 'date' ? 'date' : f.field_type === 'number' ? 'text' : 'text'}
                          inputMode={f.field_type === 'number' ? 'decimal' : undefined}
                          value={val}
                          onChange={(e) => updateDraft(f.id, e.target.value)}
                          className="w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-sm"
                        />
                      )}
                    </div>

                    {record?.evidence && (
                      <p className="mt-1.5 text-xs text-slate-500">原文依据：{record.evidence}</p>
                    )}

                    {hasConflict && (
                      <div className="mt-2.5 rounded-lg border border-amber-300 bg-amber-100/70 p-2.5 text-xs">
                        <div className="flex items-center gap-1.5 font-semibold text-amber-900">
                          <AlertTriangle className="h-4 w-4 shrink-0 text-amber-600" />
                          <span>
                            检测到冲突新值{conflictIdx ? `（图${conflictIdx}）` : ''}：
                            <span className="font-mono underline">{record.conflict_value}</span>
                          </span>
                        </div>
                        {record.conflict_evidence && (
                          <p className="mt-1 text-amber-800">新图依据：{record.conflict_evidence}</p>
                        )}
                        <div className="mt-2 flex gap-2">
                          <button
                            type="button"
                            onClick={() => onResolveConflict(f.id, 'accept_conflict')}
                            className="rounded-md bg-amber-600 px-2.5 py-1 font-medium text-white hover:bg-amber-700"
                          >
                            采纳新值
                          </button>
                          <button
                            type="button"
                            onClick={() => onResolveConflict(f.id, 'keep_current')}
                            className="rounded-md border border-amber-400 bg-white px-2.5 py-1 font-medium text-amber-900 hover:bg-amber-50"
                          >
                            保留当前
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })}
          </div>
        </div>
      ))}
    </div>
  );
}
```

- [ ] **Step 2: Implement `frontend/src/pages/VisitWorkspacePage.tsx`**

Create `frontend/src/pages/VisitWorkspacePage.tsx`:

```tsx
import { useCallback, useEffect, useRef, useState, type DragEvent } from 'react';
import { Link, useParams } from 'react-router-dom';
import { ArrowLeft, Camera, CheckCircle2, ImagePlus, Sparkles } from 'lucide-react';
import { api } from '../api/client';
import type { VisitDetailResponse, VisitStatus } from '../api/types';
import { DynamicForm } from '../components/DynamicForm';
import { ImageViewer } from '../components/ImageViewer';
import { RedactionCanvas } from '../components/RedactionCanvas';

const STATUS_LABEL: Record<VisitStatus, string> = {
  pending_extract: '待提取',
  pending_review: '待核对',
  verified: '已核对',
};

export function VisitWorkspacePage() {
  const { visitId } = useParams();
  const id = Number(visitId);

  const [detail, setDetail] = useState<VisitDetailResponse | null>(null);
  const [selectedImageId, setSelectedImageId] = useState<number | null>(null);
  const [mobileTab, setMobileTab] = useState<'images' | 'form'>('images');
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [defaultRedactedOnly, setDefaultRedactedOnly] = useState(true);
  const [extractingIds, setExtractingIds] = useState<number[]>([]);
  const [notice, setNotice] = useState<{ type: 'ok' | 'err'; text: string } | null>(null);

  const cameraInputRef = useRef<HTMLInputElement | null>(null);
  const albumInputRef = useRef<HTMLInputElement | null>(null);

  const load = useCallback(async () => {
    const [data, settings] = await Promise.all([api.getVisitDetail(id), api.getSettings()]);
    setDetail(data);
    setDefaultRedactedOnly(settings.save_redacted_only);
    setSelectedImageId((prev) => {
      if (prev && data.images.some((i) => i.id === prev)) return prev;
      return data.images[0]?.id ?? null;
    });
  }, [id]);

  useEffect(() => {
    load();
  }, [load]);

  const queueFiles = (fileList: FileList | null) => {
    if (!fileList || fileList.length === 0) return;
    setPendingFiles(Array.from(fileList));
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    queueFiles(e.dataTransfer.files);
  };

  const handleConfirmUpload = async (items: Array<{ blob: Blob; filename: string }>, isRedacted: boolean) => {
    const created = await api.uploadImages(id, items, isRedacted);
    setPendingFiles([]);
    await load();
    if (created[0]) setSelectedImageId(created[0].id);
  };

  const handleExtract = async (imageIds?: number[]) => {
    if (!detail) return;
    const targets =
      imageIds ||
      detail.images.filter((i) => i.ocr_status === 'pending' || i.ocr_status === 'failed').map((i) => i.id);
    if (targets.length === 0) return;

    setExtractingIds(targets);
    setNotice(null);
    try {
      const res = await api.extractVisit(id, targets);
      const okCount = res.results.filter((r) => r.status === 'done').length;
      const failCount = res.results.filter((r) => r.status === 'failed').length;
      const firstErr = res.results.find((r) => r.status === 'failed')?.error;
      setNotice({
        type: failCount > 0 ? 'err' : 'ok',
        text:
          failCount > 0
            ? `完成 ${okCount} 张，失败 ${failCount} 张：${firstErr || '请查看图片错误提示'}`
            : `AI 提取完成（${okCount} 张图片已合并至表单，请逐项核对）`,
      });
      await load();
    } catch (err) {
      setNotice({ type: 'err', text: err instanceof Error ? err.message : '提取请求失败' });
    } finally {
      setExtractingIds([]);
    }
  };

  const handleStatusChange = async (nextStatus: VisitStatus) => {
    if (!detail) return;
    if (nextStatus === 'verified') {
      const unresolved = Object.values(detail.values).filter((v) => v.conflict_value !== null).length;
      if (unresolved > 0 && !window.confirm(`当前仍有 ${unresolved} 项冲突未裁决，确定标记为已核对吗？`)) {
        return;
      }
    }
    await api.updateVisit(id, { status: nextStatus });
    await load();
  };

  if (!detail) {
    return <div className="rounded-xl bg-white p-8 text-center text-sm text-slate-500">正在加载访视工作台...</div>;
  }

  const pendingOrFailedCount = detail.images.filter((i) => i.ocr_status === 'pending' || i.ocr_status === 'failed').length;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-slate-200 bg-white px-4 py-3 shadow-sm">
        <div className="flex items-center gap-3">
          <Link
            to={`/studies/${detail.patient.study_id}/patients`}
            className="rounded-lg border border-slate-200 p-2 hover:bg-slate-50"
          >
            <ArrowLeft className="h-4 w-4" />
          </Link>
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-mono font-bold text-slate-900">{detail.patient.case_code}</span>
              <span className="rounded-md bg-sky-50 px-2 py-0.5 text-xs font-medium text-sky-800">
                {detail.visit.visit_name}
              </span>
              <span className="text-xs text-slate-400">{detail.patient.study_name}</span>
            </div>
            <p className="text-xs text-slate-500">
              {detail.images.length} 张病历图 · 状态：{STATUS_LABEL[detail.visit.status]}
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => handleExtract()}
            disabled={pendingOrFailedCount === 0 || extractingIds.length > 0}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-3.5 py-2 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-40"
          >
            <Sparkles className="h-4 w-4" />
            {extractingIds.length > 0
              ? 'AI 提取中...'
              : pendingOrFailedCount > 0
              ? `一键提取 (${pendingOrFailedCount})`
              : '全部已提取'}
          </button>

          <button
            onClick={() =>
              handleStatusChange(detail.visit.status === 'verified' ? 'pending_review' : 'verified')
            }
            className={`inline-flex items-center gap-1.5 rounded-xl px-3.5 py-2 text-sm font-medium ${
              detail.visit.status === 'verified'
                ? 'bg-emerald-600 text-white hover:bg-emerald-700'
                : 'border border-emerald-300 bg-emerald-50 text-emerald-800 hover:bg-emerald-100'
            }`}
          >
            <CheckCircle2 className="h-4 w-4" />
            {detail.visit.status === 'verified' ? '已核对（点击重开）' : '标记已核对'}
          </button>
        </div>
      </div>

      {notice && (
        <div
          className={`rounded-xl border px-4 py-2.5 text-sm ${
            notice.type === 'err'
              ? 'border-rose-200 bg-rose-50 text-rose-800'
              : 'border-emerald-200 bg-emerald-50 text-emerald-800'
          }`}
        >
          {notice.text}
        </div>
      )}

      {/* Mobile Tab Switcher */}
      <div className="grid grid-cols-2 gap-2 lg:hidden">
        <button
          onClick={() => setMobileTab('images')}
          className={`rounded-xl py-2.5 text-sm font-medium ${
            mobileTab === 'images' ? 'bg-sky-600 text-white' : 'border border-slate-200 bg-white text-slate-700'
          }`}
        >
          拍照与图片 ({detail.images.length})
        </button>
        <button
          onClick={() => setMobileTab('form')}
          className={`rounded-xl py-2.5 text-sm font-medium ${
            mobileTab === 'form' ? 'bg-sky-600 text-white' : 'border border-slate-200 bg-white text-slate-700'
          }`}
        >
          表单核对 ({detail.fields.length})
        </button>
      </div>

      <div className="grid grid-cols-1 gap-5 lg:grid-cols-2">
        {/* Left column: capture + viewer */}
        <div
          onDragOver={(e) => e.preventDefault()}
          onDrop={handleDrop}
          className={`space-y-3 ${mobileTab === 'images' ? 'block' : 'hidden lg:block'}`}
        >
          <div className="grid grid-cols-2 gap-2">
            <button
              onClick={() => cameraInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-2 rounded-xl bg-slate-900 px-4 py-3 text-sm font-medium text-white hover:bg-slate-800"
            >
              <Camera className="h-4 w-4" />
              拍照采集
            </button>
            <button
              onClick={() => albumInputRef.current?.click()}
              className="inline-flex items-center justify-center gap-2 rounded-xl border border-slate-300 bg-white px-4 py-3 text-sm font-medium text-slate-700 hover:bg-slate-50"
            >
              <ImagePlus className="h-4 w-4" />
              相册 / 拖入图片
            </button>

            <input
              ref={cameraInputRef}
              type="file"
              accept="image/*"
              capture="environment"
              multiple
              className="hidden"
              onChange={(e) => {
                queueFiles(e.target.files);
                e.target.value = '';
              }}
            />
            <input
              ref={albumInputRef}
              type="file"
              accept="image/*"
              multiple
              className="hidden"
              onChange={(e) => {
                queueFiles(e.target.files);
                e.target.value = '';
              }}
            />
          </div>

          <ImageViewer
            images={detail.images}
            selectedImageId={selectedImageId}
            onSelectImage={setSelectedImageId}
            onExtractSingle={(imgId) => handleExtract([imgId])}
            onDeleteImage={async (imgId) => {
              if (!window.confirm('确定删除这张病历图片吗？已保存的字段值将保留。')) return;
              await api.deleteImage(imgId);
              await load();
            }}
            extractingIds={extractingIds}
          />
        </div>

        {/* Right column: eCRF Dynamic Form */}
        <div className={mobileTab === 'form' ? 'block' : 'hidden lg:block'}>
          <DynamicForm
            fields={detail.fields}
            valuesMap={detail.values}
            images={detail.images}
            onJumpToImage={(imgId) => {
              setSelectedImageId(imgId);
              setMobileTab('images');
            }}
            onSaveValues={async (updates) => {
              await api.saveValues(id, updates);
              await load();
            }}
            onResolveConflict={async (fieldId, action) => {
              await api.resolveConflict(id, fieldId, action);
              await load();
            }}
          />
        </div>
      </div>

      {pendingFiles.length > 0 && (
        <RedactionCanvas
          files={pendingFiles}
          defaultRedactedOnly={defaultRedactedOnly}
          onCancel={() => setPendingFiles([])}
          onConfirmUpload={handleConfirmUpload}
        />
      )}
    </div>
  );
}
```

- [ ] **Step 3: Implement `frontend/src/pages/SettingsPage.tsx`**

Create `frontend/src/pages/SettingsPage.tsx`:

```tsx
import { useEffect, useState, type FormEvent } from 'react';
import { QRCodeSVG } from 'qrcode.react';
import { CheckCircle2, PlugZap, Save, Shield, Smartphone } from 'lucide-react';
import { api } from '../api/client';
import type { NetworkInfo } from '../api/types';

const PROVIDER_PRESETS = [
  { label: '通义千问 (DashScope)', baseUrl: 'https://dashscope.aliyuncs.com/compatible-mode/v1', model: 'qwen-vl-max' },
  { label: 'OpenAI 官方', baseUrl: 'https://api.openai.com/v1', model: 'gpt-4o' },
  { label: '本地 Ollama', baseUrl: 'http://127.0.0.1:11434/v1', model: 'qwen2.5vl:7b' },
];

export function SettingsPage() {
  const [baseUrl, setBaseUrl] = useState('');
  const [apiKey, setApiKey] = useState('');
  const [hasApiKey, setHasApiKey] = useState(false);
  const [modelName, setModelName] = useState('');
  const [maxEdge, setMaxEdge] = useState(2048);
  const [saveRedactedOnly, setSaveRedactedOnly] = useState(true);
  const [passcode, setPasscode] = useState('');
  const [passcodeEnabled, setPasscodeEnabled] = useState(false);
  const [netInfo, setNetInfo] = useState<NetworkInfo | null>(null);

  const [saving, setSaving] = useState(false);
  const [testing, setTesting] = useState(false);
  const [feedback, setFeedback] = useState<{ ok: boolean; msg: string } | null>(null);

  useEffect(() => {
    Promise.all([api.getSettings(), api.networkInfo()]).then(([s, net]) => {
      setBaseUrl(s.ai_base_url);
      setApiKey(s.ai_api_key_masked);
      setHasApiKey(s.has_api_key);
      setModelName(s.ai_model_name);
      setMaxEdge(s.max_image_edge);
      setSaveRedactedOnly(s.save_redacted_only);
      setPasscodeEnabled(s.passcode_enabled);
      setNetInfo(net);
    });
  }, []);

  const handleSave = async (e: FormEvent) => {
    e.preventDefault();
    setSaving(true);
    setFeedback(null);
    try {
      const payload: Record<string, unknown> = {
        ai_base_url: baseUrl,
        ai_model_name: modelName,
        max_image_edge: Number(maxEdge) || 2048,
        save_redacted_only: saveRedactedOnly,
      };
      if (apiKey.trim() && !apiKey.includes('****')) {
        payload.ai_api_key = apiKey.trim();
      }
      if (passcode !== '') {
        payload.access_passcode = passcode;
      }
      const updated = await api.updateSettings(payload);
      setApiKey(updated.ai_api_key_masked);
      setHasApiKey(updated.has_api_key);
      setPasscodeEnabled(updated.passcode_enabled);
      setPasscode('');
      setFeedback({ ok: true, msg: '配置已保存' });
    } catch (err) {
      setFeedback({ ok: false, msg: err instanceof Error ? err.message : '保存失败' });
    } finally {
      setSaving(false);
    }
  };

  const handleClearPasscode = async () => {
    await api.updateSettings({ access_passcode: '' });
    setPasscodeEnabled(false);
    setPasscode('');
    setFeedback({ ok: true, msg: '已关闭访问口令保护' });
  };

  const handleTestAi = async () => {
    setTesting(true);
    setFeedback(null);
    try {
      const res = await api.testAi({
        ai_base_url: baseUrl,
        ai_api_key: apiKey,
        ai_model_name: modelName,
      });
      setFeedback({ ok: true, msg: res.message });
    } catch (err) {
      setFeedback({ ok: false, msg: err instanceof Error ? err.message : '连接测试失败' });
    } finally {
      setTesting(false);
    }
  };

  const lanUrl = netInfo?.urls[0] || netInfo?.local_url || '';

  return (
    <div className="mx-auto max-w-3xl space-y-6">
      <h1 className="text-xl font-bold text-slate-900">系统设置与连接手机</h1>

      <form onSubmit={handleSave} className="space-y-6">
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-100 pb-3">
            <h2 className="font-semibold text-slate-900">多模态 AI 模型配置（OpenAI 兼容接口）</h2>
            <div className="flex flex-wrap gap-1.5">
              {PROVIDER_PRESETS.map((p) => (
                <button
                  key={p.label}
                  type="button"
                  onClick={() => {
                    setBaseUrl(p.baseUrl);
                    setModelName(p.model);
                  }}
                  className="rounded-lg border border-slate-200 px-2.5 py-1 text-xs text-slate-600 hover:bg-slate-50"
                >
                  {p.label}
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div className="sm:col-span-2">
              <label className="text-xs font-medium text-slate-700">API Base URL</label>
              <input
                value={baseUrl}
                onChange={(e) => setBaseUrl(e.target.value)}
                placeholder="https://dashscope.aliyuncs.com/compatible-mode/v1"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-slate-700">
                API Key {hasApiKey ? '（已保存，留空或保持掩码则不修改）' : ''}
              </label>
              <input
                type="password"
                value={apiKey}
                onChange={(e) => setApiKey(e.target.value)}
                placeholder="sk-..."
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-slate-700">视觉模型名称</label>
              <input
                value={modelName}
                onChange={(e) => setModelName(e.target.value)}
                placeholder="qwen-vl-max / gpt-4o / gemini-2.5-flash"
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 font-mono text-sm"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3 pt-1">
            <button
              type="button"
              onClick={handleTestAi}
              disabled={testing}
              className="inline-flex items-center gap-1.5 rounded-xl border border-sky-200 bg-sky-50 px-4 py-2 text-sm font-medium text-sky-700 hover:bg-sky-100 disabled:opacity-50"
            >
              <PlugZap className="h-4 w-4" />
              {testing ? '测试中...' : '测试 AI 连通性'}
            </button>
          </div>
        </div>

        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm space-y-4">
          <div className="flex items-center gap-2 border-b border-slate-100 pb-3 font-semibold text-slate-900">
            <Shield className="h-4 w-4 text-emerald-600" />
            <span>隐私脱敏与安全设置</span>
          </div>

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2">
            <div>
              <label className="text-xs font-medium text-slate-700">图片长边压缩上限 (px)</label>
              <input
                type="number"
                min={512}
                max={4096}
                value={maxEdge}
                onChange={(e) => setMaxEdge(Number(e.target.value))}
                className="mt-1 w-full rounded-xl border border-slate-300 px-3 py-2 text-sm"
              />
            </div>

            <div>
              <label className="text-xs font-medium text-slate-700">
                局域网访问口令 {passcodeEnabled ? '（当前已启用）' : '（当前未启用）'}
              </label>
              <div className="mt-1 flex gap-2">
                <input
                  type="password"
                  value={passcode}
                  onChange={(e) => setPasscode(e.target.value)}
                  placeholder={passcodeEnabled ? '输入新口令以修改' : '留空表示免密访问'}
                  className="flex-1 rounded-xl border border-slate-300 px-3 py-2 text-sm"
                />
                {passcodeEnabled && (
                  <button
                    type="button"
                    onClick={handleClearPasscode}
                    className="rounded-xl border border-slate-300 px-3 py-2 text-xs text-slate-600 hover:bg-slate-50"
                  >
                    关闭口令
                  </button>
                )}
              </div>
            </div>
          </div>

          <label className="flex items-center gap-2 text-sm text-slate-700">
            <input
              type="checkbox"
              checked={saveRedactedOnly}
              onChange={(e) => setSaveRedactedOnly(e.target.checked)}
              className="rounded"
            />
            默认开启「仅保留脱敏图」（拍照打码后仅上传脱敏图，原图不落盘）
          </label>
        </div>

        {feedback && (
          <div
            className={`flex items-center gap-2 rounded-xl border px-4 py-2.5 text-sm ${
              feedback.ok
                ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
                : 'border-rose-200 bg-rose-50 text-rose-800'
            }`}
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{feedback.msg}</span>
          </div>
        )}

        <div className="flex justify-end">
          <button
            type="submit"
            disabled={saving}
            className="inline-flex items-center gap-1.5 rounded-xl bg-sky-600 px-5 py-2.5 text-sm font-medium text-white hover:bg-sky-700 disabled:opacity-50"
          >
            <Save className="h-4 w-4" />
            {saving ? '保存中...' : '保存全部设置'}
          </button>
        </div>
      </form>

      {lanUrl && (
        <div className="rounded-2xl border border-slate-200 bg-white p-5 shadow-sm">
          <div className="flex items-center gap-2 font-semibold text-slate-900">
            <Smartphone className="h-4 w-4 text-sky-600" />
            <span>局域网手机访问地址</span>
          </div>
          <div className="mt-4 flex flex-col items-center gap-4 sm:flex-row">
            <div className="rounded-xl border border-slate-200 p-3">
              <QRCodeSVG value={lanUrl} size={132} />
            </div>
            <div className="space-y-1 text-sm text-slate-600">
              <p>同 Wi-Fi 下使用手机扫码打开：</p>
              {netInfo?.urls.map((u) => (
                <div key={u} className="font-mono text-xs text-sky-700">{u}</div>
              ))}
              <p className="pt-1 text-xs text-slate-400">
                提示：在手机浏览器中点击「添加到主屏幕」，即可像原生 App 一样全屏快速打开拍照。
              </p>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
```

- [ ] **Step 4: Wire routes in `frontend/src/App.tsx` and check `frontend/src/main.tsx`**

Update `frontend/src/App.tsx`:

```tsx
import { useEffect, useState } from 'react';
import { BrowserRouter, Navigate, Route, Routes } from 'react-router-dom';
import { api, setUnauthorizedHandler } from './api/client';
import { Layout } from './components/Layout';
import { PasscodeGate } from './components/PasscodeGate';
import { PatientsPage } from './pages/PatientsPage';
import { SettingsPage } from './pages/SettingsPage';
import { StudiesPage } from './pages/StudiesPage';
import { StudySchemaPage } from './pages/StudySchemaPage';
import { VisitWorkspacePage } from './pages/VisitWorkspacePage';

export function App() {
  const [locked, setLocked] = useState(false);
  const [ready, setReady] = useState(false);

  useEffect(() => {
    setUnauthorizedHandler(() => setLocked(true));
    api
      .health()
      .then(async (h) => {
        if (h.passcode_required) {
          try {
            await api.listStudies();
            setLocked(false);
          } catch {
            setLocked(true);
          }
        }
      })
      .finally(() => setReady(true));
  }, []);

  if (!ready) {
    return <div className="flex min-h-screen items-center justify-center text-sm text-slate-500">正在初始化...</div>;
  }

  if (locked) {
    return <PasscodeGate onSuccess={() => setLocked(false)} />;
  }

  return (
    <BrowserRouter>
      <Layout>
        <Routes>
          <Route path="/" element={<StudiesPage />} />
          <Route path="/studies/:studyId/schema" element={<StudySchemaPage />} />
          <Route path="/studies/:studyId/patients" element={<PatientsPage />} />
          <Route path="/visits/:visitId" element={<VisitWorkspacePage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="*" element={<Navigate to="/" replace />} />
        </Routes>
      </Layout>
    </BrowserRouter>
  );
}

export default App;
```

- [ ] **Step 5: Run TypeScript type check and Vite production build**

```powershell
cd frontend
npx tsc --noEmit
npm run build
```

Expected: Zero TypeScript errors, `frontend/dist/index.html` and `frontend/dist/assets/*` produced cleanly.

- [ ] **Step 6: Commit Task 11**

```powershell
git add frontend\
git commit -m "feat(frontend): add DynamicForm, split-screen VisitWorkspace, SettingsPage, and routing"
```

---

### Task 12: One-Click Windows Launchers, README & End-to-End Smoke Verification

**Files:**
- Create: `start.ps1`
- Create: `start.bat`
- Create: `README.md`

- [ ] **Step 1: Create `start.ps1`, `start.bat`, and `README.md`**

Create `start.ps1`:

```powershell
$ErrorActionPreference = "Stop"
$Root = Split-Path -Parent $MyInvocation.MyCommand.Path
Set-Location $Root

if (-not (Test-Path ".venv\Scripts\python.exe")) {
    Write-Host "[1/3] Creating Python virtual environment..." -ForegroundColor Cyan
    python -m venv .venv
    & .\.venv\Scripts\python.exe -m pip install --upgrade pip
    & .\.venv\Scripts\python.exe -m pip install -r backend\requirements.txt
}

if (-not (Test-Path "frontend\dist\index.html")) {
    Write-Host "[2/3] Building frontend production bundle..." -ForegroundColor Cyan
    Push-Location frontend
    if (-not (Test-Path "node_modules")) {
        npm install
    }
    npm run build
    Pop-Location
}

$Port = 8000
$LanIps = Get-NetIPAddress -AddressFamily IPv4 -ErrorAction SilentlyContinue |
    Where-Object { $_.IPAddress -notlike "127.*" -and $_.IPAddress -notlike "169.254.*" } |
    Select-Object -ExpandProperty IPAddress

Write-Host ""
Write-Host "=== CaseVault 病例采集助手已启动 ===" -ForegroundColor Green
Write-Host "电脑本机访问: http://127.0.0.1:$Port"
foreach ($ip in $LanIps) {
    Write-Host "手机局域网访问: http://${ip}:$Port" -ForegroundColor Yellow
}
Write-Host "按 Ctrl+C 停止服务"
Write-Host ""

$env:PYTHONPATH = "$Root\backend"
& .\.venv\Scripts\python.exe -m uvicorn app.main:app --host 0.0.0.0 --port $Port
```

Create `start.bat`:

```bat
@echo off
chcp 65001 >nul
powershell -NoProfile -ExecutionPolicy Bypass -File "%~dp0start.ps1"
pause
```

Create `README.md`:

```markdown
# CaseVault · 病例采集助手

面向个人临床医生与小型科研课题组的病例拍照采集、端侧隐私涂黑脱敏、视觉大模型 AI 提取与科研表格导出工具（响应式 Web / PWA）。

## 快速启动（Windows）

双击根目录 `start.bat`，或在终端运行：

```powershell
.\start.ps1
```

启动后：
1. 电脑浏览器打开 `http://127.0.0.1:8000`；
2. 点击右上角 **「连接手机」**，用同一 Wi-Fi 下的手机扫码即可直接调用原生相机拍照上传并添加到主屏幕；
3. 前往 **「设置」** 填写你的 OpenAI 兼容多模态模型地址与 API Key（支持通义千问 `qwen-vl-max`、OpenAI `gpt-4o`、Gemini 或本地 Ollama）。

## 数据与隐私存储

- 数据库：`data/casevault.db`（本地 SQLite）
- 病例图片：`data/uploads/`（默认开启端侧 Canvas 涂黑脱敏后再上传，未打码原图不落盘）

## 运行自动化测试

```powershell
.\.venv\Scripts\python.exe -m pytest backend\tests -v
cd frontend; npx tsc --noEmit; npm run build
```
```

- [ ] **Step 2: Run full backend test suite + frontend typecheck & build**

```powershell
.\.venv\Scripts\python.exe -m pytest backend\tests -v
cd frontend; npx tsc --noEmit; npm run build; cd ..
```

Expected: All backend tests pass (`17 passed`), `tsc --noEmit` exits 0, `npm run build` exits 0.

- [ ] **Step 3: Run single-process SPA + API smoke check via FastAPI TestClient against real `frontend/dist`**

```powershell
.\.venv\Scripts\python.exe -c "import os, tempfile; from fastapi.testclient import TestClient; import sys; sys.path.insert(0, 'backend'); os.environ['CASEVAULT_DATA_DIR'] = tempfile.mkdtemp(); from app.main import create_app; c = TestClient(create_app()); r1 = c.get('/'); assert r1.status_code == 200 and 'CaseVault' in r1.text; r2 = c.get('/api/health'); assert r2.status_code == 200 and r2.json()['ok'] is True; print('SMOKE_OK')"
```

Expected: Prints `SMOKE_OK` with exit code 0.

- [ ] **Step 4: Commit Task 12**

```powershell
git add start.ps1 start.bat README.md
git commit -m "chore: add Windows one-click launchers and README"
```
