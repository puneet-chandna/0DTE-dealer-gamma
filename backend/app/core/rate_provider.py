"""0DTE GEX Backend - Dynamic Risk-Free Rate Provider.

Fetches the current risk-free rate from FRED (Federal Reserve Economic Data)
via pandas-datareader. FRED can take seconds to answer, so the download runs on its own
thread and pricing uses the last known rate, or the hardcoded default until there is one.
"""

import logging
import threading
from datetime import datetime, timedelta

from pandas_datareader.fred import FredReader  # requires setuptools on Python 3.13+

from app.core.constants import (
    DEFAULT_RISK_FREE_RATE,
    FRED_RATE_SYMBOL,
    RATE_CACHE_TTL,
)

logger = logging.getLogger(__name__)

FRED_TIMEOUT_SECONDS = 10
RETRY_AFTER_FAILURE = timedelta(minutes=5)


class RiskFreeRateProvider:
    """Fetch and cache the risk-free rate from FRED.

    Uses the 4-Week Treasury Bill rate (DTB4WK) as the risk-free rate
    proxy for Black-Scholes calculations. The rate is cached in memory
    for 24 hours and refreshed in the background after that.

    Falls back to DEFAULT_RISK_FREE_RATE if FRED is unreachable.
    """

    def __init__(self, cache_ttl_seconds: int = RATE_CACHE_TTL) -> None:
        self._cached_rate: float | None = None
        self._last_fetched: datetime | None = None
        self._cache_ttl = timedelta(seconds=cache_ttl_seconds)
        self._is_fallback: bool = True
        self._source: str = "default"
        self._last_failed: datetime | None = None
        self._lock = threading.Lock()

    def _fetch_from_fred(self) -> float:
        """Fetch the latest 4-Week T-Bill rate from FRED.

        Returns:
            Annualized risk-free rate as a decimal (e.g. 0.05 for 5%).

        Raises:
            Exception: If the FRED fetch fails for any reason.
        """
        end = datetime.now()
        start = end - timedelta(days=30)  # Look back 30 days for latest data

        df = FredReader(
            FRED_RATE_SYMBOL, start, end, retry_count=0, timeout=FRED_TIMEOUT_SECONDS
        ).read()

        # Drop NaN rows (weekends / holidays have no data)
        df = df.dropna()

        if df.empty:
            raise ValueError(f"No data returned from FRED for {FRED_RATE_SYMBOL}")

        # Get the most recent observation
        latest_rate_pct = float(df.iloc[-1, 0])

        # FRED returns the rate as a percentage (e.g. 5.25 for 5.25%)
        # Convert to decimal for Black-Scholes
        rate = latest_rate_pct / 100.0

        logger.info(
            f"Fetched risk-free rate from FRED: {latest_rate_pct:.2f}% "
            f"({FRED_RATE_SYMBOL}, date={df.index[-1].date()})"
        )
        return rate

    def _needs_refresh(self) -> bool:
        """Whether the rate is missing or old, and FRED has not just failed."""
        now = datetime.now()
        if self._last_fetched is not None and now - self._last_fetched < self._cache_ttl:
            return False
        return self._last_failed is None or now - self._last_failed >= RETRY_AFTER_FAILURE

    def refresh(self) -> None:
        """Download the rate if one is due. This waits for FRED, so keep it off the event loop.

        Callers that arrive during a download wait for that one instead of starting another.
        """
        with self._lock:
            if self._needs_refresh():
                self._download()

    def _download(self) -> None:
        try:
            self._cached_rate = self._fetch_from_fred()
            self._last_fetched = datetime.now()
            self._last_failed = None
            self._is_fallback = False
            self._source = f"FRED ({FRED_RATE_SYMBOL})"
        except Exception as e:
            self._last_failed = datetime.now()
            logger.warning(
                f"Failed to fetch rate from FRED: {e}. Using "
                + (f"the default {DEFAULT_RISK_FREE_RATE}" if self._cached_rate is None
                   else f"the last known rate {self._cached_rate}")
            )

    def _refresh_in_background(self) -> None:
        if not self._needs_refresh() or not self._lock.acquire(blocking=False):
            return

        def download() -> None:
            try:
                self._download()
            finally:
                self._lock.release()

        try:
            threading.Thread(target=download, name="fred-rate", daemon=True).start()
        except RuntimeError:
            self._lock.release()

    def get_rate(self) -> float:
        """Return the last known rate at once, and start a download if one is due.

        Returns:
            Annualized risk-free rate as a decimal.
        """
        self._refresh_in_background()
        return DEFAULT_RISK_FREE_RATE if self._cached_rate is None else self._cached_rate

    def get_rate_info(self) -> dict:
        """Get rate with metadata for API responses.

        Returns:
            Dictionary with rate, source, fetched_at, and is_fallback fields.
        """
        rate = self.get_rate()
        return {
            "rate": rate,
            "rate_pct": round(rate * 100, 4),
            "source": self._source,
            "symbol": FRED_RATE_SYMBOL,
            "fetched_at": (
                self._last_fetched.isoformat() if self._last_fetched else None
            ),
            "is_fallback": self._is_fallback,
            "cache_ttl_seconds": int(self._cache_ttl.total_seconds()),
        }


# Module-level singleton
_provider: RiskFreeRateProvider | None = None


def get_rate_provider() -> RiskFreeRateProvider:
    """Get or create the singleton rate provider."""
    global _provider
    if _provider is None:
        _provider = RiskFreeRateProvider()
    return _provider
