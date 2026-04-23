"""
Async database engine, session factory, and transaction context manager.
Uses SQLAlchemy 2.0 async API with aiosqlite.
"""

from __future__ import annotations

from contextlib import asynccontextmanager
from typing import AsyncGenerator

from sqlalchemy.ext.asyncio import (
    AsyncSession,
    async_sessionmaker,
    create_async_engine,
)
from sqlalchemy.orm import DeclarativeBase

from app.config import settings

# ── Async Engine ────────────────────────────────────────────────────────────
engine = create_async_engine(
    settings.DATABASE_URL,
    echo=False,
    connect_args={"timeout": 30} if "sqlite" in settings.DATABASE_URL else {},
)

# ── Session Factory ─────────────────────────────────────────────────────────
async_session_factory = async_sessionmaker(
    bind=engine,
    class_=AsyncSession,
    expire_on_commit=False,
)


# ── Declarative Base ────────────────────────────────────────────────────────
class Base(DeclarativeBase):
    """Base class for all ORM models."""
    pass


# ── Transaction Context Manager ────────────────────────────────────────────
@asynccontextmanager
async def transaction(session: AsyncSession) -> AsyncGenerator[AsyncSession, None]:
    """
    Context manager for database transactions.
    Automatically commits on success, rolls back on failure.

    Usage:
        async with transaction(session) as txn:
            txn.add(some_model)
    """
    try:
        yield session
        await session.commit()
    except Exception:
        await session.rollback()
        raise


# ── FastAPI Dependency ──────────────────────────────────────────────────────
async def get_session() -> AsyncGenerator[AsyncSession, None]:
    """FastAPI dependency that provides an async database session."""
    async with async_session_factory() as session:
        yield session


# ── Lifecycle Helpers ───────────────────────────────────────────────────────
async def create_tables() -> None:
    """Create all tables (for dev/testing — use Alembic in production)."""
    async with engine.begin() as conn:
        await conn.run_sync(Base.metadata.create_all)


async def dispose_engine() -> None:
    """Dispose of the database engine connections."""
    await engine.dispose()
