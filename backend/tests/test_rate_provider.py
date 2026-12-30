"""Comprehensive tests for RiskFreeRateProvider.

Tests dynamic FRED fetching, caching, fallback behaviour, and the info
dictionary returned by get_rate_info().
"""

import asyncio
import threading
import time
from datetime import datetime, timedelta
from unittest.mock import patch

import httpx
import pytest

from app.core.constants import DEFAULT_RISK_FREE_RATE, FRED_RATE_SYMBOL
from app.core.rate_provider import RETRY_AFTER_FAILURE, RiskFreeRateProvider
from app.main import app


class TestRiskFreeRateProviderInit:
    """Test RiskFreeRateProvider initialisation."""

    def test_default_fallback_matches_current_short_term_treasury_proxy(self):
        """Fallback should reflect the configured short-term Treasury proxy."""
        assert DEFAULT_RISK_FREE_RATE == pytest.approx(0.0363)

    def test_starts_with_no_cached_rate(self):
        """Provider should have no cached rate on first creation."""
        provider = RiskFreeRateProvider()
        assert provider._cached_rate is None
        assert provider._last_fetched is None

    def test_starts_as_fallback(self):
        """Provider should start in fallback state."""
        provider = RiskFreeRateProvider()
        assert provider._is_fallback is True

    def test_custom_cache_ttl(self):
        """Should accept a custom cache TTL in seconds."""
        provider = RiskFreeRateProvider(cache_ttl_seconds=300)
        assert provider._cache_ttl == timedelta(seconds=300)


class TestRiskFreeRateProviderRefresh:
    """Downloading, keeping and retrying the rate."""

    def setup_method(self):
        self.provider = RiskFreeRateProvider()

    def test_a_download_replaces_the_default(self):
        with patch.object(self.provider, "_fetch_from_fred", return_value=0.045):
            self.provider.refresh()
            assert self.provider.get_rate() == 0.045

    def test_a_fresh_rate_is_not_downloaded_again(self):
        with patch.object(self.provider, "_fetch_from_fred", return_value=0.052) as fetch:
            self.provider.refresh()
            self.provider.refresh()
            self.provider.get_rate()
            fetch.assert_called_once()

    def test_an_old_rate_is_downloaded_again(self):
        self.provider._cached_rate = 0.052
        self.provider._last_fetched = datetime.now() - timedelta(hours=25)
        with patch.object(self.provider, "_fetch_from_fred", return_value=0.048):
            self.provider.refresh()
        assert self.provider._cached_rate == 0.048

    def test_a_failure_is_not_retried_at_once(self):
        with patch.object(self.provider, "_fetch_from_fred", side_effect=OSError("down")) as fetch:
            for _ in range(3):
                self.provider.refresh()
                assert self.provider.get_rate() == DEFAULT_RISK_FREE_RATE
            fetch.assert_called_once()
            self.provider._last_failed -= RETRY_AFTER_FAILURE
            self.provider.refresh()
            assert fetch.call_count == 2

    def test_a_failure_keeps_the_last_known_rate(self):
        self.provider._cached_rate = 0.052
        self.provider._is_fallback = False
        self.provider._last_fetched = datetime.now() - timedelta(hours=25)
        with patch.object(self.provider, "_fetch_from_fred", side_effect=OSError("down")):
            self.provider.refresh()
            assert self.provider.get_rate() == 0.052
        assert self.provider.get_rate_info()["is_fallback"] is False


async def test_a_slow_fred_does_not_hold_up_other_requests(monkeypatch):
    """Pricing and /health answer at once while one shared download is still waiting."""
    provider = RiskFreeRateProvider()
    answer, calls = threading.Event(), []

    def slow_fred():
        calls.append(1)
        answer.wait(5)
        return 0.041

    monkeypatch.setattr(provider, "_fetch_from_fred", slow_fred)
    monkeypatch.setattr("app.core.rate_provider.get_rate_provider", lambda: provider)
    async with httpx.AsyncClient(
        transport=httpx.ASGITransport(app=app), base_url="http://test"
    ) as client:
        waiting = [asyncio.create_task(client.get("/api/data/risk-free-rate")) for _ in range(3)]
        await asyncio.sleep(0.1)
        started = time.perf_counter()
        assert (await client.get("/health")).status_code == 200
        assert provider.get_rate() == DEFAULT_RISK_FREE_RATE
        assert time.perf_counter() - started < 1
        assert not any(task.done() for task in waiting)

        answer.set()
        rates = [(await task).json() for task in waiting]
    assert [rate["rate"] for rate in rates] == [0.041] * 3
    assert len(calls) == 1


class TestRiskFreeRateProviderGetRateInfo:
    """Test the get_rate_info() method (the API dict)."""

    def setup_method(self):
        self.provider = RiskFreeRateProvider()

    def test_info_contains_required_keys(self):
        """get_rate_info() should return a dict with all required fields."""
        with patch.object(self.provider, "_fetch_from_fred",
                          side_effect=Exception("offline")):
            self.provider.refresh()
            info = self.provider.get_rate_info()

        required = {"rate", "rate_pct", "source", "symbol", "is_fallback",
                    "cache_ttl_seconds", "fetched_at"}
        assert required.issubset(info.keys())

    def test_info_rate_pct_matches_rate(self):
        """rate_pct should equal rate × 100."""
        with patch.object(self.provider, "_fetch_from_fred", return_value=0.045):
            self.provider.refresh()
            info = self.provider.get_rate_info()
        assert info["rate_pct"] == pytest.approx(info["rate"] * 100, rel=1e-4)

    def test_info_marks_fallback_correctly(self):
        """is_fallback should be True when FRED fetch failed."""
        with patch.object(self.provider, "_fetch_from_fred",
                          side_effect=Exception("x")):
            self.provider.refresh()
            info = self.provider.get_rate_info()
        assert info["is_fallback"] is True

    def test_info_marks_non_fallback_when_live(self):
        """is_fallback should be False after a successful FRED fetch."""
        with patch.object(self.provider, "_fetch_from_fred", return_value=0.043):
            self.provider.refresh()
            info = self.provider.get_rate_info()
        assert info["is_fallback"] is False

    def test_info_source_contains_fred_on_live(self):
        """Source should mention FRED when rate was live-fetched."""
        with patch.object(self.provider, "_fetch_from_fred", return_value=0.043):
            self.provider.refresh()
            info = self.provider.get_rate_info()
        assert "FRED" in info["source"] or "fred" in info["source"].lower()

    def test_info_symbol_is_fred_symbol(self):
        """Symbol field should match the FRED series constant."""
        with patch.object(self.provider, "_fetch_from_fred",
                          side_effect=Exception("offline")):
            self.provider.refresh()
            info = self.provider.get_rate_info()
        assert info["symbol"] == FRED_RATE_SYMBOL
