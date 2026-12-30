"""What dealers would have to trade at any price and any time of the session.

Everything here comes from one book: the open interest of the latest chain, with calls held long and
puts held short by dealers. Open interest is counted once a day, so the book stays the same until the
close. Each contract keeps the implied volatility it is quoted at now.

A dealer who stays hedged holds the opposite of the book's delta. The trades between two moments are
therefore the change in that delta, repriced in full, and not gamma multiplied by the move.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta
from typing import Any

import numpy as np
import pandas as pd
from numpy.typing import NDArray

from app.core.charm_vanna_calculator import standard_open_interest
from app.core.constants import CONTRACT_MULTIPLIER
from app.core.data_acquisition import get_current_trading_date
from app.core.gex_calculator import ONE_PERCENT_MOVE, GEXCalculator
from app.core.greeks import BlackScholesGreeks
from app.core.market_calendar import ET, next_trading_day, session_close, session_open

SECONDS_PER_YEAR = 365.25 * 24 * 3600
PRICE_STEPS = 121
COLUMN = timedelta(minutes=5)
# Gamma gathers at the strikes in the last minutes, so the columns get closer there.
FINE_COLUMN = timedelta(minutes=1)
FINE_FROM = timedelta(minutes=20)
VOLATILITY_POINTS = (-1.0, 0.0, 1.0)
MIN_CONTRACTS = 10
MILLION = 1e6

Floats = NDArray[np.float64]


@dataclass(frozen=True)
class Book:
    """Contracts dealers hold: positive for calls they own, negative for puts they sold."""

    strikes: Floats
    contracts: Floats
    types: NDArray[np.str_]
    volatility: Floats
    expires: Floats

    @classmethod
    def from_chain(cls, options_df: pd.DataFrame, calculator: GEXCalculator) -> "Book | None":
        """Read a chain the way the GEX figures do, or return None when too little of it is usable."""
        if options_df.empty:
            return None
        df = calculator._filter_valid_contracts(options_df)
        if len(df) < MIN_CONTRACTS or df["type"].nunique() < 2:
            return None
        expirations = calculator._normalize_expiration_timestamps(df["expiration"])
        types = df["type"].to_numpy(dtype=str)
        return cls(
            strikes=df["strike"].to_numpy(dtype=np.float64),
            contracts=standard_open_interest(df) * np.where(types == "call", 1.0, -1.0),
            types=types,
            volatility=df["implied_vol"].to_numpy(dtype=np.float64),
            expires=np.array([expiration.timestamp() for expiration in expirations]),
        )

    def exposure(
        self,
        prices: Floats,
        at: datetime,
        *,
        rate: float,
        dividend_yield: float,
        volatility_change: float = 0.0,
    ) -> tuple[Floats, Floats]:
        """Return net GEX in dollars per 1% move, and the book's delta in shares, at each price."""
        shape = (len(prices), len(self.strikes))
        years = np.maximum(self.expires - at.timestamp(), 0.0) / SECONDS_PER_YEAR
        spot = np.repeat(prices, shape[1])
        strikes, time_left, volatility, types = (
            np.tile(values, shape[0])
            for values in (
                self.strikes,
                years,
                np.maximum(self.volatility + volatility_change, 0.01),
                self.types,
            )
        )
        gamma = BlackScholesGreeks.gamma(
            spot, strikes, time_left, rate, volatility, q=dividend_yield
        ).reshape(shape)
        delta = BlackScholesGreeks.delta(
            spot, strikes, time_left, rate, volatility, types, q=dividend_yield
        ).reshape(shape)
        shares = self.contracts * CONTRACT_MULTIPLIER
        return gamma @ shares * prices**2 * ONE_PERCENT_MOVE, delta @ shares


def session_for(book: Book, now: datetime) -> tuple[datetime, datetime]:
    """Return the open and close to draw: today's session until it ends, and then the next one.

    A book that expires before the next session is drawn on the day it belonged to.
    """
    day = get_current_trading_date(now)
    if now >= session_close(day):
        day = next_trading_day(day)
    last_day = datetime.fromtimestamp(float(book.expires.max()), ET).date()
    day = min(day, last_day)
    return session_open(day), session_close(day)


def map_times(opens: datetime, closes: datetime, now: datetime) -> list[datetime]:
    """Return the moments to price, with one of them exactly now while the session is on."""
    times = []
    moment = opens
    while moment < closes:
        times.append(moment)
        moment += COLUMN if moment < closes - FINE_FROM else FINE_COLUMN
    if opens < now < times[-1]:
        times = sorted({*times, now})
    return times


def volatility_near(book: Book, spot: float) -> float:
    """Return the implied volatility of the contracts closest to the price."""
    return float(np.median(book.volatility[np.argsort(np.abs(book.strikes - spot))[:12]]))


def dealer_map(
    book: Book,
    *,
    spot: float,
    now: datetime,
    rate: float,
    dividend_yield: float,
    low: float | None = None,
    high: float | None = None,
) -> dict[str, Any]:
    """Price the book over the session. Dollar figures are in millions.

    `gamma` is net GEX per 1% move for every time and price. `hedge` is what dealers would have
    bought (positive) or sold (negative) since now to stay hedged at that time and price, so it only
    covers the times from `first_ahead` on. `still` is the same with the price where it is now and
    implied volatility one point lower, the same and one point higher.
    """
    opens, closes = session_for(book, now)
    times = map_times(opens, closes, now)
    volatility = volatility_near(book, spot)
    # Room for one and a half times what the options expect of a whole day.
    reach = float(np.clip(1.6 * volatility / np.sqrt(365.25), 0.008, 0.06))
    bottom = min(spot * (1 - reach), (low or spot) * (1 - reach / 5))
    top = max(spot * (1 + reach), (high or spot) * (1 + reach / 5))
    prices = np.linspace(bottom, top, PRICE_STEPS)
    pricing = {"rate": rate, "dividend_yield": dividend_yield}

    # A capture from the last seconds of the session still gets the last moment to look at.
    first_ahead = next(index for index, time in enumerate(times) if time >= min(now, times[-1]))
    here = np.array([spot])
    net_gex, held = book.exposure(here, min(now, times[-1]), **pricing)

    gamma: list[list[float]] = []
    hedge: list[list[float]] = []
    still: list[list[float]] = [[] for _ in VOLATILITY_POINTS]
    for index, time in enumerate(times):
        gex, delta = book.exposure(prices, time, **pricing)
        gamma.append(np.round(gex / MILLION, 1).tolist())
        if index < first_ahead:
            continue
        hedge.append(np.round(-(delta - held) * prices / MILLION, 1).tolist())
        for row, points in zip(still, VOLATILITY_POINTS, strict=True):
            _, moved = book.exposure(here, time, volatility_change=points / 100, **pricing)
            row.append(round(float(-(moved - held)[0] * spot / MILLION), 1))

    return {
        "opens_at": opens,
        "closes_at": closes,
        "now": now,
        "spot_price": spot,
        "implied_volatility": volatility,
        "net_gex": float(net_gex[0]),
        "times": times,
        "prices": np.round(prices, 2).tolist(),
        "first_ahead": first_ahead,
        "gamma": gamma,
        "hedge": hedge,
        "volatility_points": list(VOLATILITY_POINTS),
        "still": still,
        "contracts": len(book.strikes),
    }
