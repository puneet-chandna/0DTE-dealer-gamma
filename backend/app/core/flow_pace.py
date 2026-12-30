"""How fast options are trading, and how much of it is echo.

A Hawkes process is a model for events that set off more events. Its pace is a steady part plus a
share of the recent past, which fades: `pace = usual * (1 - echo) + echo * recent`. `recent` is an
average of what came before that forgets with a half-life. `echo` is the branching ratio: the share
of trades that follow from earlier trades instead of arriving on their own.

Sources give the day's volume of each contract, so trades are only known in total between two
captures, about a minute apart. The model is fitted to those totals and not to single trades. A fit
over a long stretch mistakes the slow change of a trading day for echo, so it only looks at the last
two hours.
"""

from collections.abc import Iterable, Mapping
from dataclasses import dataclass, field
from datetime import datetime, timedelta
from typing import Any

import numpy as np
from numpy.typing import NDArray

Floats = NDArray[np.float64]

# With no capture for this long, nobody knows when in between the trades happened.
LONGEST_GAP = 5.0
FEWEST_MINUTES = 30.0
FIT_MINUTES = 120.0
NOW_MINUTES = 3.0
HOT_MINUTES = timedelta(minutes=10)
HOT_STRIKES = 5
AHEAD_MINUTES = 30
HALF_LIVES = (0.5, 1.0, 2.0, 3.0, 5.0, 8.0, 13.0, 21.0)
ECHOES = np.arange(0.0, 0.96, 0.05)
# Twice the gain in likelihood that chance alone reaches in one fit out of twenty.
CLEAR_GAIN = 5.99


@dataclass
class VolumeDay:
    """Contracts traded between the captures of one session, for one source and symbol."""

    times: list[datetime] = field(default_factory=list)
    spots: list[float] = field(default_factory=list)
    trades: list[dict[tuple[float, str], float]] = field(default_factory=list)
    _volumes: dict[tuple[str, float, str], float] = field(default_factory=dict)

    def add(
        self, captured_at: datetime, contracts: Iterable[Mapping[str, Any]], spot_price: float
    ) -> None:
        """Count what traded since the capture before this one.

        Volume of a contract only grows during a day. A smaller number is a glitch in the source,
        and a contract that was not listed before has no earlier number to count from.
        """
        if self.times and captured_at <= self.times[-1]:
            return
        traded: dict[tuple[float, str], float] = {}
        for row in contracts:
            side = row.get("type")
            try:
                strike, volume = float(row["strike"]), float(row["volume"])
            except (KeyError, TypeError, ValueError):
                continue
            if side not in ("call", "put") or not np.isfinite(volume):
                continue
            contract = (str(row.get("expiration")), strike, side)
            before = self._volumes.get(contract)
            if before is not None and volume > before:
                traded[strike, side] = traded.get((strike, side), 0.0) + volume - before
            if before is None or volume > before:
                self._volumes[contract] = volume
        self.times.append(captured_at)
        self.spots.append(spot_price)
        self.trades.append(traded)

    def until(self, moment: datetime) -> "VolumeDay":
        """Return the day as it was known at that moment."""
        count = sum(time <= moment for time in self.times)
        return VolumeDay(self.times[:count], self.spots[:count], self.trades[:count])

    def minutes(self) -> Floats:
        """Return the minutes between each capture and the one before it."""
        return np.diff([time.timestamp() for time in self.times]) / 60

    def pace(self, side: str) -> Floats:
        """Return contracts a minute between captures, or NaN across a long gap."""
        counts = np.array(
            [
                sum(count for (_, traded_side), count in trades.items() if traded_side == side)
                for trades in self.trades[1:]
            ],
            dtype=np.float64,
        )
        minutes = self.minutes()
        return np.where(minutes <= LONGEST_GAP, counts / np.maximum(minutes, 1e-9), np.nan)

    def hottest(self) -> list[dict[str, float | str]]:
        """Return the strikes that traded most in the last minutes, busiest first."""
        totals: dict[tuple[float, str], float] = {}
        for time, trades, minutes in zip(
            self.times[1:], self.trades[1:], self.minutes(), strict=True
        ):
            if time <= self.times[-1] - HOT_MINUTES or minutes > LONGEST_GAP:
                continue
            for contract, traded in trades.items():
                totals[contract] = totals.get(contract, 0.0) + traded
        busiest = sorted(totals.items(), key=lambda item: -item[1])[:HOT_STRIKES]
        return [
            {"strike": strike, "type": side, "contracts": round(traded)}
            for (strike, side), traded in busiest
        ]


def _recent(pace: Floats, minutes: Floats, usual: float, half_life: float) -> Floats:
    """Average what came before each interval, and before the next one, forgetting with time.

    Nothing is known about what came before the first interval or during a gap, so the average
    starts there from the usual pace.
    """
    recent = np.empty(len(pace) + 1)
    recent[0] = usual
    for index, keep in enumerate(0.5 ** (minutes / half_life)):
        recent[index + 1] = (
            usual if np.isnan(pace[index]) else keep * recent[index] + (1 - keep) * pace[index]
        )
    return recent


def _last(minutes: Floats, length: float) -> slice:
    """Return the intervals that started within the last `length` minutes."""
    ago = np.cumsum(minutes[::-1])[::-1]
    return slice(int(np.searchsorted(-ago, -length)), None)


def fit_pace(pace: Floats, minutes: Floats) -> dict[str, Any] | None:
    """Fit the model to one side of the trading, or return None when there is too little of it.

    The fit picks the echo and half-life that make the counts most likely. Trades come in lots, so
    counts vary far more than single events would. The gain over a model without echo is divided by
    that extra variance before it is called clear.
    """
    window = _last(minutes, FIT_MINUTES)
    known = ~np.isnan(pace[window])
    traded, lengths = pace[window], minutes[window]
    seen = float(lengths[known].sum())
    if seen < FEWEST_MINUTES or not known[-1]:
        return None
    usual = float(np.average(traded[known], weights=lengths[known]))
    if usual <= 0:
        return None

    counts, weights = traded[known], lengths[known]
    without_echo = float(np.sum(weights * (counts * np.log(usual) - usual)))
    best = (without_echo, 0.0, HALF_LIVES[0], np.full(len(counts), usual))
    for half_life in HALF_LIVES:
        recent = _recent(traded, lengths, usual, half_life)[:-1][known]
        expected = usual * (1 - ECHOES)[:, None] + ECHOES[:, None] * recent
        likelihood = np.sum(
            weights * (counts * np.log(np.maximum(expected, 1e-9)) - expected), axis=1
        )
        top = int(np.argmax(likelihood))
        if likelihood[top] > best[0]:
            best = (float(likelihood[top]), float(ECHOES[top]), half_life, expected[top])

    likelihood, echo, half_life, fitted = best
    spread = max(float(np.average((counts - fitted) ** 2 / fitted, weights=weights)), 1.0)
    if 2 * (likelihood - without_echo) / spread < CLEAR_GAIN:
        echo = 0.0
    recent = _recent(traded, lengths, usual, half_life)
    expected = usual * (1 - echo) + echo * recent
    keep = 0.5 ** (1 / half_life)
    # Each minute ahead keeps this share of the excess: what is remembered, plus what it sets off.
    lasts = keep + (1 - keep) * echo
    ahead = usual + (expected[-1] - usual) * lasts ** np.arange(AHEAD_MINUTES)

    # The last interval always counts, though it can be longer than the minutes looked at.
    latest = slice(min(_last(minutes, NOW_MINUTES).start, len(pace) - 1), None)
    fresh = ~np.isnan(pace[latest])
    return {
        "usual": usual,
        "now": float(np.average(pace[latest][fresh], weights=minutes[latest][fresh])),
        "echo": echo,
        "half_life": half_life if echo else None,
        "fades_in": float(np.log(0.5) / np.log(lasts)) if echo else None,
        "fitted_minutes": seen,
        # One value for each interval of the day. Before the fitted stretch there is none.
        "expected": [None] * (len(pace) - len(traded))
        + [round(float(value), 1) if ok else None for value, ok in zip(expected, known, strict=False)],
        "ahead": np.round(ahead, 1).tolist(),
    }
