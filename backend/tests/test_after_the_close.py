"""After the close a page must not wait for a source whose quotes have gone bad."""

import asyncio
from datetime import datetime, timedelta
from time import monotonic

import pytest

from app.api import websocket
from app.api.routes import gex
from app.config import get_settings
from app.core.market_calendar import ET, session_close
from app.models.schemas import GEXSnapshot
from app.services.cache import GEXCache

DAY = datetime(2026, 12, 30, 17, 0, tzinfo=ET).date()
CLOSE = session_close(DAY)


def capture(at: datetime, usable: bool = True) -> GEXSnapshot:
    return GEXSnapshot(
        timestamp=at, spot_price=7300, total_call_gex=1e9, total_put_gex=-2e9, net_gex=-1e9,
        zero_gamma_level=7320, dominant_strike=7300, gex_by_strike={7290: -4e8, 7300: -6e8},
        metrics={"capture_quality": 1.0 if usable else 0.0, "is_replay_eligible": float(usable)},
    )


@pytest.fixture
def closed(monkeypatch):
    """A closed market with a saved capture and a source that takes `source['takes']` seconds."""
    source = {"takes": 0.0, "usable": True, "asked": 0, "saved": capture(CLOSE - timedelta(hours=1))}

    async def live(symbol, provider=None):
        source["asked"] += 1
        await asyncio.sleep(source["takes"])
        return capture(CLOSE + timedelta(hours=1), source["usable"]).model_dump() | {"provider": provider}

    async def saved(**_):
        return source["saved"]

    monkeypatch.setattr(gex, "is_market_open", lambda *_: False)
    monkeypatch.setattr(gex, "get_current_trading_date", lambda *_: DAY)
    monkeypatch.setattr(gex, "_get_live_gex_snapshot", live)
    monkeypatch.setattr(gex, "_get_latest_persisted_snapshot", saved)
    monkeypatch.setattr(gex, "CLOSED_WAIT_SECONDS", 0.05)
    monkeypatch.setattr(gex, "_asked_after_close", {})
    monkeypatch.setattr(gex, "_live_fetches", {})
    source["cache"] = GEXCache()
    return source


async def ask(source) -> dict:
    return await gex._resolve_best_snapshot_payload(
        symbol="SPX", active_provider="yfinance", default_provider="yfinance", cache=source["cache"]
    )


async def test_the_last_capture_of_the_session_is_shown_without_asking(closed):
    closed["saved"] = capture(CLOSE - timedelta(minutes=2))
    assert (await ask(closed))["metrics"]["is_persisted_fallback"] == 1.0
    assert closed["asked"] == 0


async def test_a_slow_source_is_not_waited_for_but_its_answer_is_kept(closed):
    closed["takes"] = 0.3
    started = monotonic()
    first = await ask(closed)
    assert monotonic() - started < 0.25
    assert first["timestamp"] == CLOSE - timedelta(hours=1)
    await asyncio.sleep(0.35)
    assert (await ask(closed))["timestamp"] == CLOSE + timedelta(hours=1)
    assert closed["asked"] == 1


async def test_requests_that_arrive_together_share_one_fetch_even_if_one_leaves(closed):
    closed["saved"], closed["takes"] = None, 0.05
    requests = [asyncio.create_task(ask(closed)) for _ in range(4)]
    await asyncio.sleep(0.01)
    requests[0].cancel()
    answers = await asyncio.gather(*requests[1:])
    assert closed["asked"] == 1
    assert {answer["spot_price"] for answer in answers} == {7300}


async def test_bad_quotes_are_not_asked_for_again_with_every_request(closed):
    closed["usable"] = False
    for _ in range(3):
        assert (await ask(closed))["timestamp"] == CLOSE - timedelta(hours=1)
    assert closed["asked"] == 1


async def test_good_quotes_are_asked_for_once_and_then_kept(closed):
    first = await ask(closed)
    closed["cache"]._get_ttl = lambda _key: timedelta(0)  # As if the usual half minute had passed
    assert (await ask(closed))["timestamp"] == first["timestamp"] == CLOSE + timedelta(hours=1)
    assert closed["asked"] == 1


async def test_the_live_stream_shares_the_answer_instead_of_asking_every_few_seconds(
    closed, monkeypatch
):
    closed["usable"] = False
    monkeypatch.setattr(websocket, "is_market_open", lambda *_: False)
    monkeypatch.setattr(websocket, "get_cache", lambda: closed["cache"])
    await ask(closed)
    for _ in range(3):
        update = await websocket._get_gex_update(
            get_settings(), symbol="SPX", provider="yfinance"
        )
        assert update["spot_price"] == 7300 and update["is_stale"] is True
    assert closed["asked"] == 1


async def test_a_source_that_fails_is_asked_again_and_reported_when_nothing_is_saved(closed):
    closed["saved"], closed["usable"] = None, False
    with pytest.raises(RuntimeError, match="low-quality"):
        await ask(closed)
    with pytest.raises(RuntimeError, match="market is closed"):
        await ask(closed)


async def test_a_source_that_cannot_be_reached_is_asked_again_after_a_minute(closed, monkeypatch):
    closed["saved"] = None
    clock = [1000.0]
    monkeypatch.setattr(gex, "monotonic", lambda: clock[0])

    async def unreachable(symbol, provider=None):
        closed["asked"] += 1
        raise ConnectionError("no network")

    works = gex._get_live_gex_snapshot
    monkeypatch.setattr(gex, "_get_live_gex_snapshot", unreachable)
    for _ in range(3):
        with pytest.raises(ConnectionError, match="no network"):
            await ask(closed)
    assert closed["asked"] == 1

    monkeypatch.setattr(gex, "_get_live_gex_snapshot", works)
    clock[0] += gex.FAILURE_STANDS_SECONDS
    assert (await ask(closed))["spot_price"] == 7300
