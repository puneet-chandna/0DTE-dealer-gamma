"""SPX shown from SPY options must keep SPY's dollars, live and in saved history."""

import json
import sqlite3
from datetime import datetime
from pathlib import Path
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import pandas as pd
import pytest

from alembic import command
from alembic.config import Config
from app.config import get_settings
from app.core.gex_calculator import CALCULATION_VERSION, GEXCalculator
from app.core.yfinance_provider import YFinanceClient
from app.services.historical_data import HistoricalDataService

ET = ZoneInfo("America/New_York")
NOW = datetime(2026, 12, 29, 12, tzinfo=ET)


def spy_chain() -> SimpleNamespace:
    strikes = [728.0, 732.0, 736.0, 740.0, 744.0]
    side = pd.DataFrame({
        "contractSymbol": [f"SPY{strike}" for strike in strikes], "strike": strikes,
        "lastTradeDate": pd.Timestamp(NOW), "bid": 1.0, "ask": 1.1, "volume": 10,
        "impliedVolatility": 0.12,
    })
    return SimpleNamespace(
        calls=side.assign(openInterest=[100, 900, 5000, 8000, 3000]),
        puts=side.assign(openInterest=[4000, 7000, 6000, 700, 50]),
    )


@pytest.fixture
def yahoo(monkeypatch):
    ticker = SimpleNamespace(options=("2026-12-29",), option_chain=lambda _: spy_chain())
    monkeypatch.setattr("app.core.yfinance_provider.yf.Ticker", lambda symbol: ticker)
    return YFinanceClient()


async def test_spx_from_spy_options_has_the_same_dollars_as_spy(yahoo):
    spy_options = await yahoo.get_options_chain_snapshot("SPY", NOW.date())
    spx_options = await yahoo.get_options_chain_snapshot("SPX", NOW.date())
    calculator = GEXCalculator()
    spy = calculator.calculate_gex_from_chain(spy_options, 736.0, NOW)
    spx = calculator.calculate_gex_from_chain(spx_options, 7360.0, NOW)

    assert abs(spy.net_gex) > 1e7
    assert spx.net_gex == pytest.approx(spy.net_gex)
    assert spx.total_call_gex == pytest.approx(spy.total_call_gex)
    assert spx.total_put_gex == pytest.approx(spy.total_put_gex)
    assert spx.gex_by_strike[7360.0] == pytest.approx(spy.gex_by_strike[736.0])
    assert spx.zero_gamma_level == pytest.approx(spy.zero_gamma_level * 10)
    flows, spy_flows = (item.advanced_analytics.charm_vanna for item in (spx, spy))
    assert flows.charm_flow == pytest.approx(spy_flows.charm_flow)
    assert flows.vanna_flow == pytest.approx(spy_flows.vanna_flow)
    # What people see stays what Yahoo reported.
    assert spx_options["open_interest"].tolist() == spy_options["open_interest"].tolist()


async def test_a_saved_chain_without_its_contract_size_is_rebuilt_at_the_right_scale(yahoo):
    options = await yahoo.get_options_chain_snapshot("SPX", NOW.date())
    payload = HistoricalDataService._serialize_options_payload(options)
    old_payload = [
        {key: value for key, value in row.items() if key != "contract_multiplier"}
        for row in payload
    ]
    calculator = GEXCalculator()
    expected = calculator.calculate_gex_from_chain(options, 7360.0, NOW).net_gex
    for saved in (payload, old_payload):
        record = SimpleNamespace(
            provider="yfinance", symbol="SPX", payload=saved, source_metadata={},
            expiration_date=NOW.date(),
        )
        restored = HistoricalDataService._deserialize_options_payload(record)
        rebuilt = calculator.calculate_gex_from_chain(restored, 7360.0, NOW)
        assert rebuilt.net_gex == pytest.approx(expected)


def test_updating_rescales_saved_spx_once_and_leaves_the_rest(tmp_path, monkeypatch):
    database = tmp_path / "history.db"
    monkeypatch.setenv("DATABASE_URL", f"sqlite+aiosqlite:///{database}")
    get_settings.cache_clear()
    config = Config()
    config.set_main_option("script_location", str(Path(__file__).parent.parent / "alembic"))
    command.upgrade(config, "20260323_0001")

    metrics = {"calculation_version": "sticky_iv_delta_scenarios_v1", "gex_billions": 5.0,
               "regime_code": 1.0, "quality_flags": []}
    unlabelled = {"quality_flags": []}
    already_right = {**metrics, "calculation_version": CALCULATION_VERSION}
    with sqlite3.connect(database) as saved:
        for row, (provider, symbol, stored) in enumerate(
            [
                ("yfinance", "SPX", metrics),
                ("yfinance", "SPY", metrics),
                ("tradier", "SPX", metrics),
                ("yfinance", "SPX", already_right),
                ("yfinance", "SPX", unlabelled),
            ],
            start=1,
        ):
            saved.execute(
                "INSERT INTO market_sessions (id, provider, symbol, trading_date) VALUES (?,?,?,?)",
                (row, provider, symbol, f"2026-12-{row}"),
            )
            saved.execute(
                "INSERT INTO gex_snapshots VALUES (?,?,?,?,?,7360,8e9,-3e9,5e9,7350,7360,?)",
                (row, row, provider, symbol, f"2026-12-{row:02}T12:00:00-05:00", json.dumps(stored)),
            )
            saved.execute("INSERT INTO gex_by_strike_points VALUES (?,?,7360,5e9)", (row, row))

    def rows():
        with sqlite3.connect(database) as saved:
            return saved.execute(
                "SELECT s.net_gex, s.total_call_gex, s.total_put_gex, p.gex_value, s.spot_price, "
                "s.zero_gamma_level, s.metrics FROM gex_snapshots s "
                "JOIN gex_by_strike_points p ON p.snapshot_id = s.id ORDER BY s.id"
            ).fetchall()

    try:
        command.upgrade(config, "head")
        command.upgrade(config, "head")
        proxy, *others, unlabelled_proxy = rows()
        assert proxy[:6] == pytest.approx((0.5e9, 0.8e9, -0.3e9, 0.5e9, 7360, 7350))
        assert json.loads(proxy[6]) == {
            "calculation_version": CALCULATION_VERSION, "gex_billions": pytest.approx(0.5),
            "regime_code": 0.0, "quality_flags": [], "contract_size_rescaled": 1,
        }
        assert unlabelled_proxy[0] == pytest.approx(0.5e9)
        assert "calculation_version" not in json.loads(unlabelled_proxy[6])
        for other in others:
            assert other[:6] == (5e9, 8e9, -3e9, 5e9, 7360, 7350)
            assert json.loads(other[6]) == {**metrics, "calculation_version": CALCULATION_VERSION}
        command.downgrade(config, "20260323_0001")
        proxy, spy, tradier, new_capture, unlabelled_proxy = rows()
        assert (proxy[0], spy[0], tradier[0], unlabelled_proxy[0]) == pytest.approx((5e9,) * 4)
        assert json.loads(proxy[6]) == metrics
        assert json.loads(unlabelled_proxy[6]) == unlabelled
        # The old version of the app expects its own scale for what the new one captured.
        assert (new_capture[0], new_capture[3]) == pytest.approx((50e9, 50e9))
    finally:
        get_settings.cache_clear()
