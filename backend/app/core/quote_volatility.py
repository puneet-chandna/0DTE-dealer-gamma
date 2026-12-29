"""One implied volatility per strike, worked out from a chain's own quotes.

Yahoo's option quotes are about 15 minutes old while its index price is live. Pricing an old quote
against the live price pushes call volatility one way and put volatility the other, and leaves many
in-the-money options below intrinsic value with a volatility of zero. Those contracts then drop out
of gamma exposure on one side only, which can flip the sign of the total.

The quotes themselves say what the underlying was worth when they were made: a call minus a put at
the same strike is the forward minus the strike. Pricing against that forward removes the mismatch.
"""

from __future__ import annotations

import numpy as np
import pandas as pd
from numpy.typing import NDArray
from scipy.stats import norm

from app.core.constants import DEFAULT_RISK_FREE_RATE, MAX_IV, MIN_IV

IMPLIED_VOL_METHOD = "per_strike_from_quotes"
FORWARD_PAIRS = 8
MIN_FORWARD_PAIRS = 3
MIN_SOLVED_STRIKES = 5
# A forward this far from the index price means the quotes and price are not the same market.
MAX_FORWARD_GAP = 0.02
BISECTION_STEPS = 60


def implied_forward(
    strikes: NDArray[np.float64],
    call_mid: NDArray[np.float64],
    put_mid: NDArray[np.float64],
    years: float,
    rate: float = DEFAULT_RISK_FREE_RATE,
) -> float | None:
    """Underlying price implied by the call/put pairs closest to the money."""
    paired = np.isfinite(call_mid) & np.isfinite(put_mid)
    if int(paired.sum()) < MIN_FORWARD_PAIRS:
        return None
    difference = call_mid[paired] - put_mid[paired]
    nearest = np.argsort(np.abs(difference))[:FORWARD_PAIRS]
    forwards = strikes[paired][nearest] + np.exp(rate * years) * difference[nearest]
    return float(np.median(forwards))


def solve_volatility(
    price: NDArray[np.float64],
    strikes: NDArray[np.float64],
    is_call: NDArray[np.bool_],
    forward: float,
    years: float,
    rate: float = DEFAULT_RISK_FREE_RATE,
) -> NDArray[np.float64]:
    """Volatility that reproduces each price, or NaN where none in range does."""
    discount = np.exp(-rate * years)
    root_time = np.sqrt(years)
    sign = np.where(is_call, 1.0, -1.0)

    def value(sigma: NDArray[np.float64]) -> NDArray[np.float64]:
        d1 = np.log(forward / strikes) / (sigma * root_time) + sigma * root_time / 2
        d2 = d1 - sigma * root_time
        return discount * sign * (forward * norm.cdf(sign * d1) - strikes * norm.cdf(sign * d2))

    low = np.full(strikes.shape, MIN_IV)
    high = np.full(strikes.shape, MAX_IV)
    solvable = np.isfinite(price) & (value(low) <= price) & (price <= value(high))
    for _ in range(BISECTION_STEPS):
        middle = (low + high) / 2
        too_low = value(middle) < price
        low = np.where(too_low, middle, low)
        high = np.where(too_low, high, middle)
    return np.where(solvable, (low + high) / 2, np.nan)


def volatility_from_quotes(
    options_df: pd.DataFrame,
    *,
    spot_price: float,
    years: float,
    rate: float = DEFAULT_RISK_FREE_RATE,
) -> pd.Series | None:
    """Volatility for every contract of one expiry, equal for the call and put at a strike.

    The out-of-the-money side is used because its whole price is time value. Strikes without a
    usable quote take the volatility between their neighbours. Returns None when the quotes cannot
    support this, so the caller keeps the provider's own values and its quality checks still apply.
    """
    if options_df.empty or years <= 0 or spot_price <= 0:
        return None

    quoted = options_df[(options_df["bid"] > 0) & (options_df["ask"] >= options_df["bid"])]
    mids = quoted.pivot_table(index="strike", columns="type", values="mid", aggfunc="first")
    if not {"call", "put"} <= set(mids.columns):
        return None

    strikes = mids.index.to_numpy(dtype=np.float64)
    call_mid = mids["call"].to_numpy(dtype=np.float64)
    put_mid = mids["put"].to_numpy(dtype=np.float64)
    forward = implied_forward(strikes, call_mid, put_mid, years, rate)
    if forward is None or abs(forward / spot_price - 1) > MAX_FORWARD_GAP:
        return None

    use_call = strikes >= forward
    solved = solve_volatility(
        np.where(use_call, call_mid, put_mid), strikes, use_call, forward, years, rate
    )
    usable = np.isfinite(solved)
    if int(usable.sum()) < MIN_SOLVED_STRIKES:
        return None

    values = np.interp(
        options_df["strike"].to_numpy(dtype=np.float64), strikes[usable], solved[usable]
    )
    return pd.Series(values, index=options_df.index)
