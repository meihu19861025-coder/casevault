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
    """Resolved filesystem paths for CaseVault data, SQLite DB, and uploads."""

    data_dir: Path
    db_path: Path
    uploads_dir: Path


def get_settings_paths() -> AppPaths:
    """Return resolved application data paths, honoring CASEVAULT_DATA_DIR."""
    override = os.environ.get("CASEVAULT_DATA_DIR", "").strip()
    data_dir = (
        Path(override).expanduser().resolve() if override else (PROJECT_ROOT / "data")
    )
    uploads_dir = data_dir / "uploads"
    db_path = data_dir / "casevault.db"
    return AppPaths(data_dir=data_dir, db_path=db_path, uploads_dir=uploads_dir)
