FROM python:3.12-slim-bookworm AS dependencies
RUN pip install --no-cache-dir uv==0.13.6
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project

FROM dependencies AS build
COPY need2code ./need2code
COPY templates ./templates
COPY migration_baseline/contracts.json ./migration_baseline/contracts.json
RUN uv sync --frozen --no-dev --no-editable

FROM python:3.12-slim-bookworm AS browser-runtime
WORKDIR /app
RUN groupadd --gid 10001 need2code && useradd --uid 10001 --gid need2code --create-home need2code && mkdir /data && chown need2code:need2code /data
RUN apt-get update && apt-get install -y --no-install-recommends libicu72 && rm -rf /var/lib/apt/lists/*
COPY --from=dependencies /app/.venv /app/.venv
ENV PATH="/app/.venv/bin:$PATH" \
    NEED2CODE_DATA_DIR=/data \
    PLAYWRIGHT_BROWSERS_PATH=/opt/playwright \
    PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1
RUN python -m playwright install --with-deps chromium && chmod -R a+rX /opt/playwright

FROM browser-runtime AS runtime
COPY --from=build /app/.venv /app/.venv
USER need2code
EXPOSE 8000
VOLUME ["/data"]
HEALTHCHECK --interval=30s --timeout=5s --start-period=30s --retries=3 CMD python -c "import urllib.request; urllib.request.urlopen('http://127.0.0.1:8000/health',timeout=3).read()"
ENTRYPOINT ["python", "-m", "need2code.container_entrypoint"]
