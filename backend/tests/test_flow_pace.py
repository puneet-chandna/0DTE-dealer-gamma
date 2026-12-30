"""The trading pace: what traded between captures, and how much of it is echo."""

from datetime import datetime, timedelta

import numpy as np
import pytest

from app.core.flow_pace import VolumeDay, fit_pace
from app.core.market_calendar import ET

OPEN = datetime(2026, 12, 30, 9, 30, tzinfo=ET)


def row(volume, strike=7300, side="call", expiration="2026-12-30"):
    return {"strike": strike, "type": side, "expiration": expiration, "volume": volume}


def day_of(*captures, step=1.0) -> VolumeDay:
    day = VolumeDay()
    for index, contracts in enumerate(captures):
        day.add(OPEN + timedelta(minutes=index * step), contracts, 7300.0)
    return day


def simulate(echo: float, seed: int, minutes: int = 120, half_life: float = 3.0) -> np.ndarray:
    """Trades in lots of five whose pace follows the model with a known echo."""
    rng = np.random.default_rng(seed)
    keep, recent, pace = 0.5 ** (1 / half_life), 100.0, []
    for _ in range(minutes):
        pace.append(rng.poisson((100 * (1 - echo) + echo * recent) / 5) * 5.0)
        recent = keep * recent + (1 - keep) * pace[-1]
    return np.array(pace)


def test_counts_what_traded_between_captures_by_side_and_minute():
    day = day_of(
        [row(100), row(50, side="put")],
        [row(160), row(50, side="put")],
        [row(160), row(90, side="put")],
        step=2,
    )
    assert day.pace("call").tolist() == [30, 0]
    assert day.pace("put").tolist() == [0, 20]


def test_a_new_contract_or_a_smaller_total_is_not_a_trade():
    day = day_of([row(100)], [row(100), row(9_000, strike=7310)], [row(40), row(9_010, strike=7310)], [row(105)])
    assert day.pace("call").tolist() == [0, 10, 5]


@pytest.mark.parametrize("bad", [{"strike": 7300}, row(None), row("x"), row(float("nan")), row(5, side="?")])
def test_broken_rows_are_left_out(bad):
    assert day_of([row(1), bad], [row(3), bad]).pace("call").tolist() == [2]


def test_trades_across_a_long_gap_belong_to_no_minute():
    day = day_of([row(0)], [row(10)])
    day.add(OPEN + timedelta(minutes=40), [row(50_000)], 7300.0)
    day.add(OPEN + timedelta(minutes=41), [row(50_020)], 7300.0)
    pace = day.pace("call")
    assert pace[0] == 10 and np.isnan(pace[1]) and pace[2] == 20
    assert day.hottest() == [{"strike": 7300.0, "type": "call", "contracts": 20}]


def test_captures_out_of_order_are_ignored_and_the_past_can_be_asked_for():
    day = day_of([row(0)], [row(10)], [row(30)])
    day.add(OPEN, [row(999)], 7300.0)
    assert len(day.times) == 3
    assert day.until(OPEN + timedelta(minutes=1)).pace("call").tolist() == [10]


def test_finds_the_busiest_strikes_of_the_last_ten_minutes():
    captures = [[row(0), row(0, strike=7310, side="put")]]
    captures += [[row(min(index, 5) * 1000), row(index * 10, strike=7310, side="put")] for index in range(1, 31)]
    assert day_of(*captures).hottest() == [{"strike": 7310.0, "type": "put", "contracts": 100}]


def test_needs_half_an_hour_and_some_trades():
    assert fit_pace(np.full(29, 50.0), np.ones(29)) is None
    assert fit_pace(np.zeros(60), np.ones(60)) is None
    assert fit_pace(np.array([]), np.array([])) is None
    assert fit_pace(np.full(30, 50.0), np.ones(30))["usual"] == 50


def test_claims_no_echo_when_trades_arrive_on_their_own():
    found = [fit_pace(simulate(0.0, seed), np.ones(120))["echo"] for seed in range(20)]
    assert found.count(0.0) >= 18


def test_finds_a_strong_echo_and_fades_back_to_usual():
    fits = [fit_pace(simulate(0.8, seed), np.ones(120)) for seed in range(20)]
    assert 0.45 < np.mean([fit["echo"] for fit in fits]) < 0.95
    fit = max(fits, key=lambda fit: abs(fit["ahead"][0] - fit["usual"]))
    away = np.abs(np.array(fit["ahead"]) - fit["usual"])
    assert away[-1] < away[0] / 2
    assert fit["fades_in"] > fit["half_life"]


def test_expected_pace_lines_up_with_the_day_and_skips_what_it_cannot_know():
    pace = np.concatenate([simulate(0.6, 1, 100), [np.nan], simulate(0.6, 2, 60)])
    minutes = np.ones(len(pace))
    minutes[100] = 45.0
    fit = fit_pace(pace, minutes)
    assert len(fit["expected"]) == len(pace)
    assert fit["expected"][100] is None
    assert fit["expected"][0] is None
    assert fit["expected"][-1] > 0
    # 75 minutes of the last two hours are known: the other 45 are the gap
    assert fit["fitted_minutes"] == pytest.approx(75, abs=1)


@pytest.mark.parametrize("length", [3.0, 4.0, 5.0])
def test_the_pace_now_is_known_when_captures_are_far_apart(length):
    fit = fit_pace(np.append(np.full(30, 50.0), 80.0), np.append(np.ones(30), length))
    assert fit["now"] == 80
