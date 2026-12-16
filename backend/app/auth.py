from __future__ import annotations

import hashlib
import hmac
import secrets
import sqlite3

from fastapi import Request

from app.db import get_connection

COOKIE_NAME = "casevault_token"
_AUTH_SECRET_KEY = "_auth_secret"
_EXEMPT_PATHS = {"/api/health", "/api/auth/login"}


def mask_api_key(key: str) -> str:
    """Return a masked representation of an API key, preserving prefix and last 4 chars."""
    cleaned = (key or "").strip()
    if not cleaned:
        return ""
    if len(cleaned) <= 7:
        return "****"
    return f"{cleaned[:3]}****{cleaned[-4:]}"


def is_masked_placeholder(value: str) -> bool:
    """Return True if the submitted API key value looks like a masked placeholder."""
    return "****" in (value or "")


def compute_access_token(passcode: str, secret: str) -> str:
    """Compute an HMAC-SHA256 access token from the passcode and per-install secret."""
    return hmac.new(
        secret.encode("utf-8"),
        passcode.encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()


def get_or_create_auth_secret(conn: sqlite3.Connection) -> str:
    """Fetch or lazily generate the per-installation HMAC signing secret in app_settings."""
    row = conn.execute(
        "SELECT value FROM app_settings WHERE key = ?",
        (_AUTH_SECRET_KEY,),
    ).fetchone()
    if row is not None and str(row["value"]).strip():
        return str(row["value"]).strip()

    secret = secrets.token_hex(32)
    conn.execute(
        """
        INSERT INTO app_settings (key, value, updated_at)
        VALUES (?, ?, datetime('now', 'localtime'))
        ON CONFLICT(key) DO NOTHING
        """,
        (_AUTH_SECRET_KEY, secret),
    )
    conn.commit()
    row = conn.execute(
        "SELECT value FROM app_settings WHERE key = ?",
        (_AUTH_SECRET_KEY,),
    ).fetchone()
    return str(row["value"]).strip() if row is not None else secret


def verify_access_request(request: Request) -> bool:
    """Verify whether an incoming HTTP request is authorized to access protected /api/* routes."""
    path = request.url.path
    if not path.startswith("/api/"):
        return True
    if request.method == "OPTIONS" or path in _EXEMPT_PATHS:
        return True

    with get_connection() as conn:
        row = conn.execute(
            "SELECT value FROM app_settings WHERE key = 'access_passcode'",
        ).fetchone()
        passcode = str(row["value"]) if row is not None else ""
        if not passcode:
            return True

        secret = get_or_create_auth_secret(conn)

    expected = compute_access_token(passcode, secret)
    provided = request.headers.get("X-Access-Token") or request.cookies.get(COOKIE_NAME) or ""
    if not provided:
        return False
    return hmac.compare_digest(provided, expected)
