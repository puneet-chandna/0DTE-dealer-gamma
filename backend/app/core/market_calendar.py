"""US stock market sessions: full holidays and 1:00 PM early closes.

These are the NYSE's published rules, which US option exchanges follow. A closure announced at
short notice, such as a national day of mourning, is only known once it is added below.
"""

from datetime import date, datetime, time, timedelta
from functools import lru_cache
from zoneinfo import ZoneInfo

from pandas.tseries.holiday import (
    AbstractHolidayCalendar,
    GoodFriday,
    Holiday,
    USLaborDay,
    USMartinLutherKingJr,
    USMemorialDay,
    USPresidentsDay,
    USThanksgivingDay,
    nearest_workday,
    sunday_to_monday,
)

ET = ZoneInfo("America/New_York")

SESSION_OPEN = time(9, 30)
SESSION_CLOSE = time(16, 0)
EARLY_CLOSE = time(13, 0)

# National days of mourning for Presidents Bush and Carter.
ONE_OFF_CLOSURES = frozenset({date(2018, 12, 5), date(2025, 1, 9)})


class _MarketHolidays(AbstractHolidayCalendar):
    rules = [
        # The market does not close on Friday when New Year's Day falls on a Saturday.
        Holiday("New Year's Day", month=1, day=1, observance=sunday_to_monday),
        USMartinLutherKingJr,
        USPresidentsDay,
        GoodFriday,
        USMemorialDay,
        Holiday("Juneteenth", month=6, day=19, start_date="2022-01-01", observance=nearest_workday),
        Holiday("Independence Day", month=7, day=4, observance=nearest_workday),
        USLaborDay,
        USThanksgivingDay,
        Holiday("Christmas Day", month=12, day=25, observance=nearest_workday),
    ]


@lru_cache(maxsize=64)
def _holidays(year: int) -> frozenset[date]:
    days = _MarketHolidays().holidays(start=f"{year}-01-01", end=f"{year}-12-31")
    return frozenset(day.date() for day in days) | {
        day for day in ONE_OFF_CLOSURES if day.year == year
    }


def is_trading_day(day: date) -> bool:
    """Return whether the market has a session on this date."""
    return day.weekday() < 5 and day not in _holidays(day.year)


def session_close(day: date) -> datetime:
    """Return the closing time in New York, which is 1:00 PM on early-close days."""
    after_thanksgiving = day.month == 11 and day.weekday() == 4 and 23 <= day.day <= 29
    holiday_eve = (day.month, day.day) in {(7, 3), (12, 24)}
    early = is_trading_day(day) and (after_thanksgiving or holiday_eve)
    return datetime.combine(day, EARLY_CLOSE if early else SESSION_CLOSE, tzinfo=ET)


def session_open(day: date) -> datetime:
    """Return the opening time in New York."""
    return datetime.combine(day, SESSION_OPEN, tzinfo=ET)


def previous_trading_day(day: date) -> date:
    """Return the last session strictly before this date."""
    day -= timedelta(days=1)
    while not is_trading_day(day):
        day -= timedelta(days=1)
    return day


def next_trading_day(day: date) -> date:
    """Return the first session strictly after this date."""
    day += timedelta(days=1)
    while not is_trading_day(day):
        day += timedelta(days=1)
    return day
