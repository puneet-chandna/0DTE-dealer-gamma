"""Tests for the request limit and for who may open the WebSocket stream."""

import asyncio
from unittest.mock import AsyncMock

import pytest
from fastapi import FastAPI
from fastapi.testclient import TestClient
from starlette.websockets import WebSocketDisconnect

from app.api import websocket as ws
from app.api.rate_limit import RateLimitMiddleware
from app.config import Settings
from app.main import app

STREAM = "/ws/gex-stream?demo=true"
client = TestClient(app)


def test_client_over_the_limit_waits_for_the_next_minute(monkeypatch):
    clock = [65.0]
    monkeypatch.setattr("app.api.rate_limit.monotonic", lambda: clock[0])
    limited = FastAPI()
    limited.get("/api/x")(lambda: "ok")
    limited.get("/health")(lambda: "ok")
    limited.add_middleware(RateLimitMiddleware, per_minute=2)
    first = client_at("10.0.0.1", limited)
    second = client_at("10.0.0.2", limited)

    assert [first.get("/api/x").status_code for _ in range(3)] == [200, 200, 429]
    assert first.get("/api/x").headers["retry-after"] == "55"
    assert first.get("/health").status_code == 200
    assert second.get("/api/x").status_code == 200
    clock[0] = 120.0
    assert first.get("/api/x").status_code == 200


def test_refusal_can_be_read_by_the_page(monkeypatch):
    """Without CORS headers the browser hides the answer and reports a network error."""
    monkeypatch.setattr("app.api.rate_limit.monotonic", lambda: 1e9)
    limiter = next(layer for layer in app.user_middleware if layer.cls is RateLimitMiddleware)
    origin = {"origin": "http://localhost:3000"}
    page = client_at("10.0.0.3", app)
    for _ in range(limiter.kwargs["per_minute"]):
        page.get("/api/data/none")

    refused = page.get("/api/data/none", headers=origin)

    assert refused.status_code == 429
    assert refused.headers["access-control-allow-origin"] == origin["origin"]


@pytest.mark.parametrize(
    ("headers", "allowed"),
    [
        ({}, True),
        ({"origin": "http://localhost:3000"}, True),
        ({"origin": "http://testserver"}, True),
        ({"origin": "https://elsewhere.example"}, False),
        ({"origin": "null"}, False),
    ],
)
def test_stream_origin(headers, allowed):
    assert opens(headers) is allowed


def test_stream_asks_for_the_secret(monkeypatch):
    settings = Settings(_env_file=None, ws_auth_enabled=True, ws_auth_secret="s3cret")
    monkeypatch.setattr(ws, "get_settings", lambda: settings)

    assert not opens({})
    assert not opens({"authorization": "Bearer wrong"})
    assert opens({"authorization": "Bearer s3cret"})


def test_login_without_a_secret_does_not_start():
    with pytest.raises(ValueError, match="WS_AUTH_SECRET"):
        Settings(_env_file=None, ws_auth_enabled=True)


def test_stream_stops_accepting_at_the_cap(monkeypatch):
    settings = Settings(_env_file=None, ws_max_connections=1)
    monkeypatch.setattr(ws, "get_settings", lambda: settings)

    with client.websocket_connect(STREAM):
        assert not opens({})
    assert opens({})


@pytest.mark.parametrize("symbol", ["", "A B", "../etc", "A/../B", "X" * 33, "SPX'--"])
def test_text_that_is_not_a_symbol_never_reaches_a_data_source(symbol):
    for path in ("/api/gex/current", "/api/data/spot-price", "/api/data/options-chain"):
        assert client.get(path, params={"symbol": symbol}).status_code == 400


@pytest.mark.parametrize("symbol", ["spx", "BRK-B", "BRK/B", "^GSPC", "ES=F", "AAPL270617C00200000"])
def test_every_kind_of_real_symbol_is_looked_up(symbol, monkeypatch):
    provider = AsyncMock(provider_name="fake")
    provider.get_spot_price.return_value = 12.5
    monkeypatch.setattr("app.api.routes.data.get_data_client", lambda _: provider)

    reply = client.get("/api/data/spot-price", params={"symbol": symbol})

    assert reply.status_code == 200
    provider.get_spot_price.assert_awaited_once()


def test_two_pages_opening_together_do_not_share_the_last_place(monkeypatch):
    settings = Settings(_env_file=None, ws_max_connections=1)
    monkeypatch.setattr(ws, "get_settings", lambda: settings)

    async def handshake():
        await asyncio.sleep(0.01)

    def page():
        socket = AsyncMock()
        socket.headers, socket.query_params = {}, {"demo": "true"}
        socket.accept.side_effect = handshake
        socket.receive_text.side_effect = WebSocketDisconnect(1000)
        return socket

    async def open_both(pages):
        await asyncio.gather(*map(ws.websocket_gex_stream, pages))

    pages = [page(), page()]
    asyncio.run(open_both(pages))

    assert [socket.accept.await_count for socket in pages] == [1, 0]
    assert ws.manager.connection_count == 0


def test_messages_do_not_bring_the_next_update_forward(monkeypatch):
    fetch = AsyncMock(side_effect=RuntimeError("no data"))
    monkeypatch.setattr(ws, "_get_gex_update", fetch)
    monkeypatch.setattr(ws, "WS_UPDATE_INTERVAL", 5)
    talkative = AsyncMock()
    talkative.headers, talkative.query_params = {}, {}
    talkative.receive_text.side_effect = ["ping"] * 20 + [WebSocketDisconnect(1000)]

    asyncio.run(ws.websocket_gex_stream(talkative))

    assert talkative.receive_text.await_count == 21
    fetch.assert_awaited_once()


def test_stream_ends_with_its_client_while_the_data_source_is_failing(monkeypatch):
    monkeypatch.setattr(ws, "_get_gex_update", AsyncMock(side_effect=RuntimeError("no data")))
    monkeypatch.setattr(ws, "WS_UPDATE_INTERVAL", 0.05)
    gone = AsyncMock()
    gone.headers, gone.query_params = {}, {}
    # The second message can't be delivered, the way it is after a page closes.
    gone.receive_text.side_effect = TimeoutError
    gone.send_json.side_effect = [None, None, WebSocketDisconnect(1006)]

    asyncio.run(asyncio.wait_for(ws.websocket_gex_stream(gone), timeout=5))

    assert ws.manager.connection_count == 0


def client_at(address: str, served) -> TestClient:
    async def from_address(scope, receive, send):
        await served(scope | {"client": (address, 1)}, receive, send)

    return TestClient(from_address)


def opens(headers: dict[str, str]) -> bool:
    try:
        with client.websocket_connect(STREAM, headers=headers) as stream:
            return stream.receive_json()["type"] == "connected"
    except WebSocketDisconnect as refused:
        assert refused.code == 1008
        return False
