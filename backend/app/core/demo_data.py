"""Shared demo data service for reviewer-safe synthetic sessions."""

from __future__ import annotations

import hashlib
from collections.abc import Iterable
from dataclasses import dataclass
from datetime import UTC, date, datetime, time, timedelta
from functools import lru_cache
from time import time as unix_time
from zoneinfo import ZoneInfo

import numpy as np
import pandas as pd

from app.core.advanced_analytics import enrich_snapshot_with_advanced_analytics
from app.core.analytics import VolatilityAnalyzer
from app.core.charm_vanna_calculator import CharmVannaCalculator
from app.core.constants import (
    CONTRACT_MULTIPLIER,
    LONG_GAMMA_THRESHOLD,
    SHORT_GAMMA_THRESHOLD,
)
from app.core.data_acquisition import (
    get_current_trading_date,
    is_market_open,
    minutes_to_close,
)
from app.core.dealer_map import Book
from app.core.flow_pace import VolumeDay
from app.core.gex_calculator import ONE_PERCENT_MOVE, GEXCalculator
from app.core.greeks import BlackScholesGreeks
from app.core.market_calendar import (
    is_trading_day,
    previous_trading_day,
    session_close,
    session_open,
)
from app.core.provenance import data_provenance
from app.core.technical_indicators import TechnicalIndicatorEngine
from app.models.schemas import AdvancedAnalytics, CharmVannaSnapshot, GEXSnapshot

ET = ZoneInfo("America/New_York")
SESSION_START = time(9, 30)
SESSION_MINUTES = 390
WEBSOCKET_BUCKET_SECONDS = 5
# Strikes that trade together in the demo, so a burst of volume hits some strikes and not others.
VOLUME_GROUPS = 4
# How much of the demo's trading is set off by earlier trades, and how fast that is forgotten.
DEMO_ECHO = 0.7
DEMO_HALF_LIFE_MINUTES = 2

DEFAULT_SYMBOL_PRICES = {
    "SPX": 5900.0,
    "SPY": 590.0,
    "QQQ": 505.0,
    "IWM": 225.0,
}

SYMBOL_STRIKE_STEPS = {
    "SPX": 5.0,
    "SPY": 1.0,
    "QQQ": 1.0,
    "IWM": 1.0,
}

PERIOD_TO_DAYS = {
    "1d": 1,
    "5d": 5,
    "1mo": 30,
    "3mo": 90,
    "6mo": 180,
    "1y": 365,
}

RESAMPLE_RULES = {
    "1m": "1min",
    "5m": "5min",
    "15m": "15min",
    "1h": "1h",
    "1d": "1D",
    "1wk": "W-MON",
}


@dataclass(frozen=True)
class DemoSession:
    """Synthetic market session for a single symbol and trading date."""

    symbol: str
    trading_date: date
    price_data: pd.DataFrame
    gex_data: pd.DataFrame
    strike_step: float


class DemoDataService:
    """Generate deterministic, coherent demo data across app surfaces."""

    def __init__(self) -> None:
        self._gex_calculator = GEXCalculator()
        self._charm_vanna = CharmVannaCalculator()
        self._playing: dict[tuple[str, str], tuple[int, GEXSnapshot, GEXSnapshot]] = {}

    def now_playing(
        self,
        captures: list[GEXSnapshot],
        *,
        symbol: str,
        provider: str,
    ) -> GEXSnapshot:
        """Return the saved capture the demo is at, which is the same one for every page that asks.

        The demo starts halfway through the day, so the charts have something to show. It moves to
        the next capture every few seconds, in the order they were saved, and goes back to halfway
        after the last one. The activity model needs that order to build up.
        """
        key = (provider, symbol)
        tick = int(unix_time()) // WEBSOCKET_BUCKET_SECONDS
        kept = self._playing.get(key)
        # The history may have been read again since, so the same capture can be a new object.
        still_there = kept is not None and any(
            (capture.timestamp, capture.spot_price) == (kept[1].timestamp, kept[1].spot_price)
            for capture in captures
        )
        if kept is None or kept[0] != tick or not still_there:
            halfway = captures[len(captures) // 2]
            capture = halfway
            if kept is not None:
                shown = kept[1].timestamp.timestamp()
                later = (c for c in captures if c.timestamp.timestamp() > shown)
                capture = next(later, halfway)
            complete = self.ensure_snapshot_advanced_analytics(
                snapshot=capture.model_copy(deep=True), symbol=symbol, provider=provider
            )
            kept = self._playing[key] = (tick, capture, complete)
        return kept[2].model_copy(deep=True)

    def get_current_snapshot(
        self,
        symbol: str = "SPX",
        now: datetime | None = None,
        anchor_snapshot: GEXSnapshot | None = None,
        provider: str = "demo",
    ) -> GEXSnapshot:
        """Return the synthetic snapshot for this minute, or the last one while the market is closed."""
        normalized_now = self._normalize_now(now)
        trading_date = get_current_trading_date(normalized_now)
        session = self._resolve_session(symbol, trading_date, anchor_snapshot=anchor_snapshot)
        bucket_index = int(normalized_now.timestamp()) // WEBSOCKET_BUCKET_SECONDS
        # The same row the history ends with, so the price on screen is the end of its line.
        row_index = self._session_row_index(
            pd.Timestamp(self._latest_minute(trading_date, normalized_now))
        )
        snapshot = self._snapshot_from_session_row(
            session=session,
            row_index=row_index,
            timestamp=normalized_now,
            bucket_index=bucket_index,
            anchor_snapshot=anchor_snapshot,
        )
        return self._enrich_demo_snapshot(
            snapshot=snapshot,
            session=session,
            row_index=row_index,
            timestamp=normalized_now,
            provider=provider,
        )

    def get_time_series(
        self,
        symbol: str,
        start_date: date,
        end_date: date,
        interval: str = "1min",
        anchor_snapshot: GEXSnapshot | None = None,
        now: datetime | None = None,
    ) -> tuple[pd.DataFrame, pd.DataFrame]:
        """Return aligned price and GEX data across the requested date range.

        Nothing is later than the current time. A range without a session that has opened gets the
        last session before it, under that session's own date.
        """
        normalized_now = self._normalize_now(now)
        last_opened = get_current_trading_date(normalized_now)
        trading_dates = list(self._iter_trading_dates(start_date, min(end_date, last_opened)))
        if not trading_dates:
            trading_dates = [min(last_opened, previous_trading_day(start_date))]

        price_frames, gex_frames = [], []
        for trading_date in trading_dates:
            session = self._resolve_session(symbol, trading_date, anchor_snapshot=anchor_snapshot)
            end = self._latest_minute(trading_date, normalized_now)
            price_frames.append(session.price_data.loc[:end])
            gex_frames.append(session.gex_data.loc[:end])

        price_data = pd.concat(price_frames).sort_index()
        gex_data = pd.concat(gex_frames).sort_index()

        if interval in {"1min", "1m"}:
            return price_data, gex_data

        rule = RESAMPLE_RULES.get(interval)
        if not rule:
            return price_data, gex_data

        return self._resample_time_series(price_data, gex_data, rule)

    def get_historical_snapshots(
        self,
        symbol: str,
        start_date: date,
        end_date: date,
        interval: str,
        anchor_snapshot: GEXSnapshot | None = None,
        now: datetime | None = None,
    ) -> list[GEXSnapshot]:
        """Build historical snapshots for charts and replay views."""
        _, gex_data = self.get_time_series(
            symbol,
            start_date,
            end_date,
            interval,
            anchor_snapshot=anchor_snapshot,
            now=now,
        )

        snapshots: list[GEXSnapshot] = []
        for row_index, (timestamp, row) in enumerate(gex_data.iterrows()):
            session = self._resolve_session(
                symbol,
                timestamp.astimezone(ET).date(),
                anchor_snapshot=anchor_snapshot,
            )
            intraday_index = self._session_row_index(timestamp)
            snapshots.append(
                self._snapshot_from_session_row(
                    session=session,
                    row_index=intraday_index,
                    timestamp=timestamp.to_pydatetime(),
                    bucket_index=row_index,
                    override_row=row,
                    anchor_snapshot=anchor_snapshot,
                )
            )
        return snapshots

    def get_summary_statistics(
        self,
        symbol: str,
        start_date: date,
        end_date: date,
        anchor_snapshot: GEXSnapshot | None = None,
    ):
        """Compute summary statistics from the coherent demo GEX history."""
        _, gex_data = self.get_time_series(
            symbol,
            start_date,
            end_date,
            anchor_snapshot=anchor_snapshot,
        )
        return VolatilityAnalyzer.compute_summary_statistics(gex_data)

    def get_iv_surface(
        self,
        symbol: str,
        now: datetime | None = None,
        anchor_snapshot: GEXSnapshot | None = None,
    ) -> dict:
        """Generate a deterministic IV surface and skew from the active demo session."""
        snapshot = self.get_current_snapshot(
            symbol=symbol,
            now=now,
            anchor_snapshot=anchor_snapshot,
        )
        spot = snapshot.spot_price
        strikes = sorted(snapshot.gex_by_strike.keys())
        regime_shift = 0.03 if snapshot.net_gex < SHORT_GAMMA_THRESHOLD else 0.0
        now_dt = self._normalize_now(now)
        bucket_index = int(now_dt.timestamp()) // WEBSOCKET_BUCKET_SECONDS

        surface = []
        skew = []
        for index, strike in enumerate(strikes):
            moneyness = (strike - spot) / spot
            base_iv = 0.16 + abs(moneyness) * 1.8 + regime_shift
            call_iv = max(0.08, base_iv + 0.01 * np.sin(index + bucket_index / 11))
            put_iv = max(0.09, base_iv + 0.03 + 0.012 * np.cos(index + bucket_index / 13))

            call_intrinsic = max(spot - strike, 0.0)
            put_intrinsic = max(strike - spot, 0.0)
            time_value = max(0.25, abs(moneyness) * spot * 0.18)

            surface.append(
                {
                    "strike": float(strike),
                    "type": "call",
                    "iv": float(round(call_iv, 4)),
                    "mid_price": float(round(call_intrinsic + time_value, 4)),
                    "moneyness": float(round(moneyness, 6)),
                }
            )
            surface.append(
                {
                    "strike": float(strike),
                    "type": "put",
                    "iv": float(round(put_iv, 4)),
                    "mid_price": float(round(put_intrinsic + time_value * 1.05, 4)),
                    "moneyness": float(round(moneyness, 6)),
                }
            )
            skew.append(
                {
                    "strike": float(strike),
                    "call_iv": float(round(call_iv, 4)),
                    "put_iv": float(round(put_iv, 4)),
                    "skew": float(round(put_iv - call_iv, 4)),
                    "moneyness": float(round(moneyness, 6)),
                }
            )

        coverage = pd.DataFrame(index=pd.DatetimeIndex([snapshot.timestamp] * len(surface)))
        return {
            "symbol": symbol,
            "spot_price": spot,
            "surface": surface,
            "skew": skew,
            "count": len(surface),
            "provenance": data_provenance(
                coverage, provider="demo", symbol=symbol, synthetic=True,
            ).model_dump(mode="json"),
        }

    def get_technical_indicators(
        self,
        symbol: str,
        period: str,
        interval: str,
        indicators: list[str],
        now: datetime | None = None,
        anchor_snapshot: GEXSnapshot | None = None,
    ) -> dict:
        """Generate deterministic indicator overlays from the same demo price series."""
        normalized_now = self._normalize_now(now)
        end_date = normalized_now.date()
        start_date = end_date - timedelta(days=PERIOD_TO_DAYS.get(period, 30) - 1)
        price_data, _ = self.get_time_series(
            symbol,
            start_date,
            end_date,
            interval,
            anchor_snapshot=anchor_snapshot,
            now=now,
        )
        indicator_list = [indicator.strip().upper() for indicator in indicators if indicator.strip()]
        if not indicator_list:
            indicator_list = ["ATR", "RSI", "BBANDS"]

        if len(price_data) >= 5:
            indicator_df = TechnicalIndicatorEngine.compute_indicators(
                price_data,
                indicators=indicator_list,
            )
        else:
            indicator_df = price_data.copy()
            for column in ("atr", "rsi", "bb_upper", "bb_mid", "bb_lower"):
                indicator_df[column] = np.nan

        data = []
        for idx, row in indicator_df.iterrows():
            data.append(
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
            "symbol": symbol,
            "period": period,
            "indicators": indicator_list,
            "data": data,
            "count": len(data),
            "provenance": data_provenance(
                price_data, provider="demo", symbol=symbol, synthetic=True,
            ).model_dump(mode="json"),
        }

    def get_ws_update(
        self,
        symbol: str = "SPX",
        now: datetime | None = None,
        anchor_snapshot: GEXSnapshot | None = None,
        provider: str = "demo",
    ) -> dict:
        """Build the lightweight WebSocket update payload for demo mode."""
        snapshot = self.get_current_snapshot(
            symbol=symbol,
            now=now,
            anchor_snapshot=anchor_snapshot,
            provider=provider,
        )
        regime, _, _ = self._gex_calculator.determine_regime(snapshot.net_gex)
        payload = {
            "net_gex": snapshot.net_gex,
            "net_gex_billions": snapshot.net_gex / 1e9,
            "zero_gamma_level": snapshot.zero_gamma_level,
            "spot_price": snapshot.spot_price,
            "regime": regime,
            "timestamp": snapshot.timestamp.isoformat(),
            "is_mock": True,
            "is_demo": True,
            "is_stale": False,
        }
        if snapshot.advanced_analytics is not None:
            payload["advanced_analytics"] = snapshot.advanced_analytics.model_dump()
        return payload

    def get_volume_day(self, symbol: str, moment: datetime) -> VolumeDay:
        """Return the made-up trades of this day, minute by minute up to a moment."""
        moment = moment.astimezone(ET)
        session = self._get_session(symbol.upper(), moment.date())
        every_minute = 60 // WEBSOCKET_BUCKET_SECONDS
        traded = self._traded_volume(session.symbol, session.trading_date)[:, :, ::every_minute]
        day = VolumeDay()
        for minute, spot in enumerate(session.gex_data["spot_price"]):
            time = session_open(session.trading_date) + timedelta(minutes=minute)
            if time > moment:
                break
            center = round(spot / session.strike_step)
            trades: dict[tuple[float, str], float] = {}
            if minute:
                counts = traded[:, :, minute] - traded[:, :, minute - 1]
                for side, groups in zip(("call", "put"), counts, strict=True):
                    for level in range(center - VOLUME_GROUPS, center + VOLUME_GROUPS):
                        # Each group trades at two strikes, and mostly at the one near the price.
                        share = 0.7 if abs(level - center) < VOLUME_GROUPS / 2 else 0.3
                        trades[level * session.strike_step, side] = groups[level % VOLUME_GROUPS] * share
            day.times.append(time)
            day.spots.append(float(spot))
            day.trades.append(trades)
        return day

    def get_book(self, snapshot: GEXSnapshot, calculator: GEXCalculator) -> Book:
        """Return open positions that add up to this snapshot, for one saved without its chain.

        The snapshot only knows GEX by strike. Dividing it by the gamma of one contract gives the
        contracts behind it. A made-up session lists few strikes, so quiet ones are added further out.
        """
        spot = snapshot.spot_price
        moment = snapshot.timestamp.astimezone(ET)
        expires = session_close(moment.date())
        moment = min(moment, expires - timedelta(minutes=1))
        listed = np.array(sorted(snapshot.gex_by_strike), dtype=np.float64)
        values = np.array([snapshot.gex_by_strike[strike] for strike in listed])
        step = float(np.median(np.diff(listed))) if len(listed) > 1 else spot / 1000
        listed_only = np.arange(spot * 0.98 // step, spot * 1.02 // step + 1) * step
        far = listed_only[(listed_only < listed.min()) | (listed_only > listed.max())]
        strikes = np.concatenate([listed, far])
        volatility = 0.13 + 1.5 * np.abs(strikes / spot - 1)
        years = np.full(len(strikes), (expires - moment).total_seconds() / (365.25 * 24 * 3600))
        dollars = (
            BlackScholesGreeks.gamma(
                np.full(len(strikes), spot),
                strikes,
                years,
                calculator.risk_free_rate,
                volatility,
                q=calculator.dividend_yield,
            )
            * CONTRACT_MULTIPLIER
            * spot**2
            * ONE_PERCENT_MOVE
        )
        # A strike the price can no longer reach has next to no gamma, which would ask for millions.
        contracts = np.zeros(len(strikes))
        reachable = dollars > dollars.max() * 0.05
        known = reachable & (np.arange(len(strikes)) < len(listed))
        contracts[known] = values[known[: len(listed)]] / dollars[known]
        usual = float(np.median(np.abs(contracts[known]))) if known.any() else 1000.0
        added = np.arange(len(strikes)) >= len(listed)
        round_number = np.isclose(strikes % (step * 5), 0)
        contracts[added] = (usual * np.where(round_number, 1.5, 0.4) * np.sign(strikes - spot))[added]
        missing = snapshot.net_gex - float(contracts @ dollars)
        side = (strikes > spot) if missing > 0 else (strikes < spot)
        weight = np.where(side, dollars, 0.0)
        if weight.sum() > 0:
            contracts += missing * weight / float(weight @ dollars)
        return Book(
            strikes=strikes,
            contracts=contracts,
            types=np.where(contracts > 0, "call", "put"),
            volatility=volatility,
            expires=np.full(len(strikes), expires.timestamp()),
        )

    def ensure_snapshot_advanced_analytics(
        self,
        *,
        snapshot: GEXSnapshot,
        symbol: str,
        provider: str = "demo",
    ) -> GEXSnapshot:
        """Backfill demo analytics onto replay snapshots that predate the analytics fields."""
        advanced = (
            snapshot.advanced_analytics.model_copy(deep=True)
            if snapshot.advanced_analytics is not None
            else AdvancedAnalytics()
        )
        needs_charm_vanna = advanced.charm_vanna is None
        needs_hawkes = advanced.hawkes is None or advanced.smoothed_net_gex is None

        if not needs_charm_vanna and not needs_hawkes:
            return snapshot

        # Analytics computed here derive from the synthetic demo chain, not the captured chain.
        snapshot.metrics["advanced_analytics_synthetic"] = True

        normalized_timestamp = self._normalize_now(snapshot.timestamp)
        session = self._resolve_session(
            symbol,
            get_current_trading_date(normalized_timestamp),
            anchor_snapshot=snapshot,
        )
        row_index = self._session_row_index(pd.Timestamp(normalized_timestamp))
        options_df = self._build_demo_options_chain(
            session=session,
            row_index=row_index,
            timestamp=normalized_timestamp,
        )

        if needs_charm_vanna:
            expiry_timestamps = pd.to_datetime(options_df["expiration"], utc=True)
            expiry_ts = pd.Series(expiry_timestamps).dt.tz_convert(normalized_timestamp.tzinfo or ET)
            time_to_expiry = np.maximum(
                (expiry_ts - normalized_timestamp).dt.total_seconds().to_numpy()
                / (365.25 * 24 * 3600),
                0.0,
            )
            cv_result = self._charm_vanna.calculate_all(
                options_df=options_df,
                spot_price=snapshot.spot_price,
                time_to_expiration=time_to_expiry,
            )
            advanced.charm_vanna = CharmVannaSnapshot(
                charm_flow=cv_result["charm_flow"],
                vanna_flow=cv_result["vanna_flow"],
                net_hidden_flow=cv_result["net_hidden_flow"],
                charm_by_strike=cv_result["charm_by_strike"],
                vanna_by_strike=cv_result["vanna_by_strike"],
            )

        snapshot.advanced_analytics = advanced

        if needs_hawkes:
            return enrich_snapshot_with_advanced_analytics(
                snapshot,
                options_df=options_df,
                symbol=symbol,
                provider=f"demo:{provider}",
                timestamp_seconds=normalized_timestamp.timestamp(),
            )

        return snapshot

    def _enrich_demo_snapshot(
        self,
        *,
        snapshot: GEXSnapshot,
        session: DemoSession,
        row_index: int,
        timestamp: datetime,
        provider: str,
    ) -> GEXSnapshot:
        """Attach deterministic advanced analytics to synthetic demo snapshots."""
        options_df = self._build_demo_options_chain(
            session=session,
            row_index=row_index,
            timestamp=timestamp,
        )

        expiry_timestamps = pd.to_datetime(options_df["expiration"], utc=True)
        expiry_ts = pd.Series(expiry_timestamps).dt.tz_convert(timestamp.tzinfo or ET)
        time_to_expiry = np.maximum(
            (expiry_ts - timestamp).dt.total_seconds().to_numpy() / (365.25 * 24 * 3600),
            0.0,
        )

        cv_result = self._charm_vanna.calculate_all(
            options_df=options_df,
            spot_price=snapshot.spot_price,
            time_to_expiration=time_to_expiry,
        )
        snapshot.advanced_analytics = AdvancedAnalytics(
            charm_vanna=CharmVannaSnapshot(
                charm_flow=cv_result["charm_flow"],
                vanna_flow=cv_result["vanna_flow"],
                net_hidden_flow=cv_result["net_hidden_flow"],
                charm_by_strike=cv_result["charm_by_strike"],
                vanna_by_strike=cv_result["vanna_by_strike"],
            )
        )

        return enrich_snapshot_with_advanced_analytics(
            snapshot,
            options_df=options_df,
            symbol=session.symbol,
            provider=f"demo:{provider}",
            timestamp_seconds=timestamp.timestamp(),
        )

    def _build_demo_options_chain(
        self,
        *,
        session: DemoSession,
        row_index: int,
        timestamp: datetime,
    ) -> pd.DataFrame:
        """Create a deterministic synthetic options chain for demo analytics engines."""
        row = session.gex_data.iloc[row_index]
        spot = float(row["spot_price"])
        strike_step = session.strike_step
        center = round(spot / strike_step) * strike_step
        offsets = np.arange(-8, 9, dtype=float)
        expiration = session_close(session.trading_date).astimezone(UTC)
        traded = self._traded_volume(session.symbol, session.trading_date)
        opened = datetime.combine(session.trading_date, SESSION_START, tzinfo=ET)
        step = int((timestamp - opened).total_seconds() // WEBSOCKET_BUCKET_SECONDS)
        call_traded, put_traded = traded[:, :, min(max(step, 0), traded.shape[2] - 1)]

        records: list[dict[str, float | str]] = []
        for offset in offsets:
            strike = float(round(center + offset * strike_step, 4))
            moneyness = abs((strike - spot) / max(spot, 1.0))
            base_oi = max(60.0, 420.0 - abs(offset) * 22.0)
            group = round(strike / strike_step) % VOLUME_GROUPS
            base_volume = max(10.0, 40.0 - abs(offset) * 2.5)
            iv = max(0.08, 0.14 + moneyness * 3.8 + 0.01 * np.sin((row_index + offset) / 5.0))
            mid = max(0.1, spot * (0.004 + moneyness * 0.7))
            spread = max(0.05, mid * 0.08)

            call_oi = base_oi * (1.12 - min(0.24, max(0.0, offset) * 0.018))
            put_oi = base_oi * (1.12 - min(0.24, max(0.0, -offset) * 0.018))
            call_volume = base_volume * (1.0 + max(0.0, offset) * 0.05) + call_traded[group]
            put_volume = base_volume * (1.0 + max(0.0, -offset) * 0.05) + put_traded[group]

            records.append(
                {
                    "strike": strike,
                    "type": "call",
                    "open_interest": float(round(call_oi, 4)),
                    "volume": float(round(call_volume, 4)),
                    "implied_vol": float(round(iv, 6)),
                    "expiration": expiration.isoformat(),
                    "bid": float(round(max(0.01, mid - spread / 2.0), 4)),
                    "ask": float(round(mid + spread / 2.0, 4)),
                    "mid": float(round(mid, 4)),
                }
            )
            records.append(
                {
                    "strike": strike,
                    "type": "put",
                    "open_interest": float(round(put_oi, 4)),
                    "volume": float(round(put_volume, 4)),
                    "implied_vol": float(round(iv + 0.015, 6)),
                    "expiration": expiration.isoformat(),
                    "bid": float(round(max(0.01, mid - spread / 2.0), 4)),
                    "ask": float(round(mid + spread / 2.0, 4)),
                    "mid": float(round(mid, 4)),
                }
            )

        return pd.DataFrame.from_records(records)

    @staticmethod
    def _optional_rounded_anchor(value: float | None, *, digits: int = 4) -> float | None:
        """Convert snapshot metrics for anchoring; None stays None (no float(None))."""
        if value is None:
            return None
        return round(float(value), digits)

    def _resolve_session(
        self,
        symbol: str,
        trading_date: date,
        anchor_snapshot: GEXSnapshot | None = None,
    ) -> DemoSession:
        if anchor_snapshot is None:
            return self._get_session(symbol, trading_date)

        return self._get_anchored_session(
            symbol,
            trading_date,
            DemoDataService._optional_rounded_anchor(anchor_snapshot.spot_price),
            DemoDataService._optional_rounded_anchor(anchor_snapshot.net_gex),
            DemoDataService._optional_rounded_anchor(anchor_snapshot.zero_gamma_level),
            DemoDataService._optional_rounded_anchor(anchor_snapshot.total_call_gex),
            DemoDataService._optional_rounded_anchor(anchor_snapshot.total_put_gex),
        )

    @staticmethod
    @lru_cache(maxsize=256)
    def _get_anchored_session(
        symbol: str,
        trading_date: date,
        anchor_spot_price: float | None,
        anchor_net_gex: float | None,
        anchor_zero_gamma_level: float | None,
        anchor_total_call_gex: float | None,
        anchor_total_put_gex: float | None,
    ) -> DemoSession:
        base_session = DemoDataService._get_session(symbol, trading_date)

        price_data = base_session.price_data.copy()
        price_close_mean = float(price_data["close"].mean())
        eff_spot = anchor_spot_price if anchor_spot_price is not None else price_close_mean
        price_shift = eff_spot - price_close_mean
        for column in ("open", "high", "low", "close"):
            price_data[column] = price_data[column] + price_shift

        gex_data = base_session.gex_data.copy()
        gex_spot_mean = float(gex_data["spot_price"].mean())
        gex_data["spot_price"] = gex_data["spot_price"] + (eff_spot - gex_spot_mean)

        net_mean = float(gex_data["net_gex"].mean())
        eff_net = anchor_net_gex if anchor_net_gex is not None else net_mean
        # The base day is already bounded. Bounding it again after the shift would flatten a day
        # anchored to a large net GEX into one constant.
        gex_data["net_gex"] = gex_data["net_gex"] + (eff_net - net_mean)

        # Keep each minute's shape, sized so the day's average matches the anchored side.
        smaller_side = np.minimum(
            base_session.gex_data["total_call_gex"], -base_session.gex_data["total_put_gex"]
        )
        positive_net = gex_data["net_gex"].clip(lower=0.0)
        negative_net = gex_data["net_gex"].clip(upper=0.0)
        if anchor_total_call_gex is not None:
            target_side = abs(anchor_total_call_gex) - float(positive_net.mean())
        elif anchor_total_put_gex is not None:
            target_side = abs(anchor_total_put_gex) + float(negative_net.mean())
        else:
            target_side = -1.0
        # Without a reading to match, or with one that contradicts net GEX, keep both sides visible.
        if target_side < -0.5:
            target_side = max(float(smaller_side.mean()), abs(eff_net) * 0.05)
        target_side = max(target_side, 0.0)
        side = smaller_side * (target_side / float(smaller_side.mean()))
        gex_data["total_call_gex"] = side + positive_net
        gex_data["total_put_gex"] = negative_net - side

        zero_gamma_offset = (
            base_session.gex_data["zero_gamma_level"] - base_session.gex_data["spot_price"]
        )
        if anchor_zero_gamma_level is not None:
            target_offset = anchor_zero_gamma_level - eff_spot
            offset_shift = target_offset - float(zero_gamma_offset.mean())
        else:
            offset_shift = 0.0
        gex_data["zero_gamma_level"] = gex_data["spot_price"] + zero_gamma_offset + offset_shift

        return DemoSession(
            symbol=base_session.symbol,
            trading_date=base_session.trading_date,
            price_data=price_data,
            gex_data=gex_data,
            strike_step=base_session.strike_step,
        )

    def _snapshot_from_session_row(
        self,
        session: DemoSession,
        row_index: int,
        timestamp: datetime,
        bucket_index: int,
        override_row: pd.Series | None = None,
        anchor_snapshot: GEXSnapshot | None = None,
    ) -> GEXSnapshot:
        row = override_row if override_row is not None else session.gex_data.iloc[row_index]
        spot = float(row["spot_price"])
        net_gex = float(row["net_gex"])
        total_call_gex = float(row["total_call_gex"])
        total_put_gex = float(row["total_put_gex"])
        zero_gamma_level = float(row["zero_gamma_level"])
        gex_by_strike = self._build_strike_map(
            spot=spot,
            net_gex=net_gex,
            strike_step=session.strike_step,
            row_index=row_index,
        )
        dominant_strike = max(gex_by_strike, key=lambda strike: abs(gex_by_strike[strike]))
        regime_code = 1.0 if net_gex > LONG_GAMMA_THRESHOLD else -1.0 if net_gex < SHORT_GAMMA_THRESHOLD else 0.0
        zero_gamma_crossing_found, zero_gamma_relation = self._resolve_demo_zero_gamma_metadata(
            zero_gamma_level=zero_gamma_level,
            gex_by_strike=gex_by_strike,
            anchor_snapshot=anchor_snapshot,
        )

        return GEXSnapshot(
            timestamp=timestamp,
            spot_price=spot,
            total_call_gex=total_call_gex,
            total_put_gex=total_put_gex,
            net_gex=net_gex,
            zero_gamma_level=zero_gamma_level,
            gex_by_strike=gex_by_strike,
            dominant_strike=float(dominant_strike),
            metrics={
                "regime_code": regime_code,
                "minutes_to_close": minutes_to_close(timestamp),
                "gex_imbalance": abs(total_call_gex) / max(abs(total_put_gex), 1.0),
                "is_demo_data": 1.0,
                "is_synthetic_data": True,
                "is_replay_data": False,
                "demo_bucket": float(bucket_index),
                "zero_gamma_crossing_found": zero_gamma_crossing_found,
                "zero_gamma_relation": zero_gamma_relation,
            },
        )

    @staticmethod
    def _coerce_metric_bool(value: object) -> bool | None:
        if isinstance(value, bool):
            return value
        if isinstance(value, int | float) and np.isfinite(value):
            return bool(value)
        if isinstance(value, str):
            normalized = value.strip().lower()
            if normalized in {"true", "1", "yes", "on"}:
                return True
            if normalized in {"false", "0", "no", "off"}:
                return False
        return None

    def _resolve_demo_zero_gamma_metadata(
        self,
        *,
        zero_gamma_level: float,
        gex_by_strike: dict[float, float],
        anchor_snapshot: GEXSnapshot | None,
    ) -> tuple[bool, str]:
        """Infer or preserve zero-gamma relation semantics for demo snapshots."""
        if anchor_snapshot is not None:
            anchor_crossing = self._coerce_metric_bool(
                anchor_snapshot.metrics.get("zero_gamma_crossing_found")
            )
            anchor_relation = anchor_snapshot.metrics.get("zero_gamma_relation")
            if anchor_crossing is False and anchor_relation in {"above_range", "below_range"}:
                return False, anchor_relation

        if not gex_by_strike:
            return True, "in_range"

        strikes = sorted(gex_by_strike.keys())
        min_strike = strikes[0]
        max_strike = strikes[-1]

        if zero_gamma_level < min_strike:
            return False, "below_range"
        if zero_gamma_level > max_strike:
            return False, "above_range"

        return True, "in_range"

    def _build_strike_map(
        self,
        spot: float,
        net_gex: float,
        strike_step: float,
        row_index: int,
    ) -> dict[float, float]:
        center = round(spot / strike_step) * strike_step
        offsets = np.arange(-8, 9, dtype=float)
        gaussian = np.exp(-0.18 * np.square(offsets))
        wave = np.cos((offsets + row_index / 9) / 1.7)
        raw = gaussian * wave
        scale = max(abs(net_gex) * 1.3, 3.5e8)
        values = raw / max(np.sum(np.abs(raw)), 1e-6) * scale

        strike_map = {}
        for offset, value in zip(offsets, values):
            strike = round(center + offset * strike_step, 4)
            strike_map[float(strike)] = float(value)
        return strike_map

    @staticmethod
    def _resample_time_series(
        price_data: pd.DataFrame,
        gex_data: pd.DataFrame,
        rule: str,
    ) -> tuple[pd.DataFrame, pd.DataFrame]:
        price_resampled = (
            price_data.resample(rule, closed="left", label="left")
            .agg(
                {
                    "open": "first",
                    "high": "max",
                    "low": "min",
                    "close": "last",
                    "volume": "sum",
                }
            )
            .dropna()
        )

        gex_resampled = (
            gex_data.resample(rule, closed="left", label="left")
            .agg(
                {
                    "spot_price": "last",
                    "net_gex": "last",
                    "total_call_gex": "last",
                    "total_put_gex": "last",
                    "zero_gamma_level": "last",
                }
            )
            .dropna()
        )
        return price_resampled, gex_resampled

    @staticmethod
    def _session_row_index(timestamp: pd.Timestamp) -> int:
        localized = timestamp.tz_convert(ET) if timestamp.tzinfo else timestamp.tz_localize(ET)
        session_open = datetime.combine(localized.date(), SESSION_START, tzinfo=ET)
        delta_minutes = int((localized.to_pydatetime() - session_open).total_seconds() // 60)
        return max(0, min(SESSION_MINUTES - 1, delta_minutes))

    @staticmethod
    def _iter_trading_dates(start_date: date, end_date: date) -> Iterable[date]:
        current = start_date
        while current <= end_date:
            if is_trading_day(current):
                yield current
            current += timedelta(days=1)

    @staticmethod
    def _latest_minute(trading_date: date, now: datetime) -> datetime:
        """Return now, or the session's last minute when it has closed."""
        return min(now, session_close(trading_date) - timedelta(minutes=1))

    @staticmethod
    def _normalize_now(now: datetime | None) -> datetime:
        if now is None:
            return DemoDataService._demo_clock(datetime.now(ET))
        if now.tzinfo is None:
            return now.replace(tzinfo=UTC).astimezone(ET)
        return now.astimezone(ET)

    @staticmethod
    def _demo_clock(now: datetime) -> datetime:
        """Return the time the made-up session is at.

        It follows the real one while the market is open. Most people try the demo when it is
        closed, and a session that is over has nothing left to show, so then it plays the second
        half of the last one, a minute every few seconds.
        """
        if is_market_open(now):
            return now
        day = get_current_trading_date(now)
        half = (session_close(day) - session_open(day)) / 2
        step = int(now.timestamp()) // WEBSOCKET_BUCKET_SECONDS
        return session_open(day) + half + timedelta(minutes=step % (half // timedelta(minutes=1)))

    @staticmethod
    def _seed_for(symbol: str, trading_date: date) -> int:
        digest = hashlib.sha256(f"{symbol}:{trading_date.isoformat()}".encode()).hexdigest()
        return int(digest[:16], 16) % (2**32)

    @staticmethod
    @lru_cache(maxsize=16)
    def _traded_volume(symbol: str, trading_date: date) -> np.ndarray:
        """Contracts traded since the open, by side (calls, puts), strike group and time step.

        Volume arrives in bursts that set off more trades and then fade, and it leans to calls and
        then to puts, like a real day. Volume that grew evenly would show the activity model nothing.
        """
        steps = SESSION_MINUTES * 60 // WEBSOCKET_BUCKET_SECONDS
        rng = np.random.default_rng(DemoDataService._seed_for(symbol, trading_date) + 1)
        shape = (2, VOLUME_GROUPS, steps)
        bursts = rng.exponential(90.0, shape) * (rng.random(shape) < 0.35)
        minutes = np.arange(steps) * WEBSOCKET_BUCKET_SECONDS / 60
        lean = 0.3 * np.sin(minutes / 9 + rng.uniform(0, 2 * np.pi))
        pace = np.empty((2, SESSION_MINUTES))
        recent = np.ones(2)
        keep = 0.5 ** (1 / DEMO_HALF_LIFE_MINUTES)
        for minute in range(SESSION_MINUTES):
            pace[:, minute] = (1 - DEMO_ECHO + DEMO_ECHO * recent) * rng.gamma(2.0, 0.5, 2)
            recent = keep * recent + (1 - keep) * pace[:, minute]
        pace = np.repeat(pace, steps // SESSION_MINUTES, axis=1)
        return np.cumsum(bursts * (pace * np.stack([1 + lean, 1 - lean]))[:, None, :], axis=2)

    @staticmethod
    def _base_price_for(symbol: str) -> float:
        return DEFAULT_SYMBOL_PRICES.get(symbol.upper(), 250.0)

    @staticmethod
    def _strike_step_for(symbol: str) -> float:
        return SYMBOL_STRIKE_STEPS.get(symbol.upper(), 1.0)

    @staticmethod
    @lru_cache(maxsize=128)
    def _get_session(symbol: str, trading_date: date) -> DemoSession:
        symbol = symbol.upper()
        seed = DemoDataService._seed_for(symbol, trading_date)
        rng = np.random.default_rng(seed)
        base_price = DemoDataService._base_price_for(symbol)
        strike_step = DemoDataService._strike_step_for(symbol)

        session_open = datetime.combine(trading_date, SESSION_START, tzinfo=ET)
        index = pd.date_range(session_open, periods=SESSION_MINUTES, freq="1min", tz=ET)
        minutes = np.arange(SESSION_MINUTES)

        trend = np.linspace(0.0, rng.normal(0.0, base_price * 0.01), SESSION_MINUTES)
        intraday_wave = np.sin(np.linspace(0.0, 2.7 * np.pi, SESSION_MINUTES) + rng.uniform(-1.0, 1.0))
        secondary_wave = np.cos(np.linspace(0.0, 7.5 * np.pi, SESSION_MINUTES) + rng.uniform(-1.0, 1.0))
        noise = rng.normal(0.0, base_price * 0.0015, SESSION_MINUTES).cumsum() * 0.08

        close = base_price + trend + intraday_wave * base_price * 0.004 + secondary_wave * base_price * 0.0015 + noise
        open_ = np.concatenate(([close[0]], close[:-1])) + rng.normal(0.0, base_price * 0.0004, SESSION_MINUTES)
        spread = np.abs(rng.normal(base_price * 0.0012, base_price * 0.0002, SESSION_MINUTES))
        high = np.maximum(open_, close) + spread
        low = np.minimum(open_, close) - spread
        volume = rng.integers(5_000, 25_000, SESSION_MINUTES)

        normalized_move = (close - close.mean()) / max(base_price, 1.0)
        gex_wave = np.sin(np.linspace(0.0, 3.5 * np.pi, SESSION_MINUTES) + rng.uniform(-0.8, 0.8)) * 1.15e9
        gex_shock = np.cos(np.linspace(0.0, 10 * np.pi, SESSION_MINUTES) + rng.uniform(-0.8, 0.8)) * 3.2e8
        gex_bias = rng.uniform(-1.2e9, 1.1e9)
        net_gex = np.clip(gex_bias + gex_wave + gex_shock - normalized_move * 1.8e9, -3.2e9, 2.4e9)
        # The smaller side of the book. Calls add to net GEX and puts take away from it.
        smaller_side = np.abs(net_gex) * 0.55 + rng.uniform(8.5e8, 1.45e9, SESSION_MINUTES)
        total_call_gex = smaller_side + np.maximum(net_gex, 0.0)
        total_put_gex = net_gex - total_call_gex
        zero_gamma_level = close + np.tanh(-net_gex / 1.4e9) * 14 + np.sin(minutes / 17) * 2.5

        price_data = pd.DataFrame(
            {
                "open": open_,
                "high": high,
                "low": low,
                "close": close,
                "volume": volume,
            },
            index=index,
        )

        gex_data = pd.DataFrame(
            {
                "spot_price": close,
                "net_gex": net_gex,
                "total_call_gex": total_call_gex,
                "total_put_gex": total_put_gex,
                "zero_gamma_level": zero_gamma_level,
            },
            index=index,
        )

        return DemoSession(
            symbol=symbol,
            trading_date=trading_date,
            price_data=price_data,
            gex_data=gex_data,
            strike_step=strike_step,
        )


_demo_data_service: DemoDataService | None = None


def get_demo_data_service() -> DemoDataService:
    """Return the shared demo data service singleton."""
    global _demo_data_service
    if _demo_data_service is None:
        _demo_data_service = DemoDataService()
    return _demo_data_service
