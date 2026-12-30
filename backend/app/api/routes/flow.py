"""0DTE GEX Backend - what dealers would have to trade, and how fast options trade."""

import logging
from typing import Any

from fastapi import APIRouter, Depends, HTTPException, Query

from app.api.dependencies import (
    provider_error_message,
    provider_error_status,
    validate_provider_query,
)
from app.api.routes.gex import _get_demo_anchor_snapshot, _get_replay_snapshot, get_gex_calculator
from app.config import get_settings
from app.core import ProviderRegistry
from app.core.dealer_map import Book
from app.core.demo_data import get_demo_data_service
from app.models.schemas import GEXSnapshot
from app.services.flow import get_flow_service

logger = logging.getLogger(__name__)

router = APIRouter(dependencies=[Depends(validate_provider_query)])


async def _source(
    symbol: str, provider: str | None, demo: bool
) -> tuple[str, str, GEXSnapshot | None, Book | None]:
    """Return the symbol, the provider and, in the demo, the capture it is showing right now.

    A made-up capture comes with its contracts. Those of a saved one are in the history.
    """
    symbol = symbol.strip().upper()
    active = ProviderRegistry.resolve_provider_name(
        provider, default_provider=get_settings().data_provider
    )
    if not demo:
        return symbol, active, None, None
    playing = await _get_replay_snapshot(symbol=symbol, provider=active)
    if playing is not None:
        return symbol, active, playing, None
    anchor = await _get_demo_anchor_snapshot(symbol=symbol, provider=active)
    made_up = get_demo_data_service()
    playing = made_up.get_current_snapshot(symbol=symbol, anchor_snapshot=anchor, provider=active)
    return symbol, active, playing, made_up.get_day_book(symbol, playing, anchor)


@router.get("/map")
async def get_dealer_map(
    symbol: str = Query("SPX", description="Underlying symbol"),
    provider: str | None = Query(None, description="Data provider"),
    demo: bool = Query(False, description="Use the demo session"),
) -> dict[str, Any]:
    """Price the open positions at every price and time of the session.

    Returns net GEX in millions of dollars per 1% move, and the dollars dealers would have to buy or
    sell from now on to stay hedged. Dealers are assumed to own the calls and to have sold the puts.
    """
    symbol, active, playing, book = await _source(symbol, provider, demo)
    try:
        result = await get_flow_service().map(
            provider=active,
            symbol=symbol,
            calculator=get_gex_calculator(),
            playing=playing,
            made_up=book,
        )
    except Exception as exc:
        logger.error("Dealer map failed for %s/%s: %s", active, symbol, exc)
        raise HTTPException(
            status_code=provider_error_status(exc),
            detail=f"Unable to build the gamma map: {provider_error_message(exc)}",
        ) from exc
    return {"symbol": symbol, "provider": active, "is_demo": demo, **result}


@router.get("/activity")
async def get_trading_activity(
    symbol: str = Query("SPX", description="Underlying symbol"),
    provider: str | None = Query(None, description="Data provider"),
    demo: bool = Query(False, description="Use the demo session"),
) -> dict[str, Any]:
    """Return contracts traded a minute today, with a Hawkes model fitted to the last two hours.

    The pace is counted between saved captures, so it needs the app to have been open. `fit` is null
    until there is half an hour to fit.
    """
    symbol, active, playing, _ = await _source(symbol, provider, demo)
    result = await get_flow_service().activity(provider=active, symbol=symbol, playing=playing)
    return {"symbol": symbol, "provider": active, "is_demo": demo, **result}
