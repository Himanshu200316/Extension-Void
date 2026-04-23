"""
The Message Void — FastAPI Application Entry Point.

Assembles middleware, routers, and lifecycle events into the application.
"""

from __future__ import annotations

import asyncio
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from slowapi import Limiter, _rate_limit_exceeded_handler
from slowapi.errors import RateLimitExceeded
from slowapi.util import get_remote_address

from app.config import settings
from app.database import async_session_factory, create_tables, dispose_engine
from app.logging_config import get_logger, setup_logging
from app.routers import health, messages
from app.services.void_service import start_reaper_loop

# ── Logging ─────────────────────────────────────────────────────────────────
setup_logging(settings.LOG_LEVEL)
logger = get_logger(__name__)

# ── Rate Limiter ────────────────────────────────────────────────────────────
limiter = Limiter(key_func=get_remote_address)


# ── Application Lifespan ────────────────────────────────────────────────────
@asynccontextmanager
async def lifespan(app: FastAPI):
    """Application lifespan manager — startup & shutdown hooks."""
    # ── STARTUP ─────────────────────────────────────────────────────────
    logger.info(
        "server_startup",
        extra={
            "extra": {
                "event": "server_startup",
                "database": settings.DATABASE_URL,
                "rate_limit": settings.RATE_LIMIT,
                "ttl_seconds": settings.MESSAGE_TTL_SECONDS,
                "allowed_origins": settings.allowed_origins,
            }
        },
    )

    # Create tables (dev mode — Alembic handles production migrations)
    await create_tables()

    # Start background TTL reaper
    reaper_task = asyncio.create_task(start_reaper_loop(async_session_factory))

    yield

    # ── SHUTDOWN ────────────────────────────────────────────────────────
    reaper_task.cancel()
    try:
        await reaper_task
    except asyncio.CancelledError:
        pass
    await dispose_engine()
    logger.info("server_shutdown", extra={"extra": {"event": "server_shutdown"}})


# ── FastAPI App ─────────────────────────────────────────────────────────────
app = FastAPI(
    title="The Message Void",
    description=(
        "An ephemeral messaging system. Drop a message into the void, "
        "someone else pops it out. Once popped, it's gone forever."
    ),
    version="1.0.0",
    lifespan=lifespan,
    docs_url="/docs",
    redoc_url="/redoc",
)

# ── Rate Limiting Middleware ────────────────────────────────────────────────
app.state.limiter = limiter
app.add_exception_handler(RateLimitExceeded, _rate_limit_exceeded_handler)


# ── Dynamic CORS Middleware ─────────────────────────────────────────────────
# Validates Origin header against ALLOWED_EXTENSION_IDS env var
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.allowed_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "DELETE", "OPTIONS"],
    allow_headers=["*"],
    expose_headers=["X-RateLimit-Limit", "X-RateLimit-Remaining", "X-RateLimit-Reset"],
)


# ── Request Logging Middleware ──────────────────────────────────────────────
@app.middleware("http")
async def log_requests(request: Request, call_next):
    """Log every request with method, path, and response time."""
    import time

    start = time.perf_counter()
    response = await call_next(request)
    duration_ms = (time.perf_counter() - start) * 1000

    logger.info(
        "http_request",
        extra={
            "extra": {
                "event": "http_request",
                "method": request.method,
                "path": str(request.url.path),
                "status_code": response.status_code,
                "duration_ms": round(duration_ms, 2),
                "client_ip": request.client.host if request.client else "unknown",
            }
        },
    )

    return response


# ── Mount Routers ───────────────────────────────────────────────────────────
app.include_router(health.router)
app.include_router(messages.router)


# ── Root Endpoint ───────────────────────────────────────────────────────────
@app.get("/", tags=["Root"])
async def root():
    """Welcome endpoint with API info."""
    return {
        "name": "The Message Void",
        "version": "1.0.0",
        "description": "Drop messages into the void. Pop one out.",
        "endpoints": {
            "health": "/health",
            "drop": "POST /void",
            "pop": "DELETE /void",
            "docs": "/docs",
        },
    }
