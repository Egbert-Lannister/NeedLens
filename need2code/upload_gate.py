"""Enforce import request budgets before Django spools ASGI uploads to disk."""

import asyncio
import os
import threading
import time

LIMIT = 11 * 1024 * 1024


class UploadGate:
    def __init__(self, app):
        self.app = app
        self.active = 0
        self.lock = threading.Lock()

    async def __call__(self, scope, receive, send):
        path = scope.get("path", "")
        guarded = (
            scope["type"] == "http"
            and scope.get("method") in ("POST", "PUT", "PATCH")
            and (
                path.startswith("/api/imports/")
                or "/public-signals/import" in path
                or path.endswith("/imports")
            )
        )
        if not guarded:
            return await self.app(scope, receive, send)
        try:
            maximum = int(os.environ.get("TABLE_IMPORT_MAX_UPLOADS", "2"))
            if not 1 <= maximum <= 16:
                raise ValueError()
        except ValueError:
            return await self.reject(
                send, 503, b"Invalid upload capacity configuration"
            )
        headers = dict(scope.get("headers", []))
        try:
            length = int(headers.get(b"content-length", b"0"))
        except ValueError:
            return await self.reject(send, 400, b"Invalid Content-Length")
        if length < 0 or length > LIMIT:
            return await self.reject(send, 413, b"Upload request exceeds 11 MB")
        with self.lock:
            if self.active >= maximum:
                admitted = False
            else:
                self.active += 1
                admitted = True
        if not admitted:
            return await self.reject(
                send, 503, b"Import service is busy; retry shortly"
            )
        count = 0
        deadline = time.monotonic() + 30
        body_finished = False
        response_started = False

        async def bounded_receive():
            nonlocal count, body_finished
            if body_finished:
                return await receive()
            message = await asyncio.wait_for(
                receive(), max(0, deadline - time.monotonic())
            )
            if message["type"] == "http.request":
                count += len(message.get("body", b""))
                if count > LIMIT:
                    raise OverflowError("Upload too large")
                body_finished = not message.get("more_body", False)
            return message

        async def response_send(message):
            nonlocal response_started
            if message["type"] == "http.response.start":
                response_started = True
            await send(message)

        try:
            await self.app(scope, bounded_receive, response_send)
        except (OverflowError, TimeoutError) as exc:
            if not response_started:
                await self.reject(
                    send,
                    413 if isinstance(exc, OverflowError) else 408,
                    b"Upload request exceeds limit"
                    if isinstance(exc, OverflowError)
                    else b"Upload timed out",
                )
        finally:
            with self.lock:
                self.active -= 1

    @staticmethod
    async def reject(send, status, message):
        headers = [(b"content-type", b"application/json")]
        if status == 503:
            headers.append((b"retry-after", b"1"))
        await send(
            {"type": "http.response.start", "status": status, "headers": headers}
        )
        await send(
            {"type": "http.response.body", "body": b'{"error":"' + message + b'"}'}
        )
