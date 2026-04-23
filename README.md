# The Message Void

> Drop messages into the void. Pop one out. Once popped, gone forever.

An ephemeral messaging system built with **FastAPI** (async) and a **Chrome Extension MV3** frontend. Messages have a Time-To-Live — unclaimed ones vanish automatically.

---

## Architecture

```
┌─────────────────────────────┐     ┌──────────────────────────────┐
│   Chrome Extension (MV3)    │     │     FastAPI Backend           │
│                             │     │                              │
│  ┌───────────────────────┐  │     │  ┌────────────────────────┐  │
│  │  State Machine        │  │     │  │  SlowAPI Rate Limiter  │  │
│  │  VoidAPI (Repository) │──┼─────┼─▶│  Dynamic CORS          │  │
│  │  Exponential Backoff  │  │     │  │  JSON Structured Logs  │  │
│  │  Heartbeat Monitor    │  │     │  └────────────────────────┘  │
│  └───────────────────────┘  │     │            │                 │
│                             │     │  ┌────────────────────────┐  │
│  ┌───────────────────────┐  │     │  │  Void Service          │  │
│  │  chrome.storage.local │  │     │  │  ├─ Atomic Pop (CAS)   │  │
│  │  (Last 5 Buffer)      │  │     │  │  ├─ Message Ingest     │  │
│  └───────────────────────┘  │     │  │  └─ TTL Reaper         │  │
└─────────────────────────────┘     │  └────────────────────────┘  │
                                    │            │                 │
                                    │  ┌────────────────────────┐  │
                                    │  │  SQLAlchemy 2.0 Async  │  │
                                    │  │  (aiosqlite / Postgres) │  │
                                    │  └────────────────────────┘  │
                                    └──────────────────────────────┘
```

## Quick Start

### Prerequisites

- Python 3.12+
- Google Chrome (for the extension)
- Docker (optional)

### Backend

```bash
cd backend

# Create virtual environment
python -m venv venv
venv\Scripts\activate  # Windows
# source venv/bin/activate  # macOS/Linux

# Install dependencies
pip install -r requirements.txt

# Copy environment template
copy .env.example .env  # Windows
# cp .env.example .env  # macOS/Linux

# Run the server
uvicorn app.main:app --reload --port 8000
```

The API will be available at `http://localhost:8000`. Docs at `/docs`.

### Chrome Extension

1. Open Chrome → `chrome://extensions`
2. Enable **Developer mode** (top-right toggle)
3. Click **Load unpacked** → select the `extension/` folder
4. Copy the **Extension ID** from the card
5. Add it to your `.env`:
   ```
   ALLOWED_EXTENSION_IDS=your-extension-id-here
   ```
6. Restart the backend server

### Docker

```bash
# Copy env template
copy .env.example .env

# Build and run
docker-compose up --build
```

## API Endpoints

| Method   | Path      | Description                    | Rate Limit |
|----------|-----------|--------------------------------|------------|
| `GET`    | `/health` | Heartbeat ping/pong            | —          |
| `POST`   | `/void`   | Drop a message into the void   | 30/min     |
| `DELETE`  | `/void`   | Pop the oldest message         | 30/min     |
| `GET`    | `/docs`   | Swagger UI documentation       | —          |

## Project Structure

```
plugin/
├── backend/
│   ├── app/
│   │   ├── main.py              # FastAPI app assembly
│   │   ├── config.py            # pydantic-settings
│   │   ├── database.py          # Async engine + session
│   │   ├── models.py            # SQLAlchemy ORM
│   │   ├── schemas.py           # Pydantic v2 + XSS sanitizer
│   │   ├── logging_config.py    # Structured JSON logging
│   │   ├── routers/
│   │   │   ├── health.py        # GET /health
│   │   │   └── messages.py      # POST/DELETE /void
│   │   └── services/
│   │       └── void_service.py  # Business logic
│   ├── alembic/                 # Database migrations
│   ├── requirements.txt
│   └── Dockerfile
├── extension/
│   ├── manifest.json            # Chrome MV3 manifest
│   ├── popup.html               # Cyberpunk UI
│   ├── popup.js                 # State machine + VoidAPI
│   ├── styles.css               # Glassmorphism + animations
│   └── icons/
├── docker-compose.yml
├── .env.example
└── README.md
```

## Key Design Decisions

### Atomic Pop (Compare-And-Swap)
SQLite doesn't support `SELECT FOR UPDATE SKIP LOCKED`. The implementation uses an atomic state update pattern — find the oldest pending message, then attempt to claim it with a WHERE guard on the status column. If `rowcount > 0`, the claim succeeded.

For PostgreSQL, add `with_for_update(skip_locked=True)` to the select — no schema changes needed.

### XSS Sanitization
All message content is stripped of HTML tags using `nh3` (Rust-based, replaces deprecated `bleach`) at the Pydantic validation layer.

### Structured Logging
Every message operation is tagged as `message_ingress` or `message_egress` with metadata (message ID, TTL, age), enabling observability dashboards and alerting.

### State Machine
The Chrome extension uses a finite state machine (`CONNECTED → SENDING → CONNECTED`) to prevent invalid UI transitions and race conditions on button clicks.

## Environment Variables

| Variable | Default | Description |
|---|---|---|
| `DATABASE_URL` | `sqlite+aiosqlite:///./void.db` | Async database URL |
| `ALLOWED_EXTENSION_IDS` | `[]` | Chrome extension IDs for CORS |
| `MESSAGE_TTL_SECONDS` | `300` | Message expiration (seconds) |
| `RATE_LIMIT` | `30/minute` | Per-IP rate limit |
| `LOG_LEVEL` | `INFO` | Logging level |

## License

MIT
