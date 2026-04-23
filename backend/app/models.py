"""
SQLAlchemy ORM models for The Message Void.
UUID-based schema with indexing on created_at for efficient FIFO ordering.
"""

from __future__ import annotations

import uuid
from datetime import datetime, timezone

from sqlalchemy import DateTime, Index, String, Text, func
from sqlalchemy.orm import Mapped, mapped_column

from app.database import Base


class Message(Base):
    """
    Ephemeral message entity.

    Lifecycle: pending → claimed (popped) or pending → expired (TTL exceeded).

    Attributes:
        id:         UUID primary key (no sequential ID leak).
        content:    Sanitized message text.
        status:     Current state — 'pending', 'claimed', or 'expired'.
        created_at: Timestamp with index for FIFO ordering in atomic pop.
        expires_at: TTL boundary — messages past this time are reaped.
    """

    __tablename__ = "messages"

    id: Mapped[str] = mapped_column(
        String(36),
        primary_key=True,
        default=lambda: str(uuid.uuid4()),
        comment="UUID v4 primary key",
    )
    content: Mapped[str] = mapped_column(
        Text,
        nullable=False,
        comment="Sanitized message content",
    )
    status: Mapped[str] = mapped_column(
        String(20),
        default="pending",
        nullable=False,
        index=True,
        comment="Message lifecycle state: pending | claimed | expired",
    )
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        default=lambda: datetime.now(timezone.utc),
        nullable=False,
        comment="Ingress timestamp",
    )
    expires_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True),
        nullable=False,
        comment="TTL expiration boundary",
    )

    # ── Composite index for the atomic pop query ────────────────────────
    __table_args__ = (
        Index("ix_messages_pop_order", "status", "expires_at", "created_at"),
    )

    def __repr__(self) -> str:
        return (
            f"<Message(id={self.id!r}, status={self.status!r}, "
            f"created_at={self.created_at!r})>"
        )

    @property
    def is_expired(self) -> bool:
        """Check if the message has exceeded its TTL."""
        return datetime.now(timezone.utc) > self.expires_at
