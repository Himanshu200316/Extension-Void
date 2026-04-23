"""
Void Service — Core business logic for The Message Void.
Handles message ingress (drop), egress (atomic pop), and TTL reaping.
"""

from __future__ import annotations

import asyncio
from datetime import datetime, timedelta, timezone

from sqlalchemy import func, select, update
from sqlalchemy.ext.asyncio import AsyncSession

from app.config import settings
from app.database import transaction
from app.logging_config import get_logger
from app.models import Message
from app.schemas import MessageCreate

logger = get_logger(__name__)


# ── Message Ingress ─────────────────────────────────────────────────────────
async def drop_message(session: AsyncSession, payload: MessageCreate) -> Message:
    """
    Drop a message into the void.

    1. Compute expiration from TTL setting
    2. Create message with status='pending'
    3. Log structured ingress event
    """
    expires_at = datetime.now(timezone.utc) + timedelta(seconds=settings.MESSAGE_TTL_SECONDS)

    message = Message(
        content=payload.content,
        status="pending",
        expires_at=expires_at,
    )

    async with transaction(session):
        session.add(message)

    logger.info(
        "message_ingress",
        extra={
            "extra": {
                "event": "message_ingress",
                "message_id": message.id,
                "ttl_seconds": settings.MESSAGE_TTL_SECONDS,
                "expires_at": expires_at.isoformat(),
                "content_length": len(payload.content),
            }
        },
    )

    return message


# ── Message Egress (Atomic Pop) ────────────────────────────────────────────
async def pop_message(session: AsyncSession) -> Message | None:
    """
    Atomically pop the oldest pending, non-expired message from the void.

    Uses a Compare-And-Swap (CAS) pattern adapted for SQLite:
    1. SELECT the oldest pending message that hasn't expired
    2. UPDATE its status to 'claimed' WHERE it's still 'pending'
    3. If rowcount > 0, we successfully claimed it
    4. If rowcount == 0, another worker beat us — return None

    For PostgreSQL, this would use SELECT ... FOR UPDATE SKIP LOCKED,
    but SQLite doesn't support row-level locking.
    """
    now = datetime.now(timezone.utc)

    # Step 1: Find the oldest pending, non-expired message
    select_stmt = (
        select(Message)
        .where(
            Message.status == "pending",
            Message.expires_at > now,
        )
        .order_by(Message.created_at.asc())
        .limit(1)
    )

    result = await session.execute(select_stmt)
    message = result.scalar_one_or_none()

    if message is None:
        logger.info(
            "void_empty",
            extra={"extra": {"event": "void_empty", "action": "pop_attempted"}},
        )
        return None

    # Step 2: Atomically claim it (CAS — Compare-And-Swap)
    update_stmt = (
        update(Message)
        .where(
            Message.id == message.id,
            Message.status == "pending",  # Guard: still pending?
        )
        .values(status="claimed")
    )

    claim_result = await session.execute(update_stmt)
    await session.commit()

    # Step 3: Check if we won the race
    if claim_result.rowcount > 0:
        logger.info(
            "message_egress",
            extra={
                "extra": {
                    "event": "message_egress",
                    "message_id": message.id,
                    "age_seconds": (now - (message.created_at.replace(tzinfo=timezone.utc) if message.created_at.tzinfo is None else message.created_at)).total_seconds(),
                }
            },
        )
        return message

    # Another worker claimed it first
    logger.info(
        "pop_contention",
        extra={
            "extra": {
                "event": "pop_contention",
                "message_id": message.id,
                "resolution": "lost_race",
            }
        },
    )
    return None


# ── Pending Count ───────────────────────────────────────────────────────────
async def get_pending_count(session: AsyncSession) -> int:
    """Get the count of pending, non-expired messages in the void."""
    now = datetime.now(timezone.utc)
    stmt = select(func.count()).select_from(Message).where(
        Message.status == "pending",
        Message.expires_at > now,
    )
    result = await session.execute(stmt)
    return result.scalar() or 0


# ── TTL Reaper ──────────────────────────────────────────────────────────────
async def reap_expired_messages(session: AsyncSession) -> int:
    """
    Mark all expired pending messages as 'expired'.
    Returns the number of messages reaped.
    """
    now = datetime.now(timezone.utc)

    stmt = (
        update(Message)
        .where(
            Message.status == "pending",
            Message.expires_at <= now,
        )
        .values(status="expired")
    )

    result = await session.execute(stmt)
    await session.commit()

    reaped_count = result.rowcount
    if reaped_count > 0:
        logger.info(
            "ttl_reaper",
            extra={
                "extra": {
                    "event": "ttl_reaper",
                    "reaped_count": reaped_count,
                    "timestamp": now.isoformat(),
                }
            },
        )

    return reaped_count


# ── Background Reaper Task ──────────────────────────────────────────────────
async def start_reaper_loop(session_factory) -> None:
    """
    Background task that periodically reaps expired messages.
    Runs every 60 seconds.
    """
    logger.info("reaper_started", extra={"extra": {"event": "reaper_started", "interval_seconds": 60}})

    while True:
        try:
            async with session_factory() as session:
                await reap_expired_messages(session)
        except Exception as e:
            logger.error(
                "reaper_error",
                extra={"extra": {"event": "reaper_error", "error": str(e)}},
            )
        await asyncio.sleep(60)
