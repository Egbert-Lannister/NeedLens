"""Authenticated loopback HTML processing service. No URL fetches or database writes."""
import asyncio
from contextlib import asynccontextmanager
import json
import os
import secrets

from fastapi import FastAPI, HTTPException, Request
from fastapi.responses import JSONResponse
from starlette.concurrency import run_in_threadpool
from extract import extract

MAX_BODY = 4_000_000
MAX_HTML = 2_000_000
PROTOCOL = "document-extract-v1"


def create_app(token=None):
    @asynccontextmanager
    async def lifespan(app):
        configured = token if token is not None else os.environ.get("DOCUMENT_EXTRACT_TOKEN", "")
        if len(configured) < 24 or not configured.isascii() or any(c.isspace() for c in configured):
            raise RuntimeError("DOCUMENT_EXTRACT_TOKEN must be at least 24 non-whitespace ASCII characters")
        app.state.token = configured
        app.state.busy = asyncio.Lock()
        yield

    app = FastAPI(lifespan=lifespan, docs_url=None, redoc_url=None, openapi_url=None)

    def authorize(request):
        supplied = request.headers.get("authorization", "")
        if not secrets.compare_digest(supplied.encode(), ("Bearer " + app.state.token).encode()):
            raise HTTPException(401, "Unauthorized")

    @app.get("/health")
    async def health(request: Request):
        authorize(request)
        return {"protocol": PROTOCOL, "status": "ok"}

    @app.post("/extract")
    async def process(request: Request):
        authorize(request)
        if request.headers.get("content-type", "").split(";")[0].strip().lower() != "application/json":
            raise HTTPException(415, "Expected application/json")
        if app.state.busy.locked():
            raise HTTPException(503, "Extractor busy; retry later")
        async with app.state.busy:
            raw = bytearray()
            try:
                async with asyncio.timeout(10):
                    async for chunk in request.stream():
                        if len(raw) + len(chunk) > MAX_BODY:
                            raise HTTPException(413, "Request too large")
                        raw.extend(chunk)
            except TimeoutError:
                raise HTTPException(408, "Request body timeout") from None
            try:
                payload = json.loads(raw)
                if not isinstance(payload, dict) or set(payload) != {"html"} or not isinstance(payload["html"], str):
                    raise ValueError()
                html = payload["html"]
                if len(html.encode("utf-8")) > MAX_HTML:
                    raise HTTPException(413, "HTML too large")
            except (ValueError, UnicodeError):
                raise HTTPException(422, "Expected only an html string") from None
            try:
                result = await run_in_threadpool(extract, html)
                response = {"protocol": PROTOCOL, **result}
                if len(json.dumps(response, ensure_ascii=False).encode()) > MAX_BODY:
                    raise HTTPException(413, "Extracted output too large")
                return JSONResponse(response)
            except (RecursionError, ValueError):
                raise HTTPException(422, "HTML structure exceeds processing limits") from None

    return app


app = create_app()

if __name__ == "__main__":
    import uvicorn
    uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("DOCUMENT_EXTRACT_PORT", "8767")), access_log=False)
