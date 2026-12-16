from __future__ import annotations

from urllib.parse import quote

from fastapi import APIRouter, HTTPException, Query
from fastapi.responses import Response

from app.db import get_connection
from app.services.exporter import export_study_data

router = APIRouter(prefix="/api", tags=["export"])


@router.get("/studies/{study_id}/export")
def export_study(
    study_id: int,
    format: str = Query("xlsx"),
    layout: str = Query("wide"),
    status: str = Query("all"),
) -> Response:
    """Export study data in wide/long Excel (.xlsx) or CSV (.csv) format."""
    with get_connection() as conn:
        try:
            content_bytes, media_type, filename = export_study_data(
                conn,
                study_id=study_id,
                fmt=format,
                layout=layout,
                status=status,
            )
        except ValueError as exc:
            message = str(exc)
            status_code = 404 if "not found" in message else 400
            raise HTTPException(status_code=status_code, detail=message) from exc

    ascii_fallback = f"study_{study_id}_{layout}.{format}"
    quoted_filename = quote(filename)
    headers = {
        "Content-Disposition": (
            f'attachment; filename="{ascii_fallback}"; filename*=UTF-8\'\'{quoted_filename}'
        )
    }
    return Response(content=content_bytes, media_type=media_type, headers=headers)
