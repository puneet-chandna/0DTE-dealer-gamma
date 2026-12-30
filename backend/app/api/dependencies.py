"""Validation shared by provider-aware HTTP routes."""

import re

from fastapi import HTTPException, Query, Request

from app.core.base_provider import SymbolNotFoundError
from app.core.provider_registry import ProviderRegistry

# Covers BRK-B, BRK/B, ^GSPC, ES=F and option contracts such as AAPL270617C00200000.
SYMBOL = re.compile(r"(?=.{1,32}$)[A-Z0-9^][A-Z0-9.^=-]*(/[A-Z0-9]+)?", re.IGNORECASE)


async def validate_provider_query(request: Request, provider: str | None = Query(None)) -> None:
    """Reject unknown providers and text that can't be a symbol before asking a data source."""
    symbol = request.query_params.get("symbol")
    if symbol is not None and not SYMBOL.fullmatch(symbol.strip()):
        raise HTTPException(status_code=400, detail="That is not a valid symbol")
    try:
        ProviderRegistry.resolve_provider_name(provider)
    except ValueError as exc:
        raise HTTPException(status_code=400, detail=str(exc)) from exc


def provider_error_message(error: Exception) -> str:
    """A timeout carries no text of its own."""
    if isinstance(error, TimeoutError):
        return "The data source took too long to answer. Try again in a moment."
    return str(error)


def provider_error_status(error: Exception) -> int:
    """Blame the request for a symbol nobody lists, and the data source for everything else."""
    return 404 if isinstance(error, SymbolNotFoundError) else 503
