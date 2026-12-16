from __future__ import annotations

import hmac
import os
import socket
import sqlite3
from typing import Any

from fastapi import APIRouter, HTTPException, Response

from app.auth import (
    COOKIE_NAME,
    compute_access_token,
    get_or_create_auth_secret,
    is_masked_placeholder,
    mask_api_key,
)
from app.db import get_connection
from app.schemas import LoginRequest, SettingsUpdate, TestAIRequest
from app.services.ai_extractor import AIExtractionError, test_ai_connection

router = APIRouter(prefix="/api", tags=["system"])


def _load_settings_map(conn: sqlite3.Connection) -> dict[str, str]:
    rows = conn.execute("SELECT key, value FROM app_settings").fetchall()
    return {str(row["key"]): str(row["value"]) for row in rows}


def _format_settings_response(settings_map: dict[str, str]) -> dict[str, Any]:
    raw_api_key = settings_map.get("ai_api_key", "")
    raw_passcode = settings_map.get("access_passcode", "")
    try:
        max_edge = int(settings_map.get("max_image_edge", "2048"))
    except ValueError:
        max_edge = 2048
    save_redacted = settings_map.get("save_redacted_only", "true").lower() == "true"

    return {
        "ai_base_url": settings_map.get("ai_base_url", ""),
        "ai_api_key": mask_api_key(raw_api_key),
        "has_ai_api_key": bool(raw_api_key.strip()),
        "ai_model_name": settings_map.get("ai_model_name", ""),
        "max_image_edge": max_edge,
        "save_redacted_only": save_redacted,
        "has_access_passcode": bool(raw_passcode),
    }


def _discover_lan_ips() -> list[str]:
    ips: list[str] = []
    seen: set[str] = set()

    def _add(ip: str) -> None:
        cleaned = ip.strip()
        if cleaned and not cleaned.startswith("127.") and cleaned not in seen:
            seen.add(cleaned)
            ips.append(cleaned)

    try:
        sock = socket.socket(socket.AF_INET, socket.SOCK_DGRAM)
        try:
            sock.connect(("8.8.8.8", 80))
            _add(sock.getsockname()[0])
        finally:
            sock.close()
    except OSError:
        pass

    try:
        for info in socket.getaddrinfo(socket.gethostname(), None, socket.AF_INET):
            addr = info[4][0]
            if isinstance(addr, str):
                _add(addr)
    except OSError:
        pass

    return ips


@router.get("/health")
def health_check() -> dict[str, Any]:
    """Return service health and whether passcode authentication is enabled."""
    with get_connection() as conn:
        row = conn.execute(
            "SELECT value FROM app_settings WHERE key = 'access_passcode'",
        ).fetchone()
        passcode = str(row["value"]) if row is not None else ""
    return {
        "status": "ok",
        "passcode_required": bool(passcode),
    }


@router.post("/auth/login")
def login(body: LoginRequest, response: Response) -> dict[str, Any]:
    """Validate access passcode, issue HMAC token, and set HTTP-only cookie."""
    with get_connection() as conn:
        row = conn.execute(
            "SELECT value FROM app_settings WHERE key = 'access_passcode'",
        ).fetchone()
        passcode = str(row["value"]) if row is not None else ""
        if passcode and not hmac.compare_digest(body.passcode, passcode):
            raise HTTPException(status_code=401, detail="访问口令不正确")

        secret = get_or_create_auth_secret(conn)
        token = compute_access_token(passcode, secret) if passcode else ""

    if token:
        response.set_cookie(
            key=COOKIE_NAME,
            value=token,
            httponly=True,
            samesite="lax",
            path="/",
        )
    return {
        "ok": True,
        "token": token,
        "passcode_required": bool(passcode),
    }


@router.post("/auth/logout")
def logout(response: Response) -> dict[str, bool]:
    """Clear the access token cookie."""
    response.delete_cookie(key=COOKIE_NAME, path="/")
    return {"ok": True}


@router.get("/network-info")
def network_info() -> dict[str, Any]:
    """Return local server port and reachable LAN URLs for mobile upload."""
    raw_port = os.environ.get("CASEVAULT_PORT", "8000").strip()
    try:
        port = int(raw_port)
    except ValueError:
        port = 8000

    lan_ips = _discover_lan_ips()
    return {
        "port": port,
        "lan_ips": lan_ips,
        "urls": [f"http://{ip}:{port}" for ip in lan_ips],
        "local_url": f"http://127.0.0.1:{port}",
    }


@router.get("/settings")
def get_settings() -> dict[str, Any]:
    """Return application settings with API key masked and passcode hidden."""
    with get_connection() as conn:
        settings_map = _load_settings_map(conn)
    return _format_settings_response(settings_map)


@router.put("/settings")
def update_settings(body: SettingsUpdate) -> dict[str, Any]:
    """Update application settings while preserving existing API key on blank/masked values."""
    updates: list[tuple[str, str]] = []
    if body.ai_base_url is not None:
        updates.append(("ai_base_url", body.ai_base_url.strip()))
    if body.ai_api_key is not None:
        cleaned_key = body.ai_api_key.strip()
        if cleaned_key and not is_masked_placeholder(cleaned_key):
            updates.append(("ai_api_key", cleaned_key))
    if body.ai_model_name is not None:
        updates.append(("ai_model_name", body.ai_model_name.strip()))
    if body.max_image_edge is not None:
        updates.append(("max_image_edge", str(body.max_image_edge)))
    if body.save_redacted_only is not None:
        updates.append(("save_redacted_only", "true" if body.save_redacted_only else "false"))
    if body.access_passcode is not None:
        updates.append(("access_passcode", body.access_passcode))

    with get_connection() as conn:
        if updates:
            conn.executemany(
                """
                INSERT INTO app_settings (key, value, updated_at)
                VALUES (?, ?, datetime('now', 'localtime'))
                ON CONFLICT(key) DO UPDATE SET
                    value = excluded.value,
                    updated_at = datetime('now', 'localtime')
                """,
                updates,
            )
            conn.commit()
        settings_map = _load_settings_map(conn)
    return _format_settings_response(settings_map)


@router.post("/settings/test-ai")
def test_ai_settings(body: TestAIRequest | None = None) -> dict[str, Any]:
    """Test AI connectivity using request overrides or persisted settings."""
    with get_connection() as conn:
        settings_map = _load_settings_map(conn)

    base_url = (
        body.ai_base_url.strip()
        if body is not None and body.ai_base_url is not None
        else settings_map.get("ai_base_url", "")
    )
    model_name = (
        body.ai_model_name.strip()
        if body is not None and body.ai_model_name is not None
        else settings_map.get("ai_model_name", "")
    )
    api_key = settings_map.get("ai_api_key", "")
    if body is not None and body.ai_api_key is not None:
        candidate = body.ai_api_key.strip()
        if candidate and not is_masked_placeholder(candidate):
            api_key = candidate

    try:
        return test_ai_connection(
            base_url=base_url,
            api_key=api_key,
            model_name=model_name,
        )
    except AIExtractionError as exc:
        raise HTTPException(status_code=exc.http_status, detail=exc.user_message) from exc
