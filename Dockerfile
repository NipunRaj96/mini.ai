FROM python:3.13-slim

COPY --from=ghcr.io/astral-sh/uv:latest /uv /usr/local/bin/uv

ENV PYTHONUNBUFFERED=1 \
    UV_COMPILE_BYTECODE=1 \
    UV_LINK_MODE=copy \
    FASTEMBED_CACHE_PATH=/opt/fastembed \
    PATH="/app/.venv/bin:$PATH"

WORKDIR /app

COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

# Bake the embedding model into the image so the first document upload doesn't
# download it (and so a restart on a host with no disk doesn't either).
RUN python -c "from fastembed import TextEmbedding; TextEmbedding(model_name='sentence-transformers/all-MiniLM-L6-v2')"

COPY alembic.ini ./
COPY app ./app
COPY scripts/start.sh ./start.sh

RUN useradd --create-home app && chown -R app /app /opt/fastembed
USER app

EXPOSE 8000
CMD ["sh", "./start.sh"]
