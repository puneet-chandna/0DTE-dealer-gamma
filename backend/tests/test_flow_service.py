"""The gamma map and trading pace, from saved chains, live fetches and the demo."""

import asyncio
from contextlib import contextmanager
from datetime import datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pandas as pd
import pytest
from fastapi.testclient import TestClient
from sqlalchemy.ext.asyncio import async_sessionmaker, create_async_engine

import app.services.flow as flow
from app.core.demo_data import DemoDataService
from app.core.gex_calculator import GEXCalculator
from app.core.market_calendar import ET, session_close, session_open
from app.core.snapshot_quality import annotate_snapshot_quality
from app.db.base import Base
from app.main import app
from app.services.historical_data import HistoricalDataService

NOON = datetime(2026, 12, 30, 12, 0, tzinfo=ET)
CALCULATOR = GEXCalculator()
STREAM = {"provider": "tradier", "symbol": "SPX"}


def chain(volume: int = 0, spot: float = 7300.0, volatility: float = 0.15) -> pd.DataFrame:
    return pd.DataFrame(
        [
            {
                "symbol": f"SPXW{side}{strike}",
                "strike": float(strike),
                "type": side,
                "expiration": "2026-12-30",
                "open_interest": (1000 if side == "call" else 2500) + 7 * abs(strike - 7300),
                "volume": volume,
                "implied_vol": volatility + abs(strike - spot) / 40_000,
                "bid": 1.0 + abs(strike - 7400) / 10,
                "ask": 1.2 + abs(strike - 7400) / 10,
                "mid": 1.1 + abs(strike - 7400) / 10,
            }
            for strike in range(7200, 7401, 5)
            for side in ("call", "put")
        ]
    )


@pytest.fixture
async def history(tmp_path, monkeypatch):
    engine = create_async_engine(f"sqlite+aiosqlite:///{tmp_path / 'flow.db'}")
    async with engine.begin() as connection:
        await connection.run_sync(Base.metadata.create_all)
    service = HistoricalDataService(session_factory=async_sessionmaker(engine, expire_on_commit=False))
    monkeypatch.setattr(flow, "get_historical_data_service", lambda: service)
    yield service
    await engine.dispose()


async def save(history, at: datetime, options_df: pd.DataFrame, spot: float = 7300.0) -> None:
    snapshot = annotate_snapshot_quality(
        CALCULATOR.calculate_gex_from_chain(options_df, spot, at), options_df=options_df, provider="tradier"
    )
    await history.persist_capture(
        **STREAM, snapshot=snapshot, options_df=options_df, force_raw_capture=True
    )


def at(moment: datetime):
    """Run the service at a moment of its choosing."""

    class Clock(datetime):
        @classmethod
        def now(cls, tz=None):
            return moment.astimezone(tz)

    return patch.object(flow, "datetime", Clock)


@contextmanager
def source():
    """A source to ask. Tests say what it answers."""
    cache = SimpleNamespace(fetch_gex_chain=AsyncMock())
    client = SimpleNamespace(provider_name="tradier")
    with (
        patch.object(flow, "get_cache", return_value=cache),
        patch.object(flow, "get_data_client", return_value=client),
    ):
        yield cache


async def test_uses_the_chain_just_saved_without_asking_the_source(history):
    await save(history, NOON, chain())
    with at(NOON + timedelta(minutes=2)), patch.object(flow, "get_data_client") as client:
        result = await flow.FlowService().map(**STREAM, calculator=CALCULATOR)
    client.assert_not_called()
    assert result["now"] == NOON
    assert result["net_gex"] == pytest.approx(
        CALCULATOR.calculate_gex_from_chain(chain(), 7300.0, NOON).net_gex, rel=1e-6
    )


async def test_asks_the_source_when_saving_has_stopped_and_falls_back_when_it_fails(history):
    await save(history, NOON, chain())
    with at(NOON + timedelta(minutes=10)), source() as cache:
        cache.fetch_gex_chain.return_value = (chain(spot=7310.0), 7310.0)
        assert (await flow.FlowService().map(**STREAM, calculator=CALCULATOR))["spot_price"] == 7310.0
        cache.fetch_gex_chain.side_effect = TimeoutError()
        assert (await flow.FlowService().map(**STREAM, calculator=CALCULATOR))["now"] == NOON


async def test_skips_a_chain_the_dashboard_would_turn_down(history):
    """After the close the quotes go bad, and the map must not be drawn from them."""
    await save(history, NOON, chain())
    junk = chain().head(12).assign(open_interest=0)
    await save(history, NOON + timedelta(minutes=1), junk)
    with at(session_close(NOON.date()) + timedelta(hours=1)), source() as cache:
        cache.fetch_gex_chain.return_value = (junk, 7300.0)
        result = await flow.FlowService().map(**STREAM, calculator=CALCULATOR)
    assert result["now"] == NOON


async def test_after_the_close_the_last_chain_of_the_session_is_final(history):
    close = session_close(NOON.date())
    await save(history, close - timedelta(minutes=5), chain())
    with at(close + timedelta(hours=1)), source() as cache:
        result = await flow.FlowService().map(**STREAM, calculator=CALCULATOR)
    assert result["now"] == close - timedelta(minutes=5)
    cache.fetch_gex_chain.assert_not_called()


async def test_after_the_close_a_source_is_asked_now_and_then(history, monkeypatch):
    """Each answer stands for a while, whether there is an earlier chain to show or not."""
    evening = session_close(NOON.date()) + timedelta(hours=1)
    tomorrow = chain(spot=7310.0).assign(expiration="2026-12-31")
    clock = SimpleNamespace(now=1000.0)
    monkeypatch.setattr(flow, "monotonic", lambda: clock.now)
    service = flow.FlowService()
    with at(evening), source() as cache:
        cache.fetch_gex_chain.side_effect = TimeoutError("no answer")
        for _ in range(3):
            with pytest.raises(TimeoutError):
                await service.map(**STREAM, calculator=CALCULATOR)
        assert cache.fetch_gex_chain.await_count == 1

        await save(history, NOON, chain())
        assert (await service.map(**STREAM, calculator=CALCULATOR))["now"] == NOON
        assert cache.fetch_gex_chain.await_count == 1

        clock.now += flow.FAILURE_STANDS_SECONDS
        cache.fetch_gex_chain.side_effect = None
        cache.fetch_gex_chain.return_value = (tomorrow, 7310.0)
        for _ in range(3):
            assert (await service.map(**STREAM, calculator=CALCULATOR))["spot_price"] == 7310.0
        assert cache.fetch_gex_chain.await_count == 2

        # A later failure does not take the good chain away.
        clock.now += flow.ANSWER_STANDS_SECONDS
        cache.fetch_gex_chain.side_effect = TimeoutError("no answer")
        assert (await service.map(**STREAM, calculator=CALCULATOR))["spot_price"] == 7310.0
        assert cache.fetch_gex_chain.await_count == 3


async def test_after_the_close_a_slow_source_is_not_waited_for(history, monkeypatch):
    await save(history, NOON, chain())
    monkeypatch.setattr(flow, "CLOSED_WAIT_SECONDS", 0.02)
    answers = asyncio.Event()

    async def slow(*_, **__):
        await answers.wait()
        return chain(spot=7310.0).assign(expiration="2026-12-31"), 7310.0

    service = flow.FlowService()
    with at(session_close(NOON.date()) + timedelta(hours=1)), source() as cache:
        cache.fetch_gex_chain.side_effect = slow
        assert (await service.map(**STREAM, calculator=CALCULATOR))["now"] == NOON
        answers.set()
        assert (await service.map(**STREAM, calculator=CALCULATOR))["spot_price"] == 7310.0
        assert cache.fetch_gex_chain.await_count == 1


async def test_many_pages_at_once_read_and_price_a_chain_once(history):
    await save(history, NOON, chain())
    service = flow.FlowService()
    with (
        at(NOON + timedelta(minutes=1)),
        patch.object(flow, "_read_chain", wraps=flow._read_chain) as read,
        patch.object(flow, "dealer_map", wraps=flow.dealer_map) as priced,
    ):
        results = await asyncio.gather(
            *(service.map(**STREAM, calculator=CALCULATOR) for _ in range(8))
        )
    assert read.call_count == priced.call_count == 1
    assert all(result is results[0] for result in results)


async def test_counts_only_what_is_new_and_stops_at_the_moment_shown(history):
    service = flow.FlowService()
    for minute in range(3):
        await save(history, NOON + timedelta(minutes=minute), chain(volume=minute * 10))
    contracts = len(chain()) // 2
    with at(NOON + timedelta(minutes=2)):
        first = await service.activity(**STREAM)
    assert first["sides"]["call"]["pace"] == [contracts * 10] * 2
    assert first["sides"]["call"]["fit"] is None
    assert first["known_minutes"] == 2
    assert first["delay_minutes"] == 0

    await save(history, NOON + timedelta(minutes=3), chain(volume=50))
    with at(NOON + timedelta(minutes=3)):
        second = await service.activity(**STREAM)
    assert second["sides"]["put"]["pace"] == [contracts * 10] * 2 + [contracts * 30]
    assert second["captured_at"] == NOON + timedelta(minutes=3)

    playing = SimpleNamespace(timestamp=NOON + timedelta(minutes=1))
    assert (await service.activity(**STREAM, playing=playing))["sides"]["call"]["pace"] == [contracts * 10]


async def test_an_empty_day_says_so(history):
    with at(NOON):
        result = await flow.FlowService().activity(**STREAM)
    assert result["starts"] == [] and result["captured_at"] is None and result["hottest"] == []


async def test_made_up_demo_book_adds_up_to_the_net_gex_on_screen(history):
    playing = flow.get_demo_data_service().get_current_snapshot(symbol="SPX", now=NOON)
    result = await flow.FlowService().map(**STREAM, calculator=CALCULATOR, playing=playing)
    assert result["net_gex"] == pytest.approx(playing.net_gex, rel=1e-6)
    assert result["spot_price"] == playing.spot_price


async def test_made_up_demo_activity_builds_up_to_a_fit(history):
    playing = flow.get_demo_data_service().get_current_snapshot(symbol="SPX", now=NOON)
    result = await flow.FlowService().activity(**STREAM, playing=playing)
    assert result["is_synthetic"] is True
    assert result["sides"]["call"]["fit"]["usual"] > 0
    assert len(result["starts"]) == len(result["ends"]) == len(result["sides"]["put"]["pace"])


@pytest.mark.parametrize("seconds", [0, 5, 500, 5000])
def test_the_demo_plays_the_afternoon_while_the_market_is_closed(seconds):
    evening = datetime(2026, 12, 30, 19, 0, tzinfo=ET) + timedelta(seconds=seconds)
    shown = DemoDataService._demo_clock(evening)
    halfway = session_open(evening.date()) + timedelta(hours=3, minutes=15)
    assert halfway <= shown < session_close(evening.date()) - timedelta(minutes=30)
    assert DemoDataService._demo_clock(evening + timedelta(seconds=5)) != shown
    assert DemoDataService._demo_clock(NOON) == NOON


def test_the_routes_answer_in_the_demo_and_explain_a_failure():
    client = TestClient(app)
    drawn = client.get("/api/flow/map", params={"demo": True}).json()
    assert drawn["is_demo"] is True
    assert len(drawn["gamma"]) == len(drawn["times"])
    assert len(drawn["hedge"]) == len(drawn["times"]) - drawn["first_ahead"]
    assert client.get("/api/flow/activity", params={"demo": True}).json()["hottest"]
    broken = SimpleNamespace(map=AsyncMock(side_effect=RuntimeError("no usable quotes")))
    with patch("app.api.routes.flow.get_flow_service", return_value=broken):
        answer = client.get("/api/flow/map")
    assert answer.status_code >= 500
    assert "gamma map" in answer.json()["detail"]
