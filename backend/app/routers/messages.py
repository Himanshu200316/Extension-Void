"""
Message router — Drop and Pop endpoints for The Message Void.
Implements the core ephemeral messaging API.
"""

from __future__ import annotations

from fastapi import APIRouter, Depends, Request, Response
from fastapi.responses import JSONResponse
from slowapi import Limiter
from slowapi.util import get_remote_address
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import get_session
from app.schemas import MessageCreate, MessageDropped, MessageResponse, VoidStatus
from app.services import void_service

router = APIRouter(prefix="/void", tags=["Void"])

# Rate limiter instance (shared with main.py)
limiter = Limiter(key_func=get_remote_address)


@router.post(
    "",
    response_model=MessageDropped,
    status_code=201,
    summary="Drop a Message",
    description="Drop an ephemeral message into the void. It will expire after the configured TTL.",
)
@limiter.limit(settings.RATE_LIMIT)
async def drop_message(
    request: Request,
    payload: MessageCreate,
    session: AsyncSession = Depends(get_session),
) -> MessageDropped:
    """
    Drop a message into the void.

    The message content is automatically sanitized (HTML stripped) by the
    Pydantic schema to prevent XSS attacks.
    """
    message = await void_service.drop_message(session, payload)

    return MessageDropped(
        id=message.id,
        message="Message dropped into the void",
        ttl_seconds=settings.MESSAGE_TTL_SECONDS,
        expires_at=message.expires_at,
    )


@router.delete(
    "",
    response_model=MessageResponse,
    responses={
        200: {"model": MessageResponse, "description": "Message popped successfully"},
        204: {"description": "The void is empty"},
    },
    summary="Pop a Message",
    description="Atomically pop the oldest pending message from the void. Once popped, it's gone forever.",
)
@limiter.limit(settings.RATE_LIMIT)
async def pop_message(
    request: Request,
    session: AsyncSession = Depends(get_session),
) -> Response:
    """
    Atomically pop the oldest message from the void.

    Uses a Compare-And-Swap pattern to ensure exactly-once delivery
    even under concurrent access.
    """
    message = await void_service.pop_message(session)

    if message is None:
        pending = await void_service.get_pending_count(session)
        if pending == 0:
            return Response(status_code=204)
        return JSONResponse(
            status_code=200,
            content=VoidStatus(
                message="The void is empty",
                pending_count=pending,
            ).model_dump(),
        )

    # Handle naive datetimes from SQLite (no timezone info stored)
    from datetime import timezone

    created = message.created_at
    expires = message.expires_at
    if created and created.tzinfo is None:
        created = created.replace(tzinfo=timezone.utc)
    if expires and expires.tzinfo is None:
        expires = expires.replace(tzinfo=timezone.utc)

    return JSONResponse(
        status_code=200,
        content=MessageResponse(
            id=message.id,
            content=message.content,
            created_at=created,
            expires_at=expires,
        ).model_dump(mode="json"),
    )

