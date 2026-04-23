FROM python:3.12-slim

LABEL maintainer="The Message Void"
LABEL description="Ephemeral messaging backend — FastAPI + SQLAlchemy Async"

WORKDIR /app

# Install dependencies first for Docker layer caching
COPY requirements.txt .
RUN pip install --no-cache-dir --upgrade pip && \
    pip install --no-cache-dir -r requirements.txt

# Copy application code
COPY . .

# Expose API port
EXPOSE 8000

# Health check
HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
    CMD python -c "import urllib.request; urllib.request.urlopen('http://localhost:8000/health')" || exit 1

# Run with uvicorn — Render sets $PORT dynamically
CMD uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000} --workers 1
