"""A limit on how many API requests one client can make in a minute."""

from collections import Counter
from time import monotonic

from starlette.responses import JSONResponse
from starlette.types import ASGIApp, Receive, Scope, Send


class RateLimitMiddleware:
    """Answer 429 once a client passes the limit, until the next minute starts."""

    def __init__(self, app: ASGIApp, per_minute: int) -> None:
        self.app = app
        self.per_minute = per_minute
        self.minute = 0
        self.requests: Counter[str] = Counter()

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http" and scope["path"].startswith("/api/"):
            minute, second = divmod(int(monotonic()), 60)
            if minute != self.minute:
                self.minute = minute
                self.requests.clear()
            client = scope["client"][0] if scope["client"] else ""
            self.requests[client] += 1
            if self.requests[client] > self.per_minute:
                response = JSONResponse(
                    {"detail": "Too many requests. Try again in a minute."},
                    status_code=429,
                    headers={"Retry-After": str(60 - second)},
                )
                return await response(scope, receive, send)
        await self.app(scope, receive, send)
