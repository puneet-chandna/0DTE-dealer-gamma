"""Finds the chains behind the dealer map and the trading pace, live or in the demo."""

import asyncio
from dataclasses import dataclass
from datetime import date, datetime, timedelta
from typing import Any

import pandas as pd

from app.core.data_acquisition import get_current_trading_date, is_market_open
from app.core.dealer_map import Book, dealer_map
from app.core.demo_data import get_demo_data_service
from app.core.flow_pace import FEWEST_MINUTES, LONGEST_GAP, VolumeDay, fit_pace
from app.core.gex_calculator import GEXCalculator
from app.core.market_calendar import ET, session_close, session_open
from app.core.provider_registry import get_data_client
from app.core.provider_timeouts import get_live_fetch_timeout_seconds
from app.core.snapshot_quality import annotate_snapshot_quality, is_snapshot_replay_eligible
from app.db.models import RawOptionsSnapshotRecord
from app.models.schemas import GEXSnapshot
from app.services.cache import get_cache
from app.services.historical_data import HistoricalDataService, get_historical_data_service

# Saved chains are a minute apart. An older one means saving has stopped, so ask the source.
FRESH = timedelta(minutes=3)
# A chain can come back with most of its volatilities missing. The one before it will do.
CHAINS_TRIED = 5
CAPTURES_AT_ONCE = 25
MOST_CAPTURES = 1000  # A session of one a minute, with room to spare
KEPT = 8
YAHOO_DELAY_MINUTES = 15


@dataclass(frozen=True)
class Chain:
    """A usable book, with the price and the time it was captured at."""

    book: Book
    spot_price: float
    captured_at: datetime


class FlowService:
    """Keeps the day's volume and the last few maps, so a refresh only adds what is new."""

    def __init__(self) -> None:
        self._days: dict[tuple[str, str, date], VolumeDay] = {}
        self._chains: dict[tuple[str, str, datetime], Chain | None] = {}
        self._maps: dict[tuple[Any, ...], dict[str, Any]] = {}
        self._reading = asyncio.Lock()
        self._choosing = asyncio.Lock()
        self._pricing = asyncio.Lock()

    async def map(
        self,
        *,
        provider: str,
        symbol: str,
        calculator: GEXCalculator,
        playing: GEXSnapshot | None = None,
        made_up: Book | None = None,
    ) -> dict[str, Any]:
        """Return the dealer map for the latest chain, or for the capture the demo is playing."""
        if playing is None:
            chain = await self._live_chain(provider, symbol, calculator)
        elif made_up is not None:
            chain = Chain(made_up, playing.spot_price, playing.timestamp.astimezone(ET))
        else:
            chain = await self._demo_chain(provider, symbol, calculator, playing)
        key = (provider, symbol, chain.captured_at, chain.spot_price)
        async with self._pricing:
            if key not in self._maps:
                prices = [chain.spot_price, *(await self._prices(provider, symbol, chain.captured_at))]
                self._maps[key] = await asyncio.to_thread(
                    dealer_map,
                    chain.book,
                    spot=chain.spot_price,
                    now=chain.captured_at,
                    rate=calculator.risk_free_rate,
                    dividend_yield=calculator.dividend_yield,
                    low=min(prices),
                    high=max(prices),
                )
                _keep_newest(self._maps, KEPT)
            return self._maps[key]

    async def activity(
        self, *, provider: str, symbol: str, playing: GEXSnapshot | None = None
    ) -> dict[str, Any]:
        """Return the day's trading pace up to now, or up to the capture the demo is playing."""
        moment = playing.timestamp.astimezone(ET) if playing else datetime.now(ET)
        trading_date = moment.date() if playing else get_current_trading_date(moment)
        day = (await self._volume_day(provider, symbol, trading_date)).until(moment)
        synthetic = playing is not None and len(day.times) < 2
        if synthetic:
            day = get_demo_data_service().get_volume_day(symbol, moment)
        return {
            "opens_at": session_open(trading_date),
            "closes_at": session_close(trading_date),
            "now": moment,
            "captured_at": day.times[-1] if day.times else None,
            "is_synthetic": synthetic,
            "delay_minutes": YAHOO_DELAY_MINUTES if provider == "yfinance" and not synthetic else 0,
            "needed_minutes": FEWEST_MINUTES,
            **describe_activity(day),
        }

    async def _live_chain(self, provider: str, symbol: str, calculator: GEXCalculator) -> Chain:
        now = datetime.now(ET)
        saved = await self._saved_chain(provider, symbol, calculator, now)
        if saved and (not is_market_open(now) or now - saved.captured_at <= FRESH):
            return saved
        client = get_data_client(provider)
        try:
            options_df, spot_price = await get_cache().fetch_gex_chain(
                client, symbol, timeout=get_live_fetch_timeout_seconds(client.provider_name)
            )
        except Exception:
            if saved:
                return saved
            raise
        fetched = _usable_chain(options_df, float(spot_price), now, provider, calculator)
        if fetched or saved:
            return fetched or saved
        raise RuntimeError(f"{client.provider_name} returned no usable quotes for {symbol}")

    async def _demo_chain(
        self, provider: str, symbol: str, calculator: GEXCalculator, playing: GEXSnapshot
    ) -> Chain:
        moment = playing.timestamp.astimezone(ET)
        saved = await self._saved_chain(provider, symbol, calculator, moment)
        if saved and saved.captured_at.date() == moment.date():
            return Chain(saved.book, playing.spot_price, moment)
        return Chain(get_demo_data_service().get_book(playing, calculator), playing.spot_price, moment)

    async def _saved_chain(
        self, provider: str, symbol: str, calculator: GEXCalculator, until: datetime
    ) -> Chain | None:
        history = get_historical_data_service()
        stream = {"provider": provider, "symbol": symbol}
        async with self._choosing:
            captures = await history.get_raw_captures(
                **stream,
                after=session_open(get_current_trading_date(until)) - timedelta(days=1),
                until=until,
                limit=CHAINS_TRIED,
                newest_first=True,
                with_payload=False,
            )
            for capture in captures:
                captured_at = history._normalize_timestamp(capture.captured_at)
                key = (provider, symbol, captured_at)
                if key not in self._chains:
                    full = await history.get_raw_captures(
                        **stream, after=captured_at - timedelta(microseconds=1), until=captured_at, limit=1
                    )
                    self._chains[key] = full and await asyncio.to_thread(
                        _read_chain, full[0], captured_at, provider, calculator
                    ) or None
                    _keep_newest(self._chains, KEPT * 4)
                if self._chains[key]:
                    return self._chains[key]
        return None

    async def _volume_day(self, provider: str, symbol: str, trading_date: date) -> VolumeDay:
        """Read the captures added since last time. A whole day at once would be a hundred megabytes."""
        key = (provider, symbol, trading_date)
        async with self._reading:
            day = self._days.pop(key, None) or VolumeDay()
            self._days[key] = day
            _keep_newest(self._days, KEPT)
            while True:
                captures = await get_historical_data_service().get_raw_captures(
                    provider=provider,
                    symbol=symbol,
                    after=day.times[-1] if day.times else session_open(trading_date),
                    until=session_close(trading_date) + timedelta(minutes=YAHOO_DELAY_MINUTES),
                    limit=CAPTURES_AT_ONCE,
                )
                for capture in captures:
                    day.add(
                        HistoricalDataService._normalize_timestamp(capture.captured_at),
                        capture.payload or [],
                        float(capture.spot_price),
                    )
                if len(captures) < CAPTURES_AT_ONCE:
                    return day

    async def _prices(self, provider: str, symbol: str, until: datetime) -> list[float]:
        """Return the prices of the session so far, without reading the chains they came with."""
        captures = await get_historical_data_service().get_raw_captures(
            provider=provider,
            symbol=symbol,
            after=session_open(until.date()),
            until=until,
            limit=MOST_CAPTURES,
            with_payload=False,
        )
        return [float(capture.spot_price) for capture in captures]


def _keep_newest(kept: dict[Any, Any], count: int) -> None:
    while len(kept) > count:
        kept.pop(next(iter(kept)))


def _read_chain(
    capture: RawOptionsSnapshotRecord,
    captured_at: datetime,
    provider: str,
    calculator: GEXCalculator,
) -> Chain | None:
    options_df = HistoricalDataService._deserialize_options_payload(capture)
    return _usable_chain(options_df, float(capture.spot_price), captured_at, provider, calculator)


def _usable_chain(
    options_df: pd.DataFrame,
    spot_price: float,
    captured_at: datetime,
    provider: str,
    calculator: GEXCalculator,
) -> Chain | None:
    """Return the chain unless the dashboard would turn it down too, as it does after the close."""
    book = Book.from_chain(options_df, calculator)
    if book is None:
        return None
    snapshot = calculator.calculate_gex_from_chain(options_df, spot_price, captured_at)
    snapshot = annotate_snapshot_quality(snapshot, options_df=options_df, provider=provider)
    return Chain(book, spot_price, captured_at) if is_snapshot_replay_eligible(snapshot) else None


def describe_activity(day: VolumeDay) -> dict[str, Any]:
    """Return what traded between captures, what the model makes of it, and the busiest strikes."""
    minutes = day.minutes()
    known = minutes <= LONGEST_GAP
    sides = {side: day.pace(side) for side in ("call", "put")}
    fits = {side: fit_pace(pace, minutes) for side, pace in sides.items()}
    return {
        "known_minutes": round(float(minutes[known].sum()), 1),
        "starts": [time for time, ok in zip(day.times[:-1], known, strict=True) if ok]
        if len(day.times) > 1
        else [],
        "ends": [time for time, ok in zip(day.times[1:], known, strict=True) if ok],
        "sides": {
            side: {
                "pace": [round(float(value)) for value in pace[known]],
                "fit": fits[side]
                and {
                    **fits[side],
                    "expected": [
                        value
                        for value, ok in zip(fits[side]["expected"], known, strict=True)
                        if ok
                    ],
                },
            }
            for side, pace in sides.items()
        },
        "hottest": day.hottest(),
    }


_flow_service: FlowService | None = None


def get_flow_service() -> FlowService:
    """Return the one service that every request shares."""
    global _flow_service
    if _flow_service is None:
        _flow_service = FlowService()
    return _flow_service
