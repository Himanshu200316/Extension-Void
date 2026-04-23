"""
Configuration module using pydantic-settings for 12-factor app compliance.
All settings are loaded from environment variables or a .env file.
"""

from __future__ import annotations

from pydantic_settings import BaseSettings, SettingsConfigDict


class Settings(BaseSettings):
    """Application settings loaded from environment variables."""

    model_config = SettingsConfigDict(
        env_file=".env",
        env_file_encoding="utf-8",
        case_sensitive=False,
    )

    # ── Database ────────────────────────────────────────────────────────
    DATABASE_URL: str = "sqlite+aiosqlite:///./void.db"

    # ── Security ────────────────────────────────────────────────────────
    ALLOWED_EXTENSION_IDS: list[str] = []

    # ── Message TTL ─────────────────────────────────────────────────────
    MESSAGE_TTL_SECONDS: int = 300  # 5 minutes default

    # ── Rate Limiting ───────────────────────────────────────────────────
    RATE_LIMIT: str = "30/minute"

    # ── Logging ─────────────────────────────────────────────────────────
    LOG_LEVEL: str = "INFO"

    # ── Server ──────────────────────────────────────────────────────────
    HOST: str = "0.0.0.0"
    PORT: int = 8000

    # ── CORS ────────────────────────────────────────────────────────────
    # Set to true to allow all origins (needed for Chrome extensions
    # since each install gets a unique extension ID)
    CORS_ALLOW_ALL: bool = True

    @property
    def allowed_origins(self) -> list[str]:
        """Generate CORS allowed origins from Chrome extension IDs."""
        if self.CORS_ALLOW_ALL:
            return ["*"]

        origins = [f"chrome-extension://{ext_id}" for ext_id in self.ALLOWED_EXTENSION_IDS]
        # Always allow localhost for development
        origins.extend([
            "http://localhost:3000",
            "http://localhost:5173",
        ])
        return origins


# Singleton instance
settings = Settings()
