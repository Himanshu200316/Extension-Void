"""
Health check router for heartbeat monitoring.
Used by the Chrome extension's Ping/Pong status indicator.
"""

from __future__ import annotations

from datetime import datetime, timezone

from fastapi import APIRouter

from app.schemas import HealthResponse

router = APIRouter(tags=["Health"])


@router.get(
    "/health",
    response_model=HealthResponse,
    summary="Health Check",
    description="Returns server status for heartbeat monitoring.",
)
async def health_check() -> HealthResponse:
    """Ping/Pong health endpoint for the extension heartbeat."""
    return HealthResponse(
        status="alive",
        timestamp=datetime.now(timezone.utc),
    )
