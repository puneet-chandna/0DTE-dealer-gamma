"""0DTE GEX Backend - FastAPI Application Entry Point."""

import logging
from collections.abc import AsyncGenerator
from contextlib import asynccontextmanager

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from starlette.middleware.trustedhost import TrustedHostMiddleware

from app.api.rate_limit import RateLimitMiddleware
from app.api.routes import analytics, data, flow, gex
from app.api.websocket import router as ws_router
from app.config import get_settings
from app.services.background import start_background_tasks, stop_background_tasks
from app.version import APP_ID, APP_VERSION

# Configure logging
logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s - %(name)s - %(levelname)s - %(message)s",
)
logger = logging.getLogger(__name__)

settings = get_settings()


@asynccontextmanager
async def lifespan(app: FastAPI) -> AsyncGenerator[None, None]:
    """Application lifespan manager for startup/shutdown events."""
    # Startup: Initialize resources
    logger.info("🚀 Starting 0DTE GEX API Server...")

    # Start background tasks (data fetching, cache warming)
    await start_background_tasks()

    logger.info("✅ 0DTE GEX API Server ready")

    yield

    # Shutdown: Cleanup resources
    logger.info("👋 Shutting down 0DTE GEX API Server...")

    # Stop background tasks
    await stop_background_tasks()

    logger.info("🛑 0DTE GEX API Server stopped")


app = FastAPI(
    title="0DTE GEX API",
    description="Near-real-time (5s poll, provider-delayed) Dealer Gamma Exposure Analysis for 0DTE Options",
    version=APP_VERSION,
    lifespan=lifespan,
    docs_url="/docs" if settings.is_development else None,
    redoc_url="/redoc" if settings.is_development else None,
)

# The installed app serves one person on their own computer, so only a shared server has a limit.
# Added before CORS, so that a refusal still carries the headers a browser needs to read it.
if settings.api_rate_limit and not settings.web_dir:
    app.add_middleware(RateLimitMiddleware, per_minute=settings.api_rate_limit)

# CORS Middleware
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["*"],
    allow_headers=["*"],
)

# Include API routers
app.include_router(gex.router, prefix="/api/gex", tags=["GEX"])
app.include_router(analytics.router, prefix="/api/analytics", tags=["Analytics"])
app.include_router(data.router, prefix="/api/data", tags=["Data"])
app.include_router(flow.router, prefix="/api/flow", tags=["Flow"])
app.include_router(ws_router, prefix="/ws", tags=["WebSocket"])


@app.get("/health")
async def health_check() -> dict:
    """
    Health check endpoint for monitoring.

    Returns detailed health status including:
    - API status
    - Environment
    - Data source in use, and whether its last options request worked
    - Cache status
    """
    from datetime import datetime
    from zoneinfo import ZoneInfo

    from app.core.provider_registry import ProviderRegistry
    from app.services.cache import get_cache

    provider = ProviderRegistry.resolve_provider_name(default_provider=settings.data_provider)
    working = None
    eastern_time = ZoneInfo("America/New_York")
    now = datetime.now(eastern_time)

    # Get cache instance and status
    try:
        working = get_cache().provider_working.get(provider)
        cache_status = "healthy"
    except Exception:
        cache_status = "not_initialized"

    return {
        "app": APP_ID,
        "version": app.version,
        "status": "healthy",
        "environment": settings.environment,
        "timestamp": now.isoformat(),
        "checks": {
            "api": "healthy",
            "data_source": provider,
            "data_source_status": {True: "healthy", False: "failing", None: "not_checked"}[working],
            "cache": cache_status,
        },
    }


if settings.web_dir:
    # One server on this computer for the page and its data. Refusing other host names stops a
    # website from reaching it by pointing its own domain at 127.0.0.1.
    app.add_middleware(TrustedHostMiddleware, allowed_hosts=["127.0.0.1", "localhost"])
    app.mount("/", StaticFiles(directory=settings.web_dir, html=True), name="web")
else:

    @app.get("/")
    async def root() -> dict[str, str]:
        """Root endpoint with API information."""
        return {
            "message": "0DTE GEX API",
            "docs": "/docs",
            "version": app.version,
        }


if __name__ == "__main__":
    import uvicorn

    uvicorn.run(
        "app.main:app",
        host=settings.host,
        port=settings.port,
        reload=settings.is_development,
    )
