"""Historical persistence and replay service backed by PostgreSQL/SQLite."""

from __future__ import annotations

import asyncio
import logging
from collections import defaultdict
from collections.abc import AsyncIterator, Iterable
from datetime import date, datetime, time, timedelta
from time import monotonic
from typing import Any
from zoneinfo import ZoneInfo

import pandas as pd
from sqlalchemy import ColumnElement, delete, select
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker
from sqlalchemy.orm import defer, raiseload, selectinload
from sqlalchemy.orm.attributes import set_committed_value

from app.core.analytics import TradingStrategy, VolatilityAnalyzer
from app.core.base_provider import optional_market_number
from app.core.constants import CONTRACT_MULTIPLIER
from app.core.gex_calculator import GEXCalculator
from app.core.market_calendar import session_close, session_open
from app.core.provenance import data_provenance
from app.core.snapshot_quality import annotate_snapshot_quality, is_snapshot_replay_eligible
from app.core.technical_indicators import TechnicalIndicatorEngine
from app.core.vectorbt_backtester import VectorBTBacktester
from app.core.yfinance_provider import YFinanceClient
from app.db.models import (
    GEXByStrikePointRecord,
    GEXSnapshotRecord,
    IVSurfacePointRecord,
    MarketSessionRecord,
    RawOptionsSnapshotRecord,
)
from app.db.session import get_session_factory
from app.models.schemas import GEXSnapshot

logger = logging.getLogger(__name__)

ET = ZoneInfo("America/New_York")
UTC = ZoneInfo("UTC")
REPLAY_COMPLETE_MARGIN = timedelta(minutes=5)  # A day captured until just before the close
RAW_SNAPSHOT_INTERVAL_SECONDS = 60
RETENTION_DAYS = 90
WATCHLIST_SYMBOLS = ("SPX", "SPY", "QQQ", "IWM")
LATEST_RECORD_SCAN_BATCH_SIZE = 250
REPLAY_KEPT_SECONDS = 300
REPLAYS_KEPT = 4
HARD_INVALID_QUALITY_FLAGS = frozenset(
    {
        "raw_snapshot_rebuild_failed",
        "raw_snapshot_unusable",
    }
)

INTERVAL_RULES = {
    "5s": None,
    "1m": "1min",
    "5m": "5min",
    "15m": "15min",
    "1h": "1h",
    "1d": "1D",
    "1wk": "1W",
}

PERIOD_TO_DAYS = {
    "1d": 1,
    "5d": 5,
    "1mo": 30,
    "3mo": 90,
    "6mo": 180,
    "1y": 365,
}

_historical_data_service: HistoricalDataService | None = None


def get_historical_data_service() -> HistoricalDataService:
    """Return the shared historical data service."""
    global _historical_data_service
    if _historical_data_service is None:
        _historical_data_service = HistoricalDataService()
    return _historical_data_service


class HistoricalDataService:
    """Persist live captures and serve DB-backed historical/replay data."""

    def __init__(
        self,
        *,
        session_factory: async_sessionmaker[AsyncSession] | None = None,
    ) -> None:
        self._session_factory = session_factory
        self._replays: dict[tuple[Any, ...], tuple[float, list[GEXSnapshot]]] = {}
        self._replay_lock = asyncio.Lock()
        self._saves = 0

    def _get_session_factory(self) -> async_sessionmaker[AsyncSession]:
        return self._session_factory or get_session_factory()

    async def persist_capture(
        self,
        *,
        provider: str,
        symbol: str,
        snapshot: GEXSnapshot | dict[str, Any],
        options_df: pd.DataFrame | None,
        force_raw_capture: bool = False,
    ) -> bool:
        """Persist a derived GEX snapshot and optional raw options sidecar."""
        provider_name = provider.strip().lower()
        underlying = symbol.strip().upper()
        snapshot_dict = self._normalize_snapshot(snapshot)
        captured_at = self._normalize_timestamp(snapshot_dict["timestamp"])
        trading_date = captured_at.astimezone(ET).date()

        try:
            async with self._get_session_factory()() as session:
                market_session = await self._get_or_create_market_session(
                    session=session,
                    provider=provider_name,
                    symbol=underlying,
                    trading_date=trading_date,
                )

                gex_snapshot = GEXSnapshotRecord(
                    session_id=market_session.id,
                    provider=provider_name,
                    symbol=underlying,
                    captured_at=captured_at,
                    spot_price=float(snapshot_dict["spot_price"]),
                    total_call_gex=float(snapshot_dict["total_call_gex"]),
                    total_put_gex=float(snapshot_dict["total_put_gex"]),
                    net_gex=float(snapshot_dict["net_gex"]),
                    zero_gamma_level=float(snapshot_dict["zero_gamma_level"]),
                    dominant_strike=float(snapshot_dict["dominant_strike"]),
                    metrics={
                        **dict(snapshot_dict.get("metrics") or {}),
                        **dict(options_df.attrs.get("source_metadata", {})),
                    }
                    if options_df is not None
                    else dict(snapshot_dict.get("metrics") or {}),
                )
                session.add(gex_snapshot)
                await session.flush()

                strike_points = [
                    GEXByStrikePointRecord(
                        snapshot_id=gex_snapshot.id,
                        strike=float(strike),
                        gex_value=float(value),
                    )
                    for strike, value in sorted((snapshot_dict.get("gex_by_strike") or {}).items())
                ]
                session.add_all(strike_points)

                raw_persisted = False
                normalized_chain = self._normalize_options_df(options_df)
                if force_raw_capture or await self._should_persist_raw_snapshot(
                    session=session,
                    provider=provider_name,
                    symbol=underlying,
                    captured_at=captured_at,
                ):
                    raw_record = await self._persist_raw_options_snapshot(
                        session=session,
                        market_session=market_session,
                        provider=provider_name,
                        symbol=underlying,
                        captured_at=captured_at,
                        spot_price=float(snapshot_dict["spot_price"]),
                        options_df=normalized_chain,
                    )
                    raw_persisted = raw_record is not None
                    if raw_record is not None:
                        updated_metrics = dict(gex_snapshot.metrics or {})
                        updated_metrics["has_raw_snapshot"] = True
                        gex_snapshot.metrics = updated_metrics
                        iv_points = self._build_iv_surface_points(
                            raw_snapshot_id=raw_record.id,
                            provider=provider_name,
                            symbol=underlying,
                            captured_at=captured_at,
                            spot_price=float(snapshot_dict["spot_price"]),
                            options_df=normalized_chain,
                        )
                        session.add_all(iv_points)

                market_session.snapshot_count += 1
                first_captured_at = (
                    self._normalize_timestamp(market_session.first_captured_at)
                    if market_session.first_captured_at is not None
                    else None
                )
                last_captured_at = (
                    self._normalize_timestamp(market_session.last_captured_at)
                    if market_session.last_captured_at is not None
                    else None
                )

                if first_captured_at is None or captured_at < first_captured_at:
                    market_session.first_captured_at = captured_at
                    first_captured_at = captured_at
                if last_captured_at is None or captured_at > last_captured_at:
                    market_session.last_captured_at = captured_at
                    last_captured_at = captured_at
                if raw_persisted:
                    market_session.raw_snapshot_count += 1

                market_session.completeness_ratio = self._calculate_completeness_ratio(
                    trading_date=trading_date,
                    first_captured_at=first_captured_at,
                    last_captured_at=last_captured_at,
                )
                market_session.status = self._determine_session_status(
                    trading_date=trading_date,
                    last_captured_at=last_captured_at,
                )

                await self._apply_retention(session, reference_date=trading_date)
                await session.commit()
                self._forget_replays(provider_name, underlying)
            return True
        except Exception as exc:
            logger.warning(
                "Historical capture persistence failed for %s/%s: %s",
                provider_name,
                underlying,
                exc,
            )
            return False

    async def finalize_stale_sessions(self, reference_time: datetime | None = None) -> bool:
        """Mark completed sessions as replayable after the market has moved on."""
        normalized_reference = self._normalize_timestamp(reference_time or datetime.now(ET))
        current_et_date = normalized_reference.astimezone(ET).date()

        try:
            async with self._get_session_factory()() as session:
                result = await session.execute(
                    select(MarketSessionRecord).where(MarketSessionRecord.status != "complete")
                )
                sessions = result.scalars().all()

                changed = False
                for market_session in sessions:
                    should_complete = market_session.trading_date < current_et_date or (
                        market_session.trading_date == current_et_date
                        and normalized_reference >= session_close(market_session.trading_date)
                    )
                    if should_complete:
                        market_session.status = "complete"
                        market_session.completeness_ratio = max(
                            market_session.completeness_ratio,
                            1.0
                            if market_session.last_captured_at
                            else market_session.completeness_ratio,
                        )
                        changed = True

                if changed:
                    await session.commit()
                else:
                    await session.rollback()
            return True
        except Exception as exc:
            logger.warning("Historical session finalization failed: %s", exc)
            return False

    async def rebuild_gex_snapshots_from_raw(
        self,
        *,
        provider: str | None = None,
        symbol: str | None = None,
    ) -> int:
        """Recompute derived GEX snapshots from persisted raw option chains."""
        provider_name = provider.strip().lower() if provider is not None else None
        underlying = symbol.strip().upper() if symbol is not None else None
        calculator = GEXCalculator()
        rebuilt_count = 0

        try:
            async with self._get_session_factory()() as session:
                query = (
                    select(RawOptionsSnapshotRecord)
                    .options(selectinload(RawOptionsSnapshotRecord.market_session))
                    .order_by(RawOptionsSnapshotRecord.captured_at.asc())
                )
                if provider_name is not None:
                    query = query.where(RawOptionsSnapshotRecord.provider == provider_name)
                if underlying is not None:
                    query = query.where(RawOptionsSnapshotRecord.symbol == underlying)

                raw_records = (await session.execute(query)).scalars().all()
                for raw_record in raw_records:
                    try:
                        options_df = self._deserialize_options_payload(raw_record)
                        if options_df.empty:
                            await self._mark_snapshot_rebuild_failure(
                                session=session,
                                raw_record=raw_record,
                                quality_flags=["raw_snapshot_unusable"],
                            )
                            continue

                        rebuilt_snapshot = calculator.calculate_gex_from_chain(
                            options_df=options_df,
                            spot_price=float(raw_record.spot_price),
                            timestamp=self._normalize_rebuild_timestamp(raw_record),
                        )
                        rebuilt_snapshot = annotate_snapshot_quality(
                            rebuilt_snapshot,
                            options_df=options_df,
                            provider=raw_record.provider,
                        )
                        await self._upsert_rebuilt_snapshot(
                            session=session,
                            raw_record=raw_record,
                            snapshot=rebuilt_snapshot,
                        )
                        rebuilt_count += 1
                    except Exception as exc:  # pragma: no cover - defensive logging path
                        logger.warning(
                            "Failed to rebuild snapshot from raw payload for %s/%s at %s: %s",
                            raw_record.provider,
                            raw_record.symbol,
                            raw_record.captured_at,
                            exc,
                        )
                        await self._mark_snapshot_rebuild_failure(
                            session=session,
                            raw_record=raw_record,
                            quality_flags=["raw_snapshot_rebuild_failed"],
                        )

                await self._refresh_snapshot_quality_annotations(
                    session=session,
                    provider=provider_name,
                    symbol=underlying,
                )
                await session.commit()
                self._saves += 1
                self._replays.clear()
            return rebuilt_count
        except Exception as exc:
            logger.warning(
                "Raw snapshot rebuild failed for provider=%s symbol=%s: %s",
                provider_name or "*",
                underlying or "*",
                exc,
            )
            return 0

    async def get_historical_snapshots(
        self,
        *,
        provider: str,
        symbol: str,
        start_date: date,
        end_date: date,
        interval: str = "1m",
        prefer_replay: bool = False,
        include_strikes: bool = True,
    ) -> list[GEXSnapshot]:
        """Return stored historical GEX snapshots for the requested range.

        A day holds thousands of captures with over a hundred strikes each. Callers that only draw
        totals should pass include_strikes=False, which leaves those rows in the database.

        Replays are kept for a few minutes, because the demo asks for the same day again with every
        request and every push. Copy a snapshot before changing it.
        """
        if not prefer_replay:
            return await self._read_historical_snapshots(
                provider=provider,
                symbol=symbol,
                start_date=start_date,
                end_date=end_date,
                interval=interval,
                prefer_replay=False,
                include_strikes=include_strikes,
            )

        stream = (provider.strip().lower(), symbol.strip().upper())
        key = (*stream, start_date, end_date, interval, include_strikes)
        # Requests that arrive together wait for one read instead of each doing their own.
        async with self._replay_lock:
            kept = self._replays.get(key)
            if kept is not None and monotonic() - kept[0] < REPLAY_KEPT_SECONDS:
                return list(kept[1])
            saves = self._saves
            snapshots = await self._read_historical_snapshots(
                provider=provider,
                symbol=symbol,
                start_date=start_date,
                end_date=end_date,
                interval=interval,
                prefer_replay=True,
                include_strikes=include_strikes,
            )
            self._replays.pop(key, None)
            # A capture saved during the read may be missing from it, so that read is not kept.
            if snapshots and saves == self._saves:
                while len(self._replays) >= REPLAYS_KEPT:
                    self._replays.pop(next(iter(self._replays)))
                self._replays[key] = (monotonic(), snapshots)
            return list(snapshots)

    def _forget_replays(self, provider: str, symbol: str) -> None:
        """Read this stream's replays again next time, because it has a new capture."""
        self._saves += 1
        for key in [key for key in self._replays if key[:2] == (provider, symbol)]:
            del self._replays[key]

    async def _read_historical_snapshots(
        self,
        *,
        provider: str,
        symbol: str,
        start_date: date,
        end_date: date,
        interval: str,
        prefer_replay: bool,
        include_strikes: bool,
    ) -> list[GEXSnapshot]:
        records = await self._load_snapshot_records(
            provider=provider,
            symbol=symbol,
            start_date=start_date,
            end_date=end_date,
            with_strikes=include_strikes,
            for_replay=prefer_replay,
        )
        records = self._filter_historically_usable_records(records)
        if prefer_replay:
            records = self._filter_replay_eligible_records(records)
        if not records and prefer_replay:
            records = self._filter_replay_eligible_records(
                self._filter_historically_usable_records(
                    await self._load_latest_replay_snapshot_records(
                        provider=provider, symbol=symbol, with_strikes=include_strikes
                    )
                )
            )

        return self._records_to_snapshots(
            records, interval=interval, include_strikes=include_strikes
        )

    async def get_summary_statistics(
        self,
        *,
        provider: str,
        symbol: str,
        start_date: date,
        end_date: date,
        prefer_replay: bool = False,
    ):
        """Compute summary statistics from stored GEX history."""
        _, gex_data = await self.get_time_series_frames(
            provider=provider,
            symbol=symbol,
            start_date=start_date,
            end_date=end_date,
            interval="1m",
            prefer_replay=prefer_replay,
        )
        if gex_data.empty:
            return None
        return VolatilityAnalyzer.compute_summary_statistics(gex_data)

    async def get_iv_surface(
        self,
        *,
        provider: str,
        symbol: str,
        prefer_replay: bool = False,
    ) -> dict[str, Any] | None:
        """Return the latest stored IV surface for a provider/symbol."""
        provider_name = provider.strip().lower()
        underlying = symbol.strip().upper()

        try:
            async with self._get_session_factory()() as session:
                raw_snapshot = await self._get_latest_raw_snapshot(
                    session=session,
                    provider=provider_name,
                    symbol=underlying,
                    prefer_replay=prefer_replay,
                )
                if raw_snapshot is None:
                    return None

                iv_rows = (
                    (
                        await session.execute(
                            select(IVSurfacePointRecord)
                            .where(IVSurfacePointRecord.raw_snapshot_id == raw_snapshot.id)
                            .order_by(IVSurfacePointRecord.strike, IVSurfacePointRecord.option_type)
                        )
                    )
                    .scalars()
                    .all()
                )

            if not iv_rows:
                return None
            spot_price = optional_market_number(raw_snapshot.spot_price)
            if spot_price is None or spot_price <= 0:
                return None

            surface = [
                {
                    "strike": row.strike,
                    "type": row.option_type,
                    "iv": row.iv,
                    "mid_price": row.mid_price,
                    "moneyness": (row.strike - spot_price) / spot_price,
                }
                for row in iv_rows
            ]
            skew = self._build_skew_points(iv_rows, spot_price=spot_price)
            coverage = pd.DataFrame(
                index=pd.DatetimeIndex([self._normalize_timestamp(raw_snapshot.captured_at)] * len(surface))
            )
            coverage.attrs["source_metadata"] = dict(raw_snapshot.source_metadata or {})
            return {
                "symbol": underlying,
                "spot_price": raw_snapshot.spot_price,
                "surface": surface,
                "skew": skew,
                "count": len(surface),
                "provenance": data_provenance(
                    coverage, provider=provider_name, symbol=underlying,
                    is_replay=prefer_replay,
                ).model_dump(mode="json"),
            }
        except Exception as exc:
            logger.warning("IV surface lookup failed for %s/%s: %s", provider_name, underlying, exc)
            return None

    async def get_technical_indicators(
        self,
        *,
        provider: str,
        symbol: str,
        period: str,
        interval: str,
        indicators: list[str],
        prefer_replay: bool = False,
    ) -> dict[str, Any] | None:
        """Compute technical indicators from persisted spot-price history."""
        latest_timestamp = await self.get_latest_timestamp(
            provider=provider,
            symbol=symbol,
            prefer_replay=prefer_replay,
        )
        if latest_timestamp is None:
            return None

        end_date = latest_timestamp.astimezone(ET).date()
        start_date = end_date - timedelta(days=self._days_for_period(period) - 1)
        price_data, _ = await self.get_time_series_frames(
            provider=provider,
            symbol=symbol,
            start_date=start_date,
            end_date=end_date,
            interval=interval,
            prefer_replay=prefer_replay,
        )
        if price_data.empty:
            return None

        def compute_response() -> dict[str, Any]:
            indicator_names = [item.strip().upper() for item in indicators if item.strip()]
            if not indicator_names:
                indicator_names = ["ATR", "RSI", "BBANDS"]

            if len(price_data) >= 5:
                indicator_df = TechnicalIndicatorEngine.compute_indicators(
                    price_data, indicators=indicator_names
                )
            else:
                indicator_df = price_data.copy()
                for column in ("atr", "rsi", "bb_upper", "bb_mid", "bb_lower"):
                    indicator_df[column] = pd.NA

            points = []
            for idx, row in indicator_df.iterrows():
                points.append(
                    {
                        "timestamp": str(idx),
                        "close": float(row["close"]),
                        "atr": None if pd.isna(row.get("atr")) else float(row["atr"]),
                        "rsi": None if pd.isna(row.get("rsi")) else float(row["rsi"]),
                        "bb_upper": None if pd.isna(row.get("bb_upper")) else float(row["bb_upper"]),
                        "bb_mid": None if pd.isna(row.get("bb_mid")) else float(row["bb_mid"]),
                        "bb_lower": None if pd.isna(row.get("bb_lower")) else float(row["bb_lower"]),
                    }
                )

            return {
                "symbol": symbol.strip().upper(),
                "period": period,
                "indicators": indicator_names,
                "data": points,
                "count": len(points),
                "provenance": data_provenance(
                    price_data, provider=provider, symbol=symbol, is_replay=prefer_replay,
                ).model_dump(mode="json"),
            }

        return await asyncio.to_thread(compute_response)

    async def get_time_series_frames(
        self,
        *,
        provider: str,
        symbol: str,
        start_date: date,
        end_date: date,
        interval: str = "1m",
        prefer_replay: bool = False,
        allow_latest_replay_fallback: bool = True,
    ) -> tuple[pd.DataFrame, pd.DataFrame]:
        """Return price and GEX DataFrames derived from stored captures."""
        records = await self._load_snapshot_records(
            provider=provider,
            symbol=symbol,
            start_date=start_date,
            end_date=end_date,
            with_strikes=False,
            for_replay=prefer_replay,
        )
        records = self._filter_historically_usable_records(records)
        if prefer_replay:
            records = self._filter_replay_eligible_records(records)
        if not records and prefer_replay and allow_latest_replay_fallback:
            records = self._filter_replay_eligible_records(
                self._filter_historically_usable_records(
                    await self._load_latest_replay_snapshot_records(
                        provider=provider, symbol=symbol, with_strikes=False
                    )
                )
            )
        if not records:
            return pd.DataFrame(), pd.DataFrame()

        frame = pd.DataFrame(
            [
                {
                    "captured_at": self._normalize_timestamp(
                        (record.metrics or {}).get("feature_available_at") or record.captured_at
                    ),
                    "spot_price": record.spot_price,
                    "net_gex": record.net_gex,
                    "total_call_gex": record.total_call_gex,
                    "total_put_gex": record.total_put_gex,
                    "zero_gamma_level": record.zero_gamma_level,
                }
                for record in records
            ]
        )
        frame["captured_at"] = pd.to_datetime(frame["captured_at"], utc=True).dt.tz_convert(ET)
        frame = frame.set_index("captured_at").sort_index()

        rule = self._get_resample_rule(interval)
        close_series = frame["spot_price"]
        complete_clock = all(
            (record.metrics or {}).get("feature_available_at") for record in records
        )
        metadata_keys = (
            "actual_instrument",
            "is_proxy",
            "nominal_options_delay_minutes",
            "quote_freshness",
            "open_interest_frequency",
            "source_received_at",
        )
        source_metadata = {}
        limitations = []
        for key in metadata_keys:
            known = {
                (record.metrics or {}).get(key)
                for record in records
                if (record.metrics or {}).get(key) is not None
            }
            if len(known) == 1:
                source_metadata[key] = known.pop()
            elif len(known) > 1 and key in {"actual_instrument", "is_proxy"}:
                raise ValueError("Captured history mixes different instrument/proxy identities")
        versions = sorted(
            {
                str((record.metrics or {}).get("calculation_version", "unknown_legacy"))
                for record in records
            }
        )
        quality_flags = sorted(
            {
                str(flag)
                for record in records
                for flag in (record.metrics or {}).get("quality_flags", [])
            }
        )
        if quality_flags:
            limitations.append(
                "Retained descriptive captures have quality flags: "
                + ", ".join(quality_flags)
                + "; the research protocol excludes flagged snapshots."
            )
        if "unknown_legacy" in versions:
            limitations.append("Legacy captures have an unknown calculation version.")
        if not complete_clock:
            limitations.append("Some captures lack a completed feature-availability timestamp.")
        attrs = {
            "source_metadata": source_metadata,
            "calculation_versions": versions,
            "quality_limitations": limitations,
            "timestamp_basis": "feature completion; bars labeled at end"
            if complete_clock and rule
            else (
                "feature completion"
                if complete_clock
                else "capture reference; feature completion unknown"
            ),
        }

        if rule is None:
            price_data = pd.DataFrame(
                {
                    "open": close_series,
                    "high": close_series,
                    "low": close_series,
                    "close": close_series,
                    "volume": 0.0,
                }
            )
            gex_data = frame[
                ["spot_price", "net_gex", "total_call_gex", "total_put_gex", "zero_gamma_level"]
            ].copy()
            price_data.attrs.update(attrs)
            gex_data.attrs.update(attrs)
            return price_data, gex_data

        ohlc = close_series.resample(rule, label="right", closed="left").ohlc().dropna()
        ohlc = ohlc.loc[: datetime.now(ET)]
        ohlc["volume"] = 0.0
        gex_data = (
            frame[["spot_price", "net_gex", "total_call_gex", "total_put_gex", "zero_gamma_level"]]
            .resample(rule, label="right", closed="left")
            .last()
            .dropna()
        )
        gex_data = gex_data.loc[: datetime.now(ET)]
        ohlc.attrs.update(attrs)
        gex_data.attrs.update(attrs)
        return ohlc, gex_data

    async def run_backtest(
        self,
        *,
        provider: str,
        symbol: str,
        start_date: date,
        end_date: date,
        strategy: str,
        entry_threshold: float,
        exit_threshold: float,
        stop_loss_pct: float,
        take_profit_pct: float,
        prefer_replay: bool = False,
        allow_latest_replay_fallback: bool = True,
    ):
        """Run the core backtest from persisted history."""
        price_data, gex_data = await self.get_time_series_frames(
            provider=provider,
            symbol=symbol,
            start_date=start_date,
            end_date=end_date,
            interval="1m",
            prefer_replay=prefer_replay,
            allow_latest_replay_fallback=allow_latest_replay_fallback,
        )
        if gex_data.empty or price_data.empty:
            return None
        if strategy != "volatility_breakout":
            raise ValueError(f"Unknown strategy: {strategy}")
        return TradingStrategy.volatility_breakout_strategy(
            gex_data=gex_data,
            price_data=price_data,
            entry_threshold=entry_threshold,
            exit_threshold=exit_threshold,
            stop_loss_pct=stop_loss_pct,
            take_profit_pct=take_profit_pct,
        )

    async def run_vectorbt_backtest(
        self,
        *,
        provider: str,
        symbol: str,
        start_date: date,
        end_date: date,
        entry_threshold: float,
        exit_threshold: float,
        initial_cash: float,
        prefer_replay: bool = False,
        allow_latest_replay_fallback: bool = True,
    ):
        """Run the vectorbt backtest from persisted history."""
        price_data, gex_data = await self.get_time_series_frames(
            provider=provider,
            symbol=symbol,
            start_date=start_date,
            end_date=end_date,
            interval="1m",
            prefer_replay=prefer_replay,
            allow_latest_replay_fallback=allow_latest_replay_fallback,
        )
        if gex_data.empty or price_data.empty:
            return None
        return VectorBTBacktester.run_gex_signal_backtest(
            price_data=price_data,
            gex_data=gex_data,
            entry_threshold=entry_threshold,
            exit_threshold=exit_threshold,
            initial_cash=initial_cash,
        )

    async def get_latest_timestamp(
        self,
        *,
        provider: str,
        symbol: str,
        prefer_replay: bool = False,
    ) -> datetime | None:
        """Return the most recent stored capture timestamp."""
        provider_name = provider.strip().lower()
        underlying = symbol.strip().upper()

        try:
            async with self._get_session_factory()() as session:
                if prefer_replay:
                    records = self._filter_replay_eligible_records(
                        self._filter_historically_usable_records(
                            await self._load_latest_replay_snapshot_records(
                                provider=provider_name,
                                symbol=underlying,
                                with_strikes=False,
                            )
                        )
                    )
                    return records[-1].captured_at if records else None

                batch_size = max(1, LATEST_RECORD_SCAN_BATCH_SIZE)
                offset = 0
                while True:
                    result = await session.execute(
                        select(GEXSnapshotRecord)
                        .where(
                            GEXSnapshotRecord.provider == provider_name,
                            GEXSnapshotRecord.symbol == underlying,
                        )
                        .order_by(GEXSnapshotRecord.captured_at.desc())
                        .limit(batch_size)
                        .offset(offset)
                    )
                    candidates = result.scalars().all()
                    for candidate in candidates:
                        if self._record_is_historically_usable(candidate):
                            return candidate.captured_at
                    if len(candidates) < batch_size:
                        break
                    offset += batch_size
                return None
        except Exception as exc:
            logger.warning(
                "Latest timestamp lookup failed for %s/%s: %s", provider_name, underlying, exc
            )
            return None

    async def get_latest_snapshot(
        self,
        *,
        provider: str,
        symbol: str,
        prefer_replay: bool = False,
        replay_eligible_only: bool = False,
    ) -> GEXSnapshot | None:
        """Return the newest stored snapshot for a provider/symbol."""
        provider_name = provider.strip().lower()
        underlying = symbol.strip().upper()

        try:
            if prefer_replay:
                replay_records = self._filter_replay_eligible_records(
                    self._filter_historically_usable_records(
                        await self._load_latest_replay_snapshot_records(
                            provider=provider_name,
                            symbol=underlying,
                            with_strikes=True,
                        )
                    )
                )
                if not replay_records:
                    return None
                return self._record_to_snapshot(replay_records[-1])

            is_wanted = (
                self._record_is_replay_eligible
                if replay_eligible_only
                else self._record_is_historically_usable
            )
            async with self._get_session_factory()() as session:
                newest_first = (
                    select(GEXSnapshotRecord)
                    .options(selectinload(GEXSnapshotRecord.strike_points))
                    .where(
                        GEXSnapshotRecord.provider == provider_name,
                        GEXSnapshotRecord.symbol == underlying,
                    )
                    .order_by(GEXSnapshotRecord.captured_at.desc())
                )
                # The answer is nearly always the first one, and reading the whole history with
                # every strike takes seconds. So read a few, then twice as many each time.
                read, page_size = 0, 4
                while True:
                    page = (
                        await session.scalars(newest_first.offset(read).limit(page_size))
                    ).all()
                    for candidate in page:
                        if is_wanted(candidate):
                            return self._record_to_snapshot(candidate)
                    if len(page) < page_size:
                        return None
                    read += page_size
                    page_size *= 2
        except Exception as exc:
            logger.warning(
                "Latest snapshot lookup failed for %s/%s: %s",
                provider_name,
                underlying,
                exc,
            )
            return None

    @classmethod
    def _filter_replay_eligible_records(
        cls,
        records: list[GEXSnapshotRecord],
    ) -> list[GEXSnapshotRecord]:
        return [record for record in records if cls._record_is_replay_eligible(record)]

    @classmethod
    def _filter_historically_usable_records(
        cls,
        records: list[GEXSnapshotRecord],
    ) -> list[GEXSnapshotRecord]:
        return [record for record in records if cls._record_is_historically_usable(record)]

    @classmethod
    def _record_is_replay_eligible(cls, record: GEXSnapshotRecord) -> bool:
        verdict = cls._saved_verdict(record)
        if verdict is None:
            return is_snapshot_replay_eligible(cls._record_to_snapshot(record))
        return verdict

    @staticmethod
    def _saved_verdict(record: GEXSnapshotRecord) -> bool | None:
        """Whether a capture was judged fit for a replay when it was saved, or None if never judged."""
        metrics = dict(record.metrics or {})

        explicit_eligibility = metrics.get("is_replay_eligible")
        if isinstance(explicit_eligibility, bool):
            return explicit_eligibility
        if isinstance(explicit_eligibility, int | float):
            return bool(explicit_eligibility)

        quality_flags = metrics.get("quality_flags")
        if isinstance(quality_flags, list) and quality_flags:
            return False

        capture_quality = metrics.get("capture_quality")
        if isinstance(capture_quality, int | float):
            return float(capture_quality) > 0

        return None

    @staticmethod
    def _record_is_historically_usable(record: GEXSnapshotRecord) -> bool:
        metrics = dict(record.metrics or {})
        quality_flags = metrics.get("quality_flags")
        if isinstance(quality_flags, list):
            if any(flag in HARD_INVALID_QUALITY_FLAGS for flag in quality_flags):
                return False
            if (
                "provider_gex_outlier" in quality_flags
                and not HistoricalDataService._metrics_have_raw_snapshot(metrics)
            ):
                return False
        return True

    @staticmethod
    def _metrics_have_raw_snapshot(metrics: dict[str, Any]) -> bool:
        raw_snapshot_flag = metrics.get("has_raw_snapshot")
        if isinstance(raw_snapshot_flag, bool):
            return raw_snapshot_flag
        if isinstance(raw_snapshot_flag, int | float):
            return bool(raw_snapshot_flag)
        return False

    async def _get_or_create_market_session(
        self,
        *,
        session: AsyncSession,
        provider: str,
        symbol: str,
        trading_date: date,
    ) -> MarketSessionRecord:
        result = await session.execute(
            select(MarketSessionRecord).where(
                MarketSessionRecord.provider == provider,
                MarketSessionRecord.symbol == symbol,
                MarketSessionRecord.trading_date == trading_date,
            )
        )
        market_session = result.scalar_one_or_none()
        if market_session is not None:
            return market_session

        market_session = MarketSessionRecord(
            provider=provider,
            symbol=symbol,
            trading_date=trading_date,
            status="in_progress",
            completeness_ratio=0.0,
            snapshot_count=0,
            raw_snapshot_count=0,
            capture_metadata={"storage_version": 1},
        )
        session.add(market_session)
        await session.flush()
        return market_session

    async def _persist_raw_options_snapshot(
        self,
        *,
        session: AsyncSession,
        market_session: MarketSessionRecord,
        provider: str,
        symbol: str,
        captured_at: datetime,
        spot_price: float,
        options_df: pd.DataFrame,
    ) -> RawOptionsSnapshotRecord | None:
        expiration_date = None
        if not options_df.empty and "expiration" in options_df.columns:
            expiration_series = pd.to_datetime(options_df["expiration"], errors="coerce")
            if expiration_series.notna().any():
                expiration_date = expiration_series.dropna().iloc[0].date()

        payload = self._serialize_options_payload(options_df)
        raw_record = RawOptionsSnapshotRecord(
            session_id=market_session.id,
            provider=provider,
            symbol=symbol,
            captured_at=captured_at,
            spot_price=spot_price,
            expiration_date=expiration_date,
            contract_count=len(payload),
            payload=payload,
            source_metadata={
                "storage_format": "normalized_options_chain",
                "columns": list(options_df.columns),
                **dict(options_df.attrs.get("source_metadata", {})),
            },
        )
        session.add(raw_record)
        await session.flush()
        return raw_record

    async def _should_persist_raw_snapshot(
        self,
        *,
        session: AsyncSession,
        provider: str,
        symbol: str,
        captured_at: datetime,
    ) -> bool:
        result = await session.execute(
            select(RawOptionsSnapshotRecord)
            .where(
                RawOptionsSnapshotRecord.provider == provider,
                RawOptionsSnapshotRecord.symbol == symbol,
            )
            .order_by(RawOptionsSnapshotRecord.captured_at.desc())
            .limit(1)
        )
        latest = result.scalar_one_or_none()
        if latest is None:
            return True
        latest_captured_at = self._normalize_timestamp(latest.captured_at)
        elapsed = (captured_at - latest_captured_at).total_seconds()
        return elapsed >= RAW_SNAPSHOT_INTERVAL_SECONDS

    async def _load_snapshot_records(
        self,
        *,
        provider: str,
        symbol: str,
        start_date: date,
        end_date: date,
        with_strikes: bool = True,
        for_replay: bool = False,
    ) -> list[GEXSnapshotRecord]:
        provider_name = provider.strip().lower()
        underlying = symbol.strip().upper()
        start_dt = datetime.combine(start_date, time.min, tzinfo=ET)
        end_dt = datetime.combine(end_date, time.max, tzinfo=ET)

        try:
            wanted = (
                GEXSnapshotRecord.provider == provider_name,
                GEXSnapshotRecord.symbol == underlying,
                GEXSnapshotRecord.captured_at >= start_dt,
                GEXSnapshotRecord.captured_at <= end_dt,
            )
            async with self._get_session_factory()() as session:
                return await self._read_records(
                    session, *wanted, with_strikes=with_strikes, for_replay=for_replay
                )
        except Exception as exc:
            logger.warning(
                "Historical snapshot lookup failed for %s/%s: %s",
                provider_name,
                underlying,
                exc,
            )
            return []

    async def _read_records(
        self,
        session: AsyncSession,
        *wanted: ColumnElement[bool],
        with_strikes: bool,
        for_replay: bool,
    ) -> list[GEXSnapshotRecord]:
        """Return the matching snapshots, oldest first.

        Old captures were saved without a verdict on their quality. Judging one of those for a
        replay needs its strikes, so they are read then even if the caller has no use for them.
        """
        records = (
            await session.scalars(
                select(GEXSnapshotRecord)
                .options(raiseload(GEXSnapshotRecord.strike_points))
                .where(*wanted)
                .order_by(GEXSnapshotRecord.captured_at.asc())
            )
        ).all()
        unjudged = for_replay and any(self._saved_verdict(record) is None for record in records)
        if records and (with_strikes or unjudged):
            # A day holds tens of thousands of strikes. Making an object of each one takes
            # seconds, and nothing else is served meanwhile, so they stay plain rows.
            strikes = await session.execute(
                select(
                    GEXByStrikePointRecord.snapshot_id,
                    GEXByStrikePointRecord.strike,
                    GEXByStrikePointRecord.gex_value,
                )
                .join(GEXByStrikePointRecord.snapshot)
                .where(*wanted)
                .order_by(GEXByStrikePointRecord.snapshot_id, GEXByStrikePointRecord.strike)
            )
            by_snapshot = defaultdict(list)
            for row in strikes:
                by_snapshot[row.snapshot_id].append(row)
            for record in records:
                set_committed_value(record, "strike_points", by_snapshot[record.id])
        return list(records)

    async def _refresh_snapshot_quality_annotations(
        self,
        *,
        session: AsyncSession,
        provider: str | None,
        symbol: str | None,
    ) -> None:
        """Re-score stored derived snapshots using the latest replay eligibility rules."""
        query = select(GEXSnapshotRecord).options(selectinload(GEXSnapshotRecord.strike_points))
        if provider is not None:
            query = query.where(GEXSnapshotRecord.provider == provider)
        if symbol is not None:
            query = query.where(GEXSnapshotRecord.symbol == symbol)

        snapshot_records = (await session.execute(query)).scalars().all()
        for snapshot_record in snapshot_records:
            annotated_snapshot = annotate_snapshot_quality(
                self._record_to_snapshot(snapshot_record),
                provider=snapshot_record.provider,
            )
            snapshot_record.metrics = dict(annotated_snapshot.metrics or {})

    async def _load_latest_replay_snapshot_records(
        self,
        *,
        provider: str,
        symbol: str,
        with_strikes: bool,
    ) -> list[GEXSnapshotRecord]:
        provider_name = provider.strip().lower()
        underlying = symbol.strip().upper()
        await self.finalize_stale_sessions()

        try:
            async with self._get_session_factory()() as session:
                async for _, records in self._replay_sessions(
                    session, provider=provider_name, symbol=underlying, with_strikes=with_strikes
                ):
                    return records
                return []
        except Exception as exc:
            logger.warning("Replay lookup failed for %s/%s: %s", provider_name, underlying, exc)
            return []

    async def get_raw_captures(
        self,
        *,
        provider: str,
        symbol: str,
        after: datetime,
        until: datetime,
        limit: int,
        newest_first: bool = False,
        with_payload: bool = True,
    ) -> list[RawOptionsSnapshotRecord]:
        """Return full chains captured after one moment and no later than another.

        A chain is over a hundred kilobytes. Pass with_payload=False to only learn which there are.
        """
        order = RawOptionsSnapshotRecord.captured_at
        try:
            async with self._get_session_factory()() as session:
                result = await session.execute(
                    select(RawOptionsSnapshotRecord)
                    .options(
                        *([] if with_payload else [defer(RawOptionsSnapshotRecord.payload)])
                    )
                    .where(
                        RawOptionsSnapshotRecord.provider == provider.strip().lower(),
                        RawOptionsSnapshotRecord.symbol == symbol.strip().upper(),
                        RawOptionsSnapshotRecord.captured_at > after.astimezone(ET),
                        RawOptionsSnapshotRecord.captured_at <= until.astimezone(ET),
                    )
                    .order_by(order.desc() if newest_first else order.asc())
                    .limit(limit)
                )
                return list(result.scalars().all())
        except Exception as exc:
            logger.warning("Raw capture lookup failed for %s/%s: %s", provider, symbol, exc)
            return []

    async def _get_latest_raw_snapshot(
        self,
        *,
        session: AsyncSession,
        provider: str,
        symbol: str,
        prefer_replay: bool,
    ) -> RawOptionsSnapshotRecord | None:
        if not prefer_replay:
            result = await session.execute(
                select(RawOptionsSnapshotRecord)
                .where(
                    RawOptionsSnapshotRecord.provider == provider,
                    RawOptionsSnapshotRecord.symbol == symbol,
                )
                .order_by(RawOptionsSnapshotRecord.captured_at.desc())
                .limit(1)
            )
            return result.scalar_one_or_none()

        await self.finalize_stale_sessions()
        async for market_session, _ in self._replay_sessions(
            session, provider=provider, symbol=symbol, with_strikes=False
        ):
            raw_result = await session.execute(
                select(RawOptionsSnapshotRecord)
                .where(RawOptionsSnapshotRecord.session_id == market_session.id)
                .order_by(RawOptionsSnapshotRecord.captured_at.desc())
                .limit(1)
            )
            latest_raw = raw_result.scalar_one_or_none()
            if latest_raw is not None:
                return latest_raw
        return None

    async def _replay_sessions(
        self,
        session: AsyncSession,
        *,
        provider: str,
        symbol: str,
        with_strikes: bool,
    ) -> AsyncIterator[tuple[MarketSessionRecord, list[GEXSnapshotRecord]]]:
        """Yield each day fit for a replay with its usable snapshots, the best day first.

        Days are read one at a time, because the first is nearly always the answer and the history
        grows with every day the app is used.
        """
        days = await session.scalars(
            select(MarketSessionRecord)
            .options(raiseload(MarketSessionRecord.gex_snapshots))
            .where(
                MarketSessionRecord.provider == provider,
                MarketSessionRecord.symbol == symbol,
            )
            .order_by(
                (MarketSessionRecord.status == "complete").desc(),
                MarketSessionRecord.trading_date.desc(),
                MarketSessionRecord.last_captured_at.desc(),
            )
        )
        for day in days.all():
            records = await self._read_records(
                session,
                GEXSnapshotRecord.session_id == day.id,
                with_strikes=with_strikes,
                for_replay=True,
            )
            records = self._filter_replay_eligible_records(
                self._filter_historically_usable_records(records)
            )
            if records:
                yield day, records

    async def _apply_retention(self, session: AsyncSession, *, reference_date: date) -> None:
        cutoff = reference_date - timedelta(days=RETENTION_DAYS)
        stale_session_ids = (
            (
                await session.execute(
                    select(MarketSessionRecord.id).where(MarketSessionRecord.trading_date < cutoff)
                )
            )
            .scalars()
            .all()
        )

        if not stale_session_ids:
            return

        await session.execute(
            delete(MarketSessionRecord).where(MarketSessionRecord.id.in_(stale_session_ids))
        )

    @staticmethod
    def _normalize_snapshot(snapshot: GEXSnapshot | dict[str, Any]) -> dict[str, Any]:
        if hasattr(snapshot, "model_dump"):
            return snapshot.model_dump()
        return dict(snapshot)

    @staticmethod
    def _normalize_options_df(options_df: pd.DataFrame | None) -> pd.DataFrame:
        if options_df is None:
            return pd.DataFrame()
        return options_df.copy()

    @staticmethod
    def _deserialize_options_payload(raw_record: RawOptionsSnapshotRecord) -> pd.DataFrame:
        payload = list(raw_record.payload or [])
        if not payload:
            columns = (
                raw_record.source_metadata.get("columns") if raw_record.source_metadata else None
            )
            return pd.DataFrame(columns=columns or [])

        options_df = pd.DataFrame(payload)
        for column in (
            "strike",
            "bid",
            "ask",
            "mid",
            "contract_multiplier",
            "open_interest",
            "volume",
            "implied_vol",
            "delta",
            "gamma",
            "vega",
            "theta",
        ):
            if column in options_df.columns:
                options_df[column] = pd.to_numeric(options_df[column], errors="coerce")
        options_df.attrs["source_metadata"] = dict(raw_record.source_metadata or {})
        if "expiration" not in options_df.columns and raw_record.expiration_date is not None:
            options_df["expiration"] = raw_record.expiration_date.isoformat()
        if (
            "contract_multiplier" not in options_df.columns
            and (raw_record.provider, raw_record.symbol) == ("yfinance", "SPX")
        ):
            # Saved before chains carried it. Yahoo's SPX is SPY at ten times the price.
            options_df["contract_multiplier"] = (
                CONTRACT_MULTIPLIER / YFinanceClient.SPY_TO_SPX_RATIO
            )
        return options_df

    @staticmethod
    def _normalize_timestamp(timestamp: Any) -> datetime:
        if isinstance(timestamp, str):
            normalized = datetime.fromisoformat(timestamp)
        elif isinstance(timestamp, pd.Timestamp):
            normalized = timestamp.to_pydatetime()
        elif isinstance(timestamp, datetime):
            normalized = timestamp
        else:
            normalized = datetime.now(ET)

        if normalized.tzinfo is None:
            return normalized.replace(tzinfo=ET)
        return normalized.astimezone(ET)

    async def _upsert_rebuilt_snapshot(
        self,
        *,
        session: AsyncSession,
        raw_record: RawOptionsSnapshotRecord,
        snapshot: GEXSnapshot,
    ) -> None:
        """Recompute values while retaining the original raw capture's provenance."""
        snapshot_record = await self._find_snapshot_record_for_raw(
            session=session,
            raw_record=raw_record,
        )

        original_metrics = (
            dict(snapshot_record.metrics or {}) if snapshot_record is not None else {}
        )
        source_metadata = dict(raw_record.source_metadata or {})
        original_completion = (
            original_metrics.get("original_feature_available_at")
            or original_metrics.get("feature_available_at")
            or source_metadata.get("original_feature_available_at")
            or source_metadata.get("feature_available_at")
        )
        # Recomputed values have no trustworthy historical feature-completion clock.
        snapshot_metrics = {
            **original_metrics,
            **source_metadata,
            **dict(snapshot.metrics or {}),
            "has_raw_snapshot": True,
            "is_raw_rebuilt": True,
            "reconstructed_at": datetime.now(ET).isoformat(),
            "original_feature_available_at": original_completion,
            "feature_available_at": None,
        }

        if snapshot_record is None:
            snapshot_record = GEXSnapshotRecord(
                session_id=raw_record.session_id,
                provider=raw_record.provider,
                symbol=raw_record.symbol,
                captured_at=raw_record.captured_at,
                spot_price=float(snapshot.spot_price),
                total_call_gex=float(snapshot.total_call_gex),
                total_put_gex=float(snapshot.total_put_gex),
                net_gex=float(snapshot.net_gex),
                zero_gamma_level=float(snapshot.zero_gamma_level),
                dominant_strike=float(snapshot.dominant_strike),
                metrics=snapshot_metrics,
            )
            session.add(snapshot_record)
            await session.flush()
        else:
            snapshot_record.session_id = raw_record.session_id
            snapshot_record.spot_price = float(snapshot.spot_price)
            snapshot_record.total_call_gex = float(snapshot.total_call_gex)
            snapshot_record.total_put_gex = float(snapshot.total_put_gex)
            snapshot_record.net_gex = float(snapshot.net_gex)
            snapshot_record.zero_gamma_level = float(snapshot.zero_gamma_level)
            snapshot_record.dominant_strike = float(snapshot.dominant_strike)
            snapshot_record.metrics = snapshot_metrics
            await session.execute(
                delete(GEXByStrikePointRecord).where(
                    GEXByStrikePointRecord.snapshot_id == snapshot_record.id
                )
            )

        strike_points = [
            GEXByStrikePointRecord(
                snapshot_id=snapshot_record.id,
                strike=float(strike),
                gex_value=float(value),
            )
            for strike, value in sorted(snapshot.gex_by_strike.items())
        ]
        session.add_all(strike_points)

    async def _mark_snapshot_rebuild_failure(
        self,
        *,
        session: AsyncSession,
        raw_record: RawOptionsSnapshotRecord,
        quality_flags: list[str],
    ) -> None:
        """Mark a derived snapshot ineligible when a raw rebuild cannot be trusted."""
        snapshot_record = await self._find_snapshot_record_for_raw(
            session=session,
            raw_record=raw_record,
        )
        if snapshot_record is None:
            return

        existing_metrics = dict(snapshot_record.metrics or {})
        existing_flags = existing_metrics.get("quality_flags")
        merged_flags = quality_flags
        if isinstance(existing_flags, list):
            merged_flags = list(dict.fromkeys([*existing_flags, *quality_flags]))
        snapshot_record.metrics = {
            **existing_metrics,
            "has_raw_snapshot": True,
            "capture_quality": 0.0,
            "quality_flags": merged_flags,
            "is_replay_eligible": False,
        }

    async def _find_snapshot_record_for_raw(
        self,
        *,
        session: AsyncSession,
        raw_record: RawOptionsSnapshotRecord,
    ) -> GEXSnapshotRecord | None:
        """Find the derived snapshot matching one raw record, tolerant of tz storage differences."""
        result = await session.execute(
            select(GEXSnapshotRecord).where(
                GEXSnapshotRecord.session_id == raw_record.session_id,
                GEXSnapshotRecord.provider == raw_record.provider,
                GEXSnapshotRecord.symbol == raw_record.symbol,
            )
        )
        candidates = result.scalars().all()
        normalized_captured_at = self._normalize_rebuild_timestamp(raw_record)
        trading_date = self._get_raw_record_trading_date(raw_record)
        for candidate in candidates:
            if (
                self._normalize_timestamp_for_session(candidate.captured_at, trading_date)
                == normalized_captured_at
            ):
                return candidate
        return None

    @staticmethod
    def _get_raw_record_trading_date(raw_record: RawOptionsSnapshotRecord) -> date | None:
        market_session = getattr(raw_record, "market_session", None)
        if market_session is not None:
            return market_session.trading_date
        return None

    @classmethod
    def _normalize_rebuild_timestamp(cls, raw_record: RawOptionsSnapshotRecord) -> datetime:
        """Infer the intended capture time for raw records that may have lost tz info."""
        return cls._normalize_timestamp_for_session(
            raw_record.captured_at,
            cls._get_raw_record_trading_date(raw_record),
        )

    @classmethod
    def _normalize_timestamp_for_session(
        cls,
        timestamp: Any,
        trading_date: date | None,
    ) -> datetime:
        """Interpret tz-naive persisted timestamps in the most plausible market-session timezone."""
        if isinstance(timestamp, str):
            parsed_timestamp = datetime.fromisoformat(timestamp)
        elif isinstance(timestamp, pd.Timestamp):
            parsed_timestamp = timestamp.to_pydatetime()
        elif isinstance(timestamp, datetime):
            parsed_timestamp = timestamp
        else:
            return cls._normalize_timestamp(timestamp)

        if parsed_timestamp.tzinfo is not None or trading_date is None:
            return cls._normalize_timestamp(parsed_timestamp)

        as_et = parsed_timestamp.replace(tzinfo=ET)
        opened_at = session_open(trading_date)
        closed_at = session_close(trading_date)
        if opened_at <= as_et <= closed_at:
            return as_et

        as_utc = parsed_timestamp.replace(tzinfo=UTC).astimezone(ET)
        if opened_at <= as_utc <= closed_at:
            return as_utc

        return as_et

    @staticmethod
    def _calculate_completeness_ratio(
        *,
        trading_date: date,
        first_captured_at: datetime | None,
        last_captured_at: datetime | None,
    ) -> float:
        if first_captured_at is None or last_captured_at is None:
            return 0.0

        opened_at = session_open(trading_date)
        closed_at = session_close(trading_date)
        normalized_first = HistoricalDataService._normalize_timestamp(first_captured_at)
        normalized_last = HistoricalDataService._normalize_timestamp(last_captured_at)
        active_start = max(normalized_first, opened_at)
        active_end = min(normalized_last, closed_at)
        if active_end <= active_start:
            return 0.0

        captured_span = (active_end - active_start).total_seconds()
        session_span = (closed_at - opened_at).total_seconds()
        return max(0.0, min(1.0, captured_span / session_span))

    @staticmethod
    def _determine_session_status(
        *,
        trading_date: date,
        last_captured_at: datetime | None,
    ) -> str:
        if last_captured_at is None:
            return "in_progress"

        last_time = HistoricalDataService._normalize_timestamp(last_captured_at)
        if last_time >= session_close(trading_date) - REPLAY_COMPLETE_MARGIN:
            return "complete"
        return "in_progress"

    @staticmethod
    def _serialize_options_payload(options_df: pd.DataFrame) -> list[dict[str, Any]]:
        if options_df.empty:
            return []

        serializable = options_df.copy()
        for column in serializable.columns:
            if pd.api.types.is_datetime64_any_dtype(serializable[column]):
                serializable[column] = serializable[column].astype(str)
            elif serializable[column].dtype == object:
                serializable[column] = serializable[column].map(
                    lambda value: value.isoformat() if hasattr(value, "isoformat") else value
                )

        return serializable.astype(object).where(serializable.notna(), None).to_dict(orient="records")

    @staticmethod
    def _build_iv_surface_points(
        *,
        raw_snapshot_id: int,
        provider: str,
        symbol: str,
        captured_at: datetime,
        spot_price: float,
        options_df: pd.DataFrame,
    ) -> list[IVSurfacePointRecord]:
        if options_df.empty or "strike" not in options_df.columns or spot_price <= 0:
            return []

        rows: list[IVSurfacePointRecord] = []
        for _, option_row in options_df.iterrows():
            option_type = str(option_row.get("type", "")).lower()
            if option_type not in {"call", "put"}:
                continue

            strike = float(option_row.get("strike", 0.0) or 0.0)
            mid_price = optional_market_number(option_row.get("mid"))
            if mid_price is None or mid_price <= 0:
                continue
            # Without a buyer the quote is only an asking price and says nothing about volatility.
            if optional_market_number(option_row.get("bid")) == 0:
                continue
            implied_vol = option_row.get("implied_vol")
            if implied_vol is None or pd.isna(implied_vol):
                continue

            rows.append(
                IVSurfacePointRecord(
                    raw_snapshot_id=raw_snapshot_id,
                    provider=provider,
                    symbol=symbol,
                    captured_at=captured_at,
                    strike=strike,
                    option_type=option_type,
                    iv=float(implied_vol),
                    mid_price=mid_price,
                    moneyness=float((strike - spot_price) / spot_price),
                )
            )
        return rows

    @staticmethod
    def _build_skew_points(
        iv_rows: Iterable[IVSurfacePointRecord], *, spot_price: float
    ) -> list[dict[str, float]]:
        grouped: dict[float, dict[str, float]] = {}
        for row in iv_rows:
            bucket = grouped.setdefault(
                row.strike, {"moneyness": (row.strike - spot_price) / spot_price}
            )
            bucket[f"{row.option_type}_iv"] = row.iv

        skew_points: list[dict[str, float]] = []
        for strike, values in sorted(grouped.items()):
            call_iv = float(values.get("call_iv", 0.0))
            put_iv = float(values.get("put_iv", 0.0))
            if call_iv == 0.0 and put_iv == 0.0:
                continue
            skew_points.append(
                {
                    "strike": float(strike),
                    "call_iv": call_iv,
                    "put_iv": put_iv,
                    "skew": float(put_iv - call_iv),
                    "moneyness": float(values.get("moneyness", 0.0)),
                }
            )
        return skew_points

    @classmethod
    def _records_to_snapshots(
        cls,
        records: list[GEXSnapshotRecord],
        *,
        interval: str,
        include_strikes: bool = True,
    ) -> list[GEXSnapshot]:
        if not records:
            return []

        rule = cls._get_resample_rule(interval)
        if rule is None:
            return [
                cls._record_to_snapshot(record, include_strikes=include_strikes)
                for record in records
            ]

        frame = pd.DataFrame(
            [
                {
                    "captured_at": cls._normalize_timestamp(
                        (record.metrics or {}).get("feature_available_at") or record.captured_at
                    ),
                    "snapshot_id": record.id,
                    "spot_price": record.spot_price,
                    "total_call_gex": record.total_call_gex,
                    "total_put_gex": record.total_put_gex,
                    "net_gex": record.net_gex,
                    "zero_gamma_level": record.zero_gamma_level,
                    "dominant_strike": record.dominant_strike,
                }
                for record in records
            ]
        )
        frame["captured_at"] = pd.to_datetime(frame["captured_at"], utc=True).dt.tz_convert(ET)
        frame = frame.set_index("captured_at").sort_index()
        aggregated = (
            frame.resample(rule, label="right", closed="left")
            .agg(
                {
                    "snapshot_id": "last",
                    "spot_price": "last",
                    "total_call_gex": "last",
                    "total_put_gex": "last",
                    "net_gex": "last",
                    "zero_gamma_level": "last",
                    "dominant_strike": "last",
                }
            )
            .dropna(subset=["snapshot_id"])
        )
        aggregated = aggregated.loc[: datetime.now(ET)]

        record_by_id = {record.id: record for record in records}
        snapshots: list[GEXSnapshot] = []
        for timestamp, row in aggregated.iterrows():
            source_record = record_by_id[int(row["snapshot_id"])]
            snapshots.append(
                GEXSnapshot(
                    timestamp=timestamp.to_pydatetime(),
                    spot_price=float(row["spot_price"]),
                    total_call_gex=float(row["total_call_gex"]),
                    total_put_gex=float(row["total_put_gex"]),
                    net_gex=float(row["net_gex"]),
                    zero_gamma_level=float(row["zero_gamma_level"]),
                    gex_by_strike={
                        float(point.strike): float(point.gex_value)
                        for point in source_record.strike_points
                    }
                    if include_strikes
                    else {},
                    dominant_strike=float(row["dominant_strike"]),
                    metrics=dict(source_record.metrics or {}),
                )
            )
        return snapshots

    @staticmethod
    def _record_to_snapshot(
        record: GEXSnapshotRecord, *, include_strikes: bool = True
    ) -> GEXSnapshot:
        return GEXSnapshot(
            timestamp=HistoricalDataService._normalize_timestamp(record.captured_at),
            spot_price=record.spot_price,
            total_call_gex=record.total_call_gex,
            total_put_gex=record.total_put_gex,
            net_gex=record.net_gex,
            zero_gamma_level=record.zero_gamma_level,
            gex_by_strike={
                float(point.strike): float(point.gex_value) for point in record.strike_points
            }
            if include_strikes
            else {},
            dominant_strike=record.dominant_strike,
            metrics=dict(record.metrics or {}),
        )

    @staticmethod
    def _get_resample_rule(interval: str) -> str | None:
        return INTERVAL_RULES.get(interval, INTERVAL_RULES["1m"])

    @staticmethod
    def _days_for_period(period: str) -> int:
        normalized = period.strip().lower()
        if normalized.isdigit():
            return max(1, int(normalized))
        return PERIOD_TO_DAYS.get(normalized, 30)
