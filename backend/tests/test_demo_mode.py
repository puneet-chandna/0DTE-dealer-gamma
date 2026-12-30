"""Backend demo mode tests."""

from datetime import date, datetime, timedelta
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient

from app.core.analytics import BacktestResult
from app.core.constants import DEFAULT_RISK_FREE_RATE, SPX_DIVIDEND_YIELD
from app.core.gex_calculator import GEXCalculator
from app.core.vectorbt_backtester import VectorBTResult
from app.main import app
from app.models.schemas import GEXSnapshot

client = TestClient(app)
ET = ZoneInfo("America/New_York")


async def _raise_async_live_call(*args, **kwargs):
    raise AssertionError("live provider should not be called in demo mode")


def _raise_sync_live_call(*args, **kwargs):
    raise AssertionError("live provider should not be called in demo mode")


def _build_snapshot(
    *,
    spot_price: float,
    net_gex: float,
    zero_gamma_level: float,
    timestamp: datetime | None = None,
) -> GEXSnapshot:
    return GEXSnapshot(
        timestamp=timestamp or datetime(2026, 3, 25, 10, 30, tzinfo=ET),
        spot_price=spot_price,
        total_call_gex=-abs(net_gex) - 2.5e8,
        total_put_gex=2.5e8,
        net_gex=net_gex,
        zero_gamma_level=zero_gamma_level,
        gex_by_strike={float(round(spot_price)): net_gex / 4},
        dominant_strike=float(round(spot_price)),
        metrics={"capture_quality": 0.99},
    )


def test_current_gex_demo_mode_skips_live_provider(monkeypatch):
    """Demo current GEX should not hit the live provider path."""
    import app.api.routes.gex as gex_routes

    monkeypatch.setattr(gex_routes, "_get_live_gex_snapshot", _raise_async_live_call)

    response = client.get("/api/gex/current", params={"demo": "true"})

    assert response.status_code == 200
    data = response.json()
    assert (
        data["metrics"].get("is_demo_data") == 1.0
        or data["metrics"].get("is_replay_data") == 1.0
    )
    assert "net_gex" in data
    assert "gex_by_strike" in data


def test_current_gex_demo_mode_shapes_synthetic_fallback_from_latest_snapshot(monkeypatch):
    """Demo current GEX should anchor synthetic fallback to the latest persisted snapshot."""
    import app.api.routes.gex as gex_routes

    anchor_snapshot = _build_snapshot(
        spot_price=6030.0,
        net_gex=-8.2e8,
        zero_gamma_level=6021.5,
    )
    anchored_demo_snapshot = _build_snapshot(
        spot_price=6028.0,
        net_gex=-7.9e8,
        zero_gamma_level=6020.0,
    )

    class _AnchoredDemoService:
        def get_current_snapshot(self, symbol, now=None, *, anchor_snapshot, provider="demo"):
            assert symbol == "SPX"
            assert anchor_snapshot.spot_price == 6030.0
            assert provider == "yfinance"
            return anchored_demo_snapshot

    monkeypatch.setattr(gex_routes, "_get_replay_snapshot", AsyncMock(return_value=None))
    monkeypatch.setattr(
        gex_routes,
        "_get_latest_persisted_snapshot",
        AsyncMock(return_value=anchor_snapshot),
    )
    monkeypatch.setattr(gex_routes, "get_demo_data_service", lambda: _AnchoredDemoService())

    response = client.get(
        "/api/gex/current",
        params={"demo": "true", "provider": "yfinance", "symbol": "SPX"},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["spot_price"] == 6028.0
    assert data["zero_gamma_level"] == 6020.0
    assert data["net_gex"] == -7.9e8


def test_made_up_day_agrees_with_itself_whatever_reading_it_is_shaped_on(monkeypatch):
    """Zero gamma, net GEX, the strikes and the gamma map all come from one made-up chain."""
    import app.api.routes.gex as gex_routes
    from app.core.demo_data import DemoDataService

    anchor_snapshot = _build_snapshot(spot_price=6030.0, net_gex=-8.2e8, zero_gamma_level=6175.0)
    anchor_snapshot.metrics["zero_gamma_crossing_found"] = False
    now = datetime(2026, 3, 25, 13, 10, tzinfo=ET)

    for anchor in (None, anchor_snapshot):
        service = DemoDataService()
        snapshot = service.get_current_snapshot("SPX", now=now, anchor_snapshot=anchor)
        book = service.get_day_book("SPX", snapshot, anchor)
        rate = DEFAULT_RISK_FREE_RATE
        net, _ = book.exposure(
            np.array([snapshot.spot_price]), now, rate=rate, dividend_yield=SPX_DIVIDEND_YIELD
        )
        years = np.full(len(book.strikes), (book.expires[0] - now.timestamp()) / (365.25 * 86400))
        level, found, relation = GEXCalculator()._find_zero_gamma_level(
            book.strikes, book.types, np.abs(book.contracts), book.volatility, years,
            snapshot.spot_price, rate,
        )

        assert net[0] == pytest.approx(snapshot.net_gex)
        assert sum(snapshot.gex_by_strike.values()) == pytest.approx(snapshot.net_gex)
        assert snapshot.zero_gamma_level == pytest.approx(level, abs=0.01)
        assert snapshot.metrics["zero_gamma_crossing_found"] is found is True
        assert snapshot.metrics["zero_gamma_relation"] == relation

    monkeypatch.setattr(gex_routes, "_get_replay_snapshot", AsyncMock(return_value=None))
    monkeypatch.setattr(
        gex_routes, "_get_latest_persisted_snapshot", AsyncMock(return_value=anchor_snapshot)
    )
    data = client.get("/api/gex/current", params={"demo": "true", "provider": "yfinance"}).json()
    # The price stays near the reading it is shaped on.
    assert abs(data["spot_price"] - 6030.0) < 100


def test_current_gex_demo_mode_synthetic_fallback_includes_advanced_analytics(monkeypatch):
    """Synthetic demo current GEX should include advanced analytics when replay is unavailable."""
    import app.api.routes.gex as gex_routes

    monkeypatch.setattr(gex_routes, "_get_replay_snapshot", AsyncMock(return_value=None))
    monkeypatch.setattr(
        gex_routes,
        "_get_latest_persisted_snapshot",
        AsyncMock(return_value=None),
    )

    response = client.get(
        "/api/gex/current",
        params={"demo": "true", "provider": "tradier", "symbol": "SPX"},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["advanced_analytics"]["charm_vanna"] is not None
    assert data["advanced_analytics"]["hawkes"] is not None
    assert data["advanced_analytics"]["smoothed_net_gex"] is not None


def test_current_gex_demo_replay_backfills_advanced_analytics_when_missing(monkeypatch):
    """Replay demo current GEX should synthesize advanced analytics when older snapshots lack them."""
    import app.api.routes.gex as gex_routes

    replay_snapshot = _build_snapshot(
        spot_price=6031.0,
        net_gex=-7.4e8,
        zero_gamma_level=6020.0,
    )

    history_service = SimpleNamespace(
        get_historical_snapshots=AsyncMock(return_value=[replay_snapshot]),
    )
    monkeypatch.setattr(gex_routes, "get_historical_data_service", lambda: history_service)

    response = client.get(
        "/api/gex/current",
        params={"demo": "true", "provider": "tradier", "symbol": "SPX"},
    )

    assert response.status_code == 200
    data = response.json()
    assert data["metrics"]["is_replay_data"] == 1.0
    assert bool(data["metrics"]["advanced_analytics_synthetic"]) is True
    assert data["advanced_analytics"]["charm_vanna"] is not None
    assert data["advanced_analytics"]["hawkes"] is not None
    assert data["advanced_analytics"]["smoothed_net_gex"] is not None


def test_demo_iv_surface_endpoint_skips_live_market_calls(monkeypatch):
    """Demo IV surface should still avoid live provider and yfinance access."""
    import app.api.routes.analytics as analytics_routes

    monkeypatch.setattr(analytics_routes, "get_data_client", _raise_sync_live_call)
    iv_response = client.get("/api/analytics/iv-surface", params={"demo": "true", "symbol": "SPY"})

    assert iv_response.status_code == 200
    assert iv_response.json()["count"] > 0


def test_demo_websocket_identifies_demo_stream(monkeypatch):
    """Demo WebSocket stream should identify itself explicitly."""
    import app.api.websocket as websocket_routes

    monkeypatch.setattr(websocket_routes, "get_data_client", _raise_sync_live_call)

    with client.websocket_connect("/ws/gex-stream?demo=true") as websocket:
        connection_data = websocket.receive_json()
        update = websocket.receive_json()

    assert connection_data["type"] == "connected"
    assert connection_data["data"]["mode"] == "demo"
    assert update["type"] == "gex_update"
    assert update["data"]["is_demo"] is True


@pytest.mark.asyncio
async def test_demo_websocket_shapes_synthetic_fallback_from_latest_snapshot(monkeypatch):
    """Demo WebSocket fallback should anchor synthetic updates to the latest persisted snapshot."""
    import app.api.websocket as websocket_routes
    from app.config import Settings

    anchor_snapshot = _build_snapshot(
        spot_price=6012.0,
        net_gex=-6.7e8,
        zero_gamma_level=6005.0,
    )

    class _AnchoredDemoService:
        def get_current_snapshot(self, symbol="SPX", now=None, *, anchor_snapshot, provider="demo"):
            assert symbol == "SPX"
            assert anchor_snapshot.spot_price == 6012.0
            assert provider == "yfinance"
            return _build_snapshot(spot_price=6010.0, net_gex=-6.5e8, zero_gamma_level=6004.0)

    history_service = SimpleNamespace(
        get_historical_snapshots=AsyncMock(return_value=[]),
        get_latest_snapshot=AsyncMock(return_value=anchor_snapshot),
    )

    monkeypatch.setattr(
        websocket_routes,
        "get_historical_data_service",
        lambda: history_service,
    )
    monkeypatch.setattr(
        websocket_routes,
        "get_demo_data_service",
        lambda: _AnchoredDemoService(),
    )

    payload = await websocket_routes._get_gex_update(
        Settings(data_provider="yfinance"),
        demo=True,
        symbol="SPX",
        provider="yfinance",
    )

    assert payload["spot_price"] == 6010.0
    assert payload["zero_gamma_level"] == 6004.0
    assert payload["is_demo"] is True


@pytest.mark.asyncio
async def test_demo_websocket_synthetic_fallback_includes_advanced_analytics(monkeypatch):
    """Synthetic demo websocket fallback should include advanced analytics payloads."""
    import app.api.websocket as websocket_routes
    from app.config import Settings

    history_service = SimpleNamespace(
        get_historical_snapshots=AsyncMock(return_value=[]),
        get_latest_snapshot=AsyncMock(return_value=None),
    )

    monkeypatch.setattr(
        websocket_routes,
        "get_historical_data_service",
        lambda: history_service,
    )

    payload = await websocket_routes._get_gex_update(
        Settings(data_provider="tradier"),
        demo=True,
        symbol="SPX",
        provider="tradier",
    )

    assert payload["is_demo"] is True
    assert payload["is_replay"] is False
    assert payload["advanced_analytics"]["charm_vanna"] is not None
    assert payload["advanced_analytics"]["hawkes"] is not None


@pytest.mark.asyncio
async def test_demo_websocket_replay_backfills_advanced_analytics_when_missing(monkeypatch):
    """Replay demo websocket updates should synthesize advanced analytics when older snapshots lack them."""
    import app.api.websocket as websocket_routes
    from app.config import Settings

    replay_snapshot = _build_snapshot(
        spot_price=6014.0,
        net_gex=-5.8e8,
        zero_gamma_level=6008.0,
    )
    history_service = SimpleNamespace(
        get_historical_snapshots=AsyncMock(return_value=[replay_snapshot]),
    )

    monkeypatch.setattr(
        websocket_routes,
        "get_historical_data_service",
        lambda: history_service,
    )

    payload = await websocket_routes._get_gex_update(
        Settings(data_provider="tradier"),
        demo=True,
        symbol="SPX",
        provider="tradier",
    )

    assert payload["is_demo"] is True
    assert payload["is_replay"] is True
    assert bool(payload["metrics"]["advanced_analytics_synthetic"]) is True
    assert payload["advanced_analytics"]["charm_vanna"] is not None
    assert payload["advanced_analytics"]["hawkes"] is not None


def test_demo_plays_saved_captures_in_order_for_every_reader(monkeypatch):
    """The stream and the requests show one capture at a time, and new captures do not move it."""
    from app.core import demo_data

    clock = [1_000_000.0]
    monkeypatch.setattr(demo_data, "unix_time", lambda: clock[0])
    service = demo_data.DemoDataService()
    opened = datetime(2026, 4, 1, 10, 0, tzinfo=ET)
    captures = [
        _build_snapshot(
            spot_price=6000.0 + minute,
            net_gex=1e8,
            zero_gamma_level=6000.0,
            timestamp=opened + timedelta(minutes=minute),
        )
        for minute in range(4)
    ]

    def play(seconds, saved):
        clock[0] += seconds
        return service.now_playing(saved, symbol="SPX", provider="yfinance")

    first = play(0, captures[:3])
    assert first.spot_price == 6001.0
    assert play(1, captures[:3]) == first
    # The history read again gives equal captures in new objects, which is no reason to move on.
    assert play(0, [capture.model_copy(deep=True) for capture in captures]) == first
    second, third = play(5, captures), play(5, captures)
    assert [second.spot_price, third.spot_price] == [6002.0, 6003.0]
    # In order, the activity model sees volume grow, so the demo has activity to show.
    assert third.advanced_analytics.hawkes.baseline_ready
    assert third.advanced_analytics.hawkes.call_intensity > 0
    assert third.advanced_analytics.hawkes.put_intensity > 0
    assert play(5, captures).spot_price == 6002.0
    # What a reader does with its copy stays with that reader.
    play(0, captures).metrics["changed"] = 1.0
    assert "changed" not in play(0, captures).metrics


def test_websocket_rejects_unsupported_symbol():
    """WebSocket should reject symbols outside the allowlist."""
    with pytest.raises(Exception):
        with client.websocket_connect("/ws/gex-stream?symbol=bad-symbol"):
            pass


def test_demo_session_is_deterministic_for_the_same_minute():
    """Demo session should be stable inside a minute and change with the next one."""
    from app.core.demo_data import DemoDataService

    service = DemoDataService()
    reference = datetime(2026, 3, 20, 10, 15, 2, tzinfo=ET)

    first = service.get_current_snapshot("SPY", now=reference)
    second = service.get_current_snapshot("SPY", now=reference)
    next_minute = service.get_current_snapshot(
        "SPY",
        now=datetime(2026, 3, 20, 10, 16, 2, tzinfo=ET),
    )

    assert first.net_gex == second.net_gex
    assert first.spot_price == second.spot_price
    assert first.zero_gamma_level == second.zero_gamma_level
    assert (
        next_minute.net_gex != first.net_gex
        or next_minute.spot_price != first.spot_price
        or next_minute.zero_gamma_level != first.zero_gamma_level
    )


def test_demo_session_treats_naive_datetimes_as_utc():
    """Naive datetimes should be interpreted consistently before ET conversion."""
    from app.core.demo_data import DemoDataService

    normalized = DemoDataService._normalize_now(datetime(2026, 3, 20, 14, 30, 0))

    assert normalized.tzinfo == ET
    assert normalized.hour == 10
    assert normalized.minute == 30


@pytest.mark.parametrize(
    ("net", "call", "put"),
    [(1.2e9, 3.0e9, -1.8e9), (-2.5e9, 1.0e9, -3.5e9), (4.0e9, 4.0e9, 0.0), (None, None, None)],
)
def test_demo_call_gex_adds_and_put_gex_takes_away(net, call, put):
    """Demo follows the app's convention every minute, and matches the reading it is shaped on."""
    from app.core.demo_data import DemoDataService

    day = date(2026, 3, 25)
    session = DemoDataService._get_session("SPX", day)
    if net is not None:
        session = DemoDataService._get_anchored_session("SPX", day, 5900.0, net, call, put)
    gex = session.gex_data

    assert (gex["total_call_gex"] >= 0).all()
    assert (gex["total_put_gex"] <= 0).all()
    assert (gex["total_call_gex"] + gex["total_put_gex"]).to_numpy() == pytest.approx(
        gex["net_gex"].to_numpy()
    )
    if put is not None:
        assert gex["total_call_gex"].mean() == pytest.approx(call)
        assert gex["total_put_gex"].mean() == pytest.approx(put)


@pytest.mark.parametrize(
    ("now", "first", "last"),
    [
        (datetime(2026, 3, 25, 11, 0, tzinfo=ET), "2026-03-25 09:30", "2026-03-25 11:00"),
        (datetime(2026, 3, 25, 8, 29, tzinfo=ET), "2026-03-24 09:30", "2026-03-24 15:59"),
        (datetime(2026, 11, 27, 18, 0, tzinfo=ET), "2026-11-27 09:30", "2026-11-27 12:59"),
        (datetime(2026, 12, 25, 12, 0, tzinfo=ET), "2026-12-24 09:30", "2026-12-24 12:59"),
    ],
    ids=["during the session", "before the open", "early close", "holiday"],
)
def test_demo_history_never_runs_past_the_current_time(now, first, last):
    from app.core.demo_data import DemoDataService

    service = DemoDataService()
    snapshots = service.get_historical_snapshots("SPX", now.date(), now.date(), "1min", now=now)

    assert f"{snapshots[0].timestamp:%Y-%m-%d %H:%M}" == first
    assert f"{snapshots[-1].timestamp:%Y-%m-%d %H:%M}" == last
    assert service.get_current_snapshot("SPX", now=now).spot_price == snapshots[-1].spot_price


@pytest.mark.parametrize("interval", ["5m", "1h", "1d", "1wk"])
def test_demo_history_in_larger_steps_is_never_in_the_future(interval):
    from app.core.demo_data import DemoDataService

    now = datetime(2026, 12, 30, 11, 0, tzinfo=ET)
    snapshots = DemoDataService().get_historical_snapshots(
        "SPX", date(2026, 12, 14), now.date(), interval, now=now
    )

    assert snapshots
    assert all(snapshot.timestamp <= now for snapshot in snapshots)


@pytest.mark.parametrize("interval", ["1m", "5m", "1h", "1d", "1wk"])
def test_strikes_of_a_longer_step_add_up_to_its_net_gex(interval):
    from app.core.demo_data import DemoDataService

    now = datetime(2026, 3, 25, 15, 58, tzinfo=ET)
    rows = DemoDataService().get_historical_snapshots(
        "SPX", date(2026, 3, 23), date(2026, 3, 25), interval, now=now
    )
    assert rows
    for snapshot in rows[-3:]:
        assert sum(snapshot.gex_by_strike.values()) == pytest.approx(snapshot.net_gex, rel=1e-6)


def test_demo_history_endpoint_returns_the_whole_session():
    response = client.get(
        "/api/gex/historical",
        params={"start_date": "2026-03-24", "end_date": "2026-03-24", "interval": "1m", "demo": True},
    )

    assert response.json()["count"] == 390


def test_demo_vectorbt_backtest_always_uses_requested_range_synthetic_series(monkeypatch):
    """Demo vectorbt backtests should bypass persisted backtest helpers entirely."""
    import app.api.routes.analytics as analytics_routes

    anchor_snapshot = _build_snapshot(
        spot_price=6030.0,
        net_gex=-8.2e8,
        zero_gamma_level=6021.5,
    )
    history_service = SimpleNamespace(
        run_vectorbt_backtest=AsyncMock(
            side_effect=AssertionError("persisted vectorbt backtest should not be used in demo mode")
        ),
        get_latest_snapshot=AsyncMock(return_value=anchor_snapshot),
    )
    captured_demo_request: dict[str, object] = {}

    class _DemoService:
        def get_time_series(self, symbol, start_date, end_date, interval="1min", *, anchor_snapshot=None):
            captured_demo_request.update(
                {
                    "symbol": symbol,
                    "start_date": start_date,
                    "end_date": end_date,
                    "anchor_snapshot": anchor_snapshot,
                }
            )
            index = pd.date_range("2025-01-01 09:30", periods=3, freq="1min", tz=ET)
            return pd.DataFrame({"close": [6000., 6010., 6020.]}, index=index), pd.DataFrame({"net_gex": [-1e9] * 3}, index=index)

    monkeypatch.setattr(
        analytics_routes,
        "get_historical_data_service",
        lambda: history_service,
    )
    monkeypatch.setattr(
        analytics_routes,
        "get_demo_data_service",
        lambda: _DemoService(),
    )

    demo_result = VectorBTResult(
        total_return=0.08,
        sharpe_ratio=1.6,
        sortino_ratio=2.0,
        calmar_ratio=1.1,
        max_drawdown=-0.05,
        total_trades=6,
        winning_trades=4,
        losing_trades=2,
        win_rate=4 / 6,
        profit_factor=1.8,
        avg_trade_return=0.012,
        best_trade=0.04,
        worst_trade=-0.01,
        avg_trade_duration_minutes=42.0,
        start_date=datetime(2025, 1, 1, 9, 30, tzinfo=ET),
        end_date=datetime(2025, 3, 1, 15, 55, tzinfo=ET),
        equity_curve=[100000.0, 103500.0, 108000.0],
    )

    with patch(
        "app.core.vectorbt_backtester.VectorBTBacktester.run_gex_signal_backtest",
        return_value=demo_result,
    ):
        response = client.get(
            "/api/analytics/vectorbt-backtest",
            params={
                "provider": "yfinance",
                "symbol": "SPX",
                "start_date": "2025-01-01",
                "end_date": "2025-03-01",
                "demo": "true",
            },
        )

    assert response.status_code == 200
    body = response.json()
    assert body["start_date"].startswith("2025-01-01T09:30:00")
    assert body["end_date"].startswith("2025-03-01T15:55:00")
    assert captured_demo_request == {
        "symbol": "SPX",
        "start_date": date(2025, 1, 1),
        "end_date": date(2025, 3, 1),
        "anchor_snapshot": anchor_snapshot,
    }
    history_service.get_latest_snapshot.assert_awaited_once_with(
        provider="yfinance",
        symbol="SPX",
    )


def test_demo_legacy_backtest_always_uses_requested_range_synthetic_series(monkeypatch):
    """Demo legacy backtests should bypass persisted backtest helpers entirely."""
    import app.api.routes.analytics as analytics_routes

    anchor_snapshot = _build_snapshot(
        spot_price=5995.0,
        net_gex=-6.1e8,
        zero_gamma_level=6004.5,
    )
    history_service = SimpleNamespace(
        run_backtest=AsyncMock(
            side_effect=AssertionError("persisted legacy backtest should not be used in demo mode")
        ),
        get_latest_snapshot=AsyncMock(return_value=anchor_snapshot),
    )
    captured_demo_request: dict[str, object] = {}

    class _DemoService:
        def get_time_series(self, symbol, start_date, end_date, interval="1min", *, anchor_snapshot=None):
            captured_demo_request.update(
                {
                    "symbol": symbol,
                    "start_date": start_date,
                    "end_date": end_date,
                    "anchor_snapshot": anchor_snapshot,
                }
            )
            index = pd.date_range("2025-01-01 09:30", periods=3, freq="1min", tz=ET)
            return pd.DataFrame({"close": [6000., 6010., 6020.]}, index=index), pd.DataFrame({"net_gex": [-1e9] * 3}, index=index)

    monkeypatch.setattr(
        analytics_routes,
        "get_historical_data_service",
        lambda: history_service,
    )
    monkeypatch.setattr(
        analytics_routes,
        "get_demo_data_service",
        lambda: _DemoService(),
    )

    demo_result = BacktestResult(
        total_trades=5,
        winning_trades=3,
        losing_trades=2,
        win_rate=0.6,
        total_return=0.07,
        average_return=0.013,
        sharpe_ratio=1.4,
        max_drawdown=-0.04,
        profit_factor=1.7,
        average_trade_duration=37.0,
        start_date=datetime(2025, 1, 1, 9, 30, tzinfo=ET),
        end_date=datetime(2025, 3, 1, 15, 55, tzinfo=ET),
    )

    with patch.object(
        analytics_routes.TradingStrategy,
        "volatility_breakout_strategy",
        return_value=demo_result,
    ):
        response = client.get(
            "/api/analytics/backtest",
            params={
                "provider": "yfinance",
                "symbol": "SPX",
                "start_date": "2025-01-01",
                "end_date": "2025-03-01",
                "demo": "true",
            },
        )

    assert response.status_code == 200
    body = response.json()
    assert body["start_date"].startswith("2025-01-01T09:30:00")
    assert body["end_date"].startswith("2025-03-01T15:55:00")
    assert captured_demo_request == {
        "symbol": "SPX",
        "start_date": date(2025, 1, 1),
        "end_date": date(2025, 3, 1),
        "anchor_snapshot": anchor_snapshot,
    }
    history_service.get_latest_snapshot.assert_awaited_once_with(
        provider="yfinance",
        symbol="SPX",
    )


@pytest.mark.parametrize(
    ("endpoint", "start_date", "end_date"),
    [
        ("/api/analytics/vectorbt-backtest", "2026-03-28", "2026-03-29"),
        ("/api/analytics/vectorbt-backtest", "2026-03-26", "2026-03-28"),
        ("/api/analytics/backtest", "2026-03-28", "2026-03-29"),
        ("/api/analytics/backtest", "2026-03-26", "2026-03-28"),
    ],
)
def test_backtest_endpoints_reject_future_dates_against_current_new_york_market_date(
    monkeypatch,
    endpoint,
    start_date,
    end_date,
):
    """Future backtest dates should fail fast against the New York market date."""
    import app.api.routes.analytics as analytics_routes

    history_service = SimpleNamespace(
        run_vectorbt_backtest=AsyncMock(
            side_effect=AssertionError("persisted vectorbt backtest should not run for future dates")
        ),
        run_backtest=AsyncMock(
            side_effect=AssertionError("persisted legacy backtest should not run for future dates")
        ),
        get_latest_snapshot=AsyncMock(
            side_effect=AssertionError("demo anchor lookup should not run for future dates")
        ),
    )

    monkeypatch.setattr(
        analytics_routes,
        "get_current_trading_date",
        lambda now=None: date(2026, 3, 27),
    )
    monkeypatch.setattr(
        analytics_routes,
        "get_historical_data_service",
        lambda: history_service,
    )

    response = client.get(
        endpoint,
        params={
            "provider": "yfinance",
            "symbol": "SPX",
            "start_date": start_date,
            "end_date": end_date,
            "demo": "true",
        },
    )

    assert response.status_code == 400
    detail = response.json()["detail"]
    assert "2026-03-27" in detail
    assert "new york market date" in detail.lower()


@pytest.mark.parametrize("anchor_net_gex", [4.5e9, -8.1e9])
def test_anchored_demo_day_still_moves_around_a_large_net_gex(anchor_net_gex):
    """A large live reading should move the synthetic day, not flatten it."""
    from app.core.demo_data import DemoDataService

    trading_date = date(2026, 3, 27)
    base = DemoDataService._get_session("SPX", trading_date).gex_data["net_gex"]
    anchored = DemoDataService._get_anchored_session(
        "SPX", trading_date, 6000.0, anchor_net_gex, None, None
    ).gex_data["net_gex"]

    assert anchored.mean() == pytest.approx(anchor_net_gex)
    assert anchored.std() > base.std() / 2
