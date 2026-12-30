"""0DTE GEX Backend - Data Acquisition Module.

Handles market hours checking, rate limiting utilities, and data
filtering helpers. Data fetching is handled by YFinanceClient.
"""

import asyncio
import logging
from collections import deque
from datetime import date, datetime
from time import time
from typing import Any
from zoneinfo import ZoneInfo

from app.core.market_calendar import (
    is_trading_day,
    next_trading_day,
    previous_trading_day,
    session_close,
    session_open,
)

logger = logging.getLogger(__name__)

# Eastern Time timezone
ET = ZoneInfo("America/New_York")


class RateLimiter:
    """
    Token bucket rate limiter for API calls.

    Tracks the last N calls and enforces a minimum interval between calls
    to stay within the API rate limit.
    """

    def __init__(self, calls_per_minute: int = 5):
        """
        Initialize rate limiter.

        Args:
            calls_per_minute: Maximum number of API calls allowed per minute.
        """
        self.calls_per_minute = calls_per_minute
        self.min_interval = 60.0 / calls_per_minute  # seconds between calls
        self._call_times: deque[float] = deque(maxlen=calls_per_minute)
        self._lock = asyncio.Lock()

    async def acquire(self) -> None:
        """
        Wait if necessary to respect rate limit.

        This method should be called before each API request.
        """
        async with self._lock:
            now = time()

            if len(self._call_times) >= self.calls_per_minute:
                oldest = self._call_times[0]
                wait_time = 60.0 - (now - oldest)
                if wait_time > 0:
                    logger.debug(f"Rate limit reached, waiting {wait_time:.2f}s")
                    await asyncio.sleep(wait_time)

            self._call_times.append(time())

    def reset(self) -> None:
        """Reset the rate limiter (useful for testing)."""
        self._call_times.clear()

    @property
    def remaining_calls(self) -> int:
        """Number of calls remaining in the current window."""
        now = time()
        # Count calls made in the last 60 seconds
        recent_calls = sum(1 for t in self._call_times if now - t < 60)
        return max(0, self.calls_per_minute - recent_calls)


def _market_now(now: datetime | None) -> datetime:
    if now is None:
        return datetime.now(ET)
    if now.tzinfo is None:
        return now.replace(tzinfo=ET)
    return now.astimezone(ET)


def is_market_open(now: datetime | None = None) -> bool:
    """
    Check if US equity market is currently open.

    Regular hours are 9:30 AM - 4:00 PM Eastern Time. Holidays are closed and early-close days
    end at 1:00 PM.

    Args:
        now: Optional datetime to check (defaults to current time).

    Returns:
        True if market is open, False otherwise.
    """
    now = _market_now(now)
    today = now.date()
    return is_trading_day(today) and session_open(today) <= now <= session_close(today)


def minutes_to_close(now: datetime | None = None) -> float:
    """Return the minutes left in the session, or 0 when the market is closed."""
    now = _market_now(now)
    if not is_market_open(now):
        return 0.0
    return (session_close(now.date()) - now).total_seconds() / 60


def _describe_open(day: date, today: date) -> str:
    """Name the next session the way a person would: today, tomorrow, a weekday or a date."""
    days_away = (day - today).days
    if days_away == 0:
        name = "Today"
    elif days_away == 1:
        name = "Tomorrow"
    elif days_away < 7:
        name = f"{day:%A}"
    else:
        name = f"{day:%A, %B} {day.day}"
    return f"{name} 9:30 AM ET"


def get_market_status(now: datetime | None = None) -> dict[str, Any]:
    """
    Get detailed market status for UI display.

    Returns a dictionary with:
    - is_open: Boolean indicating if market is currently open
    - status: One of 'open', 'pre_market', 'after_hours', 'closed_weekend', 'closed_holiday'
    - next_open: Human-readable string for when market opens next
    - minutes_to_close: Minutes left in this session, or 0 when the market is closed
    - current_time_et: Current time in Eastern Time (ISO format)

    Args:
        now: Optional datetime to check (defaults to current time).
    """
    now = _market_now(now)
    today = now.date()
    is_open = is_market_open(now)
    next_session = next_trading_day(today)

    if is_open:
        status, next_open = "open", None
    elif not is_trading_day(today):
        status = "closed_weekend" if today.weekday() >= 5 else "closed_holiday"
        next_open = _describe_open(next_session, today)
    elif now < session_open(today):
        status, next_open = "pre_market", _describe_open(today, today)
    else:
        status, next_open = "after_hours", _describe_open(next_session, today)

    return {
        "is_open": is_open,
        "status": status,
        "next_open": next_open,
        "minutes_to_close": minutes_to_close(now),
        "current_time_et": now.isoformat(),
    }


def get_current_trading_date(now: datetime | None = None) -> date:
    """
    Get the date of the current session, or of the last one that opened.

    Before the open, on a weekend and on a holiday this is the previous trading day.

    Args:
        now: Optional datetime to check (defaults to current time).

    Returns:
        The current trading date.
    """
    now = _market_now(now)
    today = now.date()
    if is_trading_day(today) and now >= session_open(today):
        return today
    return previous_trading_day(today)


# ---------------------------------------------------------------------------
# NOTE: PolygonClient and MockPolygonClient have been removed.
# Data acquisition is now handled entirely by YFinanceClient
# (see app/core/yfinance_provider.py).
# ---------------------------------------------------------------------------

