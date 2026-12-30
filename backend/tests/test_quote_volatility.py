"""Volatility from delayed quotes must not depend on the live price moving underneath them."""

from datetime import datetime
from unittest.mock import AsyncMock, MagicMock, patch
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd
import pytest
from fastapi.testclient import TestClient
from scipy.stats import norm

from app.core.gex_calculator import GEXCalculator
from app.core.quote_volatility import volatility_from_quotes
from app.core.snapshot_quality import evaluate_snapshot_quality
from app.core.yfinance_provider import YFinanceClient
from app.main import app

ET = ZoneInfo("America/New_York")
QUOTED_AT = datetime(2026, 12, 29, 12, 14, tzinfo=ET)
YEARS = (3 * 60 + 46) / (365.25 * 24 * 60)
QUOTED_PRICE = 7360.0


def smile(strikes):
    return 0.06 + 2.0 * np.abs(strikes / QUOTED_PRICE - 1)


def chain(*, yahoo_volatility: float = 1e-5) -> pd.DataFrame:
    """Quotes made when the index was at 7360, carrying Yahoo's broken put volatility."""
    strikes = np.arange(7260.0, 7461.0, 10.0)
    sigma = smile(strikes) * np.sqrt(YEARS)
    d1 = np.log(QUOTED_PRICE / strikes) / sigma + sigma / 2
    call = QUOTED_PRICE * norm.cdf(d1) - strikes * norm.cdf(d1 - sigma)
    rows = []
    for index, strike in enumerate(strikes):
        for kind, mid in (("call", call[index]), ("put", call[index] - QUOTED_PRICE + strike)):
            broken = kind == "put" and strike > QUOTED_PRICE
            rows.append({
                "symbol": f"{kind}{strike}", "strike": strike, "type": kind,
                "bid": mid - 0.001, "ask": mid + 0.001, "mid": mid,
                "open_interest": 5000 if kind == "put" else 4000, "volume": 10,
                "expiration": "2026-12-29", "last_trade_at": QUOTED_AT.isoformat(),
                "implied_vol": yahoo_volatility if broken else smile(strike),
            })
    return pd.DataFrame(rows)


@pytest.mark.parametrize("live_price", [7345.0, 7360.0, 7375.0])
def test_volatility_is_recovered_whatever_the_live_price_did_since(live_price):
    options = chain()
    volatility = volatility_from_quotes(options, spot_price=live_price, years=YEARS)
    assert volatility is not None
    # Further out the quotes have no bid, so those strikes share the nearest solved value.
    near = (options["strike"] / QUOTED_PRICE - 1).abs() < 0.0045
    np.testing.assert_allclose(volatility[near], smile(options.loc[near, "strike"]), rtol=0.02)


def test_call_and_put_at_a_strike_share_one_volatility():
    options = chain()
    options["implied_vol"] = volatility_from_quotes(options, spot_price=7355.0, years=YEARS)
    assert (options.groupby("strike")["implied_vol"].nunique() == 1).all()


def test_unquoted_strike_takes_the_volatility_between_its_neighbours():
    options = chain()
    gap = options["strike"] == 7380.0
    options.loc[gap, ["bid", "ask"]] = 0.0
    volatility = volatility_from_quotes(options, spot_price=7355.0, years=YEARS)
    assert volatility is not None
    np.testing.assert_allclose(volatility[gap], smile(7380.0), rtol=0.02)


@pytest.mark.parametrize("spoil", [
    lambda options: options.assign(bid=0.0, ask=0.0),
    lambda options: options[options["type"] == "call"],
    lambda options: options.assign(mid=np.nan),
    lambda options: options.iloc[0:0],
])
def test_unusable_quotes_are_refused(spoil):
    assert volatility_from_quotes(spoil(chain()), spot_price=7355.0, years=YEARS) is None


def test_quotes_from_another_price_scale_or_after_expiry_are_refused():
    assert volatility_from_quotes(chain(), spot_price=735.5, years=YEARS) is None
    assert volatility_from_quotes(chain(), spot_price=7355.0, years=0.0) is None


def test_repair_keeps_both_sides_in_the_gamma_total():
    options = chain()
    live_price = 7355.0
    calculator = GEXCalculator()

    before = calculator.calculate_gex_from_chain(options, live_price, QUOTED_AT)
    repaired = YFinanceClient.use_quoted_volatility(options, live_price)
    after = calculator.calculate_gex_from_chain(repaired, live_price, QUOTED_AT)

    # Puts hold more open interest at every strike, so the total must be negative.
    assert after.net_gex < 0
    assert abs(after.total_put_gex) == pytest.approx(after.total_call_gex * 5000 / 4000)
    assert abs(before.total_put_gex) < abs(after.total_put_gex)
    flags = evaluate_snapshot_quality(after, options_df=repaired, provider="yfinance").quality_flags
    assert "put_iv_corrupted" not in flags


def test_unrepairable_chain_keeps_yahoo_values_so_quality_checks_still_reject_it():
    options = chain().assign(bid=0.0, ask=0.0)
    pd.testing.assert_frame_equal(YFinanceClient.use_quoted_volatility(options, 7355.0), options)


@pytest.fixture
def captured_price_history():
    history = MagicMock()
    history.get_technical_indicators = AsyncMock(return_value={
        "symbol": "SPY", "period": "1d", "indicators": ["RSI"], "count": 1,
        "data": [{"timestamp": "2026-12-29T12:20:00-05:00", "close": 1.0}],
    })
    with patch("app.api.routes.analytics.get_historical_data_service", return_value=history):
        yield history


def test_a_few_captures_do_not_hide_the_days_price_bars(captured_price_history):
    bars = pd.DataFrame(
        {"Open": 736.0, "High": 737.0, "Low": 735.0, "Close": 736.5, "Volume": 1000},
        index=pd.date_range("2026-12-29 09:30", periods=36, freq="5min", tz=ET),
    )
    with patch("app.api.routes.analytics._load_yfinance_history", return_value=bars):
        response = TestClient(app).get(
            "/api/analytics/technical-indicators?symbol=SPY&period=1d&interval=5m&indicators=RSI"
        )
    assert response.json()["count"] == 36


@pytest.mark.parametrize("failure", [
    {"return_value": pd.DataFrame()}, {"side_effect": RuntimeError("rate limited")},
])
def test_captures_stand_in_when_price_bars_are_unavailable(captured_price_history, failure):
    with patch("app.api.routes.analytics._load_yfinance_history", **failure):
        response = TestClient(app).get(
            "/api/analytics/technical-indicators?symbol=SPY&period=1d&interval=5m&indicators=RSI"
        )
    assert response.status_code == 200
    assert response.json()["data"][0]["close"] == 1.0


def surface_from(fetch_result) -> dict:
    """Ask for live volatility while an older capture is already saved."""
    saved = {"symbol": "SPX", "spot_price": 1.0, "surface": [], "skew": [], "count": 0}
    history = MagicMock()
    history.get_iv_surface = AsyncMock(return_value=saved)
    cache = MagicMock()
    cache.fetch_gex_chain = AsyncMock(**fetch_result)
    rate = MagicMock()
    rate.get_rate.return_value = 0.0
    with (
        patch("app.api.routes.analytics.get_historical_data_service", return_value=history),
        patch("app.api.routes.analytics.get_data_client"),
        patch("app.api.routes.analytics.get_cache", return_value=cache),
        patch("app.core.rate_provider.get_rate_provider", return_value=rate),
    ):
        response = TestClient(app).get("/api/analytics/iv-surface?symbol=SPX&provider=yfinance")
    assert response.status_code == 200
    return response.json()


def test_live_volatility_is_shown_instead_of_an_old_capture():
    live = YFinanceClient.use_quoted_volatility(chain(), 7355.0)
    payload = surface_from({"return_value": (live, 7355.0)})
    assert payload["spot_price"] == 7355.0
    by_strike = {(point["strike"], point["type"]): point["iv"] for point in payload["surface"]}
    assert by_strike[(7380.0, "call")] == by_strike[(7380.0, "put")] == pytest.approx(smile(7380.0), rel=0.02)


@pytest.mark.parametrize("fetch_result", [
    {"side_effect": RuntimeError("rate limited")},
    {"return_value": (pd.DataFrame(), 7355.0)},
])
def test_saved_volatility_stands_in_when_the_provider_cannot_answer(fetch_result):
    assert surface_from(fetch_result)["spot_price"] == 1.0
