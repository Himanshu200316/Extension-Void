"""
Pydantic v2 schemas for request/response validation.
Includes XSS sanitization using nh3 (modern replacement for deprecated bleach).
"""

from __future__ import annotations

import html
from datetime import datetime
from typing import Annotated

from pydantic import AfterValidator, BaseModel, Field, field_validator


# ── XSS Sanitizer ──────────────────────────────────────────────────────────
def _sanitize_html(value: str) -> str:
    """
    Strip all HTML tags and entities to prevent XSS.
    Uses html.escape as a lightweight fallback if nh3 is unavailable,
    but prefers nh3 for robust sanitization.
    """
    try:
        import nh3
        # Strip ALL HTML tags — no allowlist
        cleaned = nh3.clean(value, tags=set())
    except ImportError:
        # Fallback: escape HTML entities
        cleaned = html.escape(value, quote=True)

    return cleaned.strip()


# ── Annotated Types ─────────────────────────────────────────────────────────
SanitizedStr = Annotated[str, AfterValidator(_sanitize_html)]


# ── Request Schemas ─────────────────────────────────────────────────────────
class MessageCreate(BaseModel):
    """Schema for dropping a message into the void."""

    content: SanitizedStr = Field(
        ...,
        min_length=1,
        max_length=500,
        description="Message content (max 500 chars, HTML stripped)",
        examples=["Hello from the void!", "This is an ephemeral message."],
    )

    @field_validator("content")
    @classmethod
    def validate_not_empty_after_sanitize(cls, v: str) -> str:
        """Ensure the message isn't empty after HTML stripping."""
        if not v.strip():
            raise ValueError("Message content cannot be empty after sanitization")
        return v


# ── Response Schemas ────────────────────────────────────────────────────────
class MessageResponse(BaseModel):
    """Schema for a message returned from the void."""

    id: str = Field(..., description="UUID of the message")
    content: str = Field(..., description="Sanitized message content")
    created_at: datetime = Field(..., description="When the message was dropped")
    expires_at: datetime = Field(..., description="When the message will expire")

    model_config = {"from_attributes": True}


class MessageDropped(BaseModel):
    """Confirmation response after dropping a message."""

    id: str
    message: str = "Message dropped into the void"
    ttl_seconds: int
    expires_at: datetime

    model_config = {"from_attributes": True}


class VoidStatus(BaseModel):
    """Response when the void is empty."""

    message: str = "The void is empty"
    pending_count: int = 0


class HealthResponse(BaseModel):
    """Health check response for heartbeat monitoring."""

    status: str = "alive"
    timestamp: datetime
    version: str = "1.0.0"
