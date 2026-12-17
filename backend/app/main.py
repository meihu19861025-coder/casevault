from __future__ import annotations

from contextlib import asynccontextmanager
import os
from pathlib import Path
from typing import AsyncIterator

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import FileResponse, JSONResponse
from fastapi.staticfiles import StaticFiles

from app.auth import verify_access_request
from app.config import FRONTEND_DIST_DIR
from app.db import init_db
from app.routers import export, extract, images, patients, studies, system


def create_app(dist_dir: Path | None = None) -> FastAPI:
    """Create and configure the CaseVault FastAPI application."""

    @asynccontextmanager
    async def lifespan(_app: FastAPI) -> AsyncIterator[None]:
        init_db()
        yield

    application = FastAPI(title="CaseVault API", lifespan=lifespan)

    @application.middleware("http")
    async def passcode_middleware(request: Request, call_next):
        if not verify_access_request(request):
            return JSONResponse(
                status_code=401,
                content={"detail": "需要输入正确的访问口令"},
            )
        return await call_next(request)

    # Register CORS after passcode_middleware so CORSMiddleware runs outermost
    # and handles OPTIONS preflight + CORS headers on 401 responses.
    cors_env = os.environ.get("CASEVAULT_CORS_ORIGINS", "").strip()
    allowed_origins = (
        [origin.strip() for origin in cors_env.split(",") if origin.strip()]
        if cors_env
        else ["http://127.0.0.1:5173", "http://localhost:5173"]
    )
    application.add_middleware(
        CORSMiddleware,
        allow_origins=allowed_origins,
        allow_credentials=True,
        allow_methods=["*"],
        allow_headers=["*"],
    )

    application.include_router(system.router)
    application.include_router(studies.router)
    application.include_router(patients.router)
    application.include_router(images.router)
    application.include_router(extract.router)
    application.include_router(export.router)

    static_root = (dist_dir or FRONTEND_DIST_DIR).resolve()
    if static_root.is_dir():
        assets_dir = static_root / "assets"
        if assets_dir.is_dir():
            application.mount("/assets", StaticFiles(directory=str(assets_dir)), name="assets")

        index_file = static_root / "index.html"

        @application.get("/{full_path:path}")
        def spa_fallback(full_path: str):
            if full_path == "api" or full_path.startswith("api/"):
                return JSONResponse(status_code=404, content={"detail": "Not Found"})
            if full_path:
                try:
                    candidate = (static_root / full_path).resolve()
                    if candidate.is_relative_to(static_root) and candidate.is_file():
                        return FileResponse(candidate)
                except (OSError, ValueError):
                    return JSONResponse(status_code=404, content={"detail": "Not Found"})
            if index_file.is_file():
                return FileResponse(index_file)
            return JSONResponse(status_code=404, content={"detail": "Not Found"})

    return application


app = create_app()
