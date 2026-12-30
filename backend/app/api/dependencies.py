"""Validation shared by provider-aware HTTP routes."""

from fastapi import HTTPException, Query

from app.core.base_provider import SymbolNotFoundError
from app.core.provider_registry import ProviderRegistry


async def validate_provider_query(provider: str | None = Query(None)) -> None:
    """Reject unknown explicit providers before route fallback/error handling."""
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
