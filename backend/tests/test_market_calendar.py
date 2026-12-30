"""Sessions follow the exchange calendar, so 0DTE time to expiry is right on short days."""

from datetime import date, datetime
from zoneinfo import ZoneInfo

import pandas as pd
import pytest

from app.core.data_acquisition import (
    get_current_trading_date,
    get_market_status,
    is_market_open,
)
from app.core.gex_calculator import GEXCalculator
from app.core.market_calendar import is_trading_day, session_close

ET = ZoneInfo("America/New_York")
UTC = ZoneInfo("UTC")


@pytest.mark.parametrize(
    "closed",
    [
        date(2026, 1, 1), date(2026, 1, 19), date(2026, 2, 16), date(2026, 4, 3),
        date(2026, 5, 25), date(2026, 6, 19), date(2026, 7, 3), date(2026, 9, 7),
        date(2026, 11, 26), date(2026, 12, 25), date(2023, 1, 2), date(2025, 1, 9),
    ],
)
def test_the_market_is_closed_all_day_on_holidays(closed):
    noon = datetime(closed.year, closed.month, closed.day, 12, tzinfo=ET)
    assert not is_trading_day(closed)
    assert not is_market_open(noon)
    assert get_market_status(noon)["status"] == "closed_holiday"


@pytest.mark.parametrize("open_day", [date(2021, 12, 31), date(2021, 6, 18), date(2026, 11, 27)])
def test_days_beside_a_holiday_still_trade(open_day):
    assert is_trading_day(open_day)


@pytest.mark.parametrize(
    "short_day", [date(2026, 11, 27), date(2026, 12, 24), date(2025, 7, 3), date(2024, 11, 29)]
)
def test_half_days_close_at_one(short_day):
    day = (short_day.year, short_day.month, short_day.day)
    assert is_market_open(datetime(*day, 12, 59, tzinfo=ET))
    after = datetime(*day, 13, 1, tzinfo=ET)
    assert not is_market_open(after)
    assert get_market_status(datetime(*day, 12, 30, tzinfo=ET))["minutes_to_close"] == 30
    assert get_market_status(after)["minutes_to_close"] == 0
    assert get_market_status(after)["status"] == "after_hours"


def test_the_next_open_skips_the_holiday():
    christmas_eve = datetime(2026, 12, 24, 14, tzinfo=ET)
    assert get_market_status(christmas_eve)["next_open"] == "Monday 9:30 AM ET"
    assert get_current_trading_date(datetime(2026, 12, 25, 12, tzinfo=ET)) == date(2026, 12, 24)


def test_the_open_follows_new_york_across_a_clock_change():
    # New York leaves daylight saving time on 2026-11-01, so 9:30 moves from 13:30 to 14:30 UTC.
    assert is_market_open(datetime(2026, 10, 30, 13, 30, tzinfo=UTC))
    assert not is_market_open(datetime(2026, 11, 2, 13, 30, tzinfo=UTC))
    assert is_market_open(datetime(2026, 11, 2, 14, 30, tzinfo=UTC))


def test_options_expire_at_the_early_close():
    expiry = GEXCalculator()._normalize_expiration_timestamps(pd.Series(["2026-11-27"]))
    assert expiry[0] == session_close(date(2026, 11, 27)) == datetime(2026, 11, 27, 13, tzinfo=ET)
