"""The dealer map must agree with the GEX figures and only price what can be known."""

from datetime import datetime, timedelta

import numpy as np
import pandas as pd
import pytest

from app.core.dealer_map import Book, dealer_map, map_times, session_for
from app.core.gex_calculator import GEXCalculator
from app.core.market_calendar import ET

NOW = datetime(2026, 12, 30, 13, 2, tzinfo=ET)
CLOSE = datetime(2026, 12, 30, 16, 0, tzinfo=ET)
SPOT = 7300.0
CALCULATOR = GEXCalculator(risk_free_rate=0.04, dividend_yield=0.012)
RATES = {"rate": CALCULATOR.risk_free_rate, "dividend_yield": CALCULATOR.dividend_yield}


def chain(calls: int = 1000, puts: int = 2000, expiration: str = "2026-12-30") -> pd.DataFrame:
    rows = [
        {
            "strike": float(strike),
            "type": side,
            "expiration": expiration,
            "open_interest": calls if side == "call" else puts,
            "implied_vol": 0.15,
            "bid": 1.0,
            "ask": 1.2,
        }
        for strike in range(7200, 7401, 10)
        for side in ("call", "put")
    ]
    return pd.DataFrame(rows)


def price(options_df: pd.DataFrame, now: datetime = NOW, **more) -> dict:
    book = Book.from_chain(options_df, CALCULATOR)
    assert book is not None
    return dealer_map(book, spot=SPOT, now=now, **RATES, **more)


@pytest.mark.parametrize(("calls", "puts"), [(1000, 2000), (3000, 500), (1200, 1200)])
def test_net_gex_here_and_now_is_the_dashboard_figure(calls, puts):
    options_df = chain(calls, puts)
    result = price(options_df)
    snapshot = CALCULATOR.calculate_gex_from_chain(options_df, SPOT, NOW)
    assert result["net_gex"] == pytest.approx(snapshot.net_gex, rel=1e-9, abs=1)
    row = result["gamma"][result["times"].index(NOW)]
    on_map = np.interp(SPOT, result["prices"], row)
    assert on_map == pytest.approx(snapshot.net_gex / 1e6, rel=0.02, abs=1)


def test_hedge_is_the_whole_change_in_delta_not_gamma_times_the_move():
    options_df = chain()
    result = price(options_df)
    book = Book.from_chain(options_df, CALCULATOR)
    _, before = book.exposure(np.array([SPOT]), NOW, **RATES)
    level, later = result["prices"][-1], CLOSE - timedelta(hours=1)
    _, after = book.exposure(np.array([level]), later, **RATES)
    column = result["times"].index(later) - result["first_ahead"]
    assert result["hedge"][column][-1] == pytest.approx(-(after - before)[0] * level / 1e6, rel=1e-3)


def test_short_gamma_sells_into_a_fall_and_long_gamma_buys_it():
    short, long = price(chain(100, 3000)), price(chain(3000, 100))
    assert short["net_gex"] < 0 < long["net_gex"]
    assert short["hedge"][0][0] < 0 < short["hedge"][0][-1]
    assert long["hedge"][0][0] > 0 > long["hedge"][0][-1]


def test_nothing_is_traded_before_anything_happens():
    result = price(chain())
    assert result["times"][result["first_ahead"]] == NOW
    assert np.interp(SPOT, result["prices"], result["hedge"][0]) == pytest.approx(0, abs=2)
    _, same, _ = result["still"]
    assert same[0] == 0
    ahead = len(result["times"]) - result["first_ahead"]
    assert [len(result["hedge"]), *map(len, result["still"])] == [ahead] * 4


def test_columns_are_five_minutes_and_then_one_with_now_among_them():
    times = map_times(datetime(2026, 12, 30, 9, 30, tzinfo=ET), CLOSE, NOW)
    assert NOW in times and times == sorted(set(times))
    assert times[1] - times[0] == timedelta(minutes=5)
    assert times[-1] == CLOSE - timedelta(minutes=1)
    assert times[-1] - times[-2] == timedelta(minutes=1)


def test_a_capture_from_the_last_seconds_or_after_the_close_still_has_a_map():
    for now in (CLOSE - timedelta(seconds=5), CLOSE + timedelta(minutes=40)):
        result = price(chain(), now=now)
        assert result["closes_at"] == CLOSE
        assert result["first_ahead"] == len(result["times"]) - 1
        assert np.isfinite(result["gamma"]).all() and np.isfinite(result["hedge"]).all()


def test_tomorrows_contracts_are_drawn_on_tomorrow_once_today_is_over():
    book = Book.from_chain(chain(expiration="2026-12-31"), CALCULATOR)
    assert session_for(book, NOW)[1] == CLOSE
    assert session_for(book, CLOSE + timedelta(hours=1))[1].date().isoformat() == "2026-12-31"


def test_the_map_reaches_prices_the_day_has_already_been_at():
    result = price(chain(), low=7100.0, high=7310.0)
    assert result["prices"][0] < 7100
    assert result["prices"][-1] > SPOT


def test_too_little_of_a_chain_gives_no_book():
    assert Book.from_chain(pd.DataFrame(), CALCULATOR) is None
    assert Book.from_chain(chain().head(6), CALCULATOR) is None
    assert Book.from_chain(chain().query("type == 'call'"), CALCULATOR) is None


@pytest.mark.parametrize("seconds", [59 * 60, 59 * 60 + 55])
def test_the_last_minute_is_priced_at_its_own_time(seconds):
    now = CLOSE - timedelta(hours=1) + timedelta(seconds=seconds)
    result = price(chain(), now)
    expected = CALCULATOR.calculate_gex_from_chain(chain(), SPOT, now).net_gex
    assert result["net_gex"] == pytest.approx(expected, rel=1e-6)
    assert result["times"][result["first_ahead"]] == now
