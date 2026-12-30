"""0DTE GEX Backend - YFinance Data Provider.

Alternative data provider using Yahoo Finance via yfinance library.
Provides delayed Yahoo options data; SPY may be used as an SPX proxy.
"""

import asyncio
import logging
from datetime import date, datetime
from zoneinfo import ZoneInfo

import pandas as pd
import yfinance as yf
from yfinance.exceptions import YFTickerMissingError

from app.core.base_provider import (
    DataProvider,
    SymbolNotFoundError,
    UnknownSymbols,
    optional_market_number,
)
from app.core.constants import CONTRACT_MULTIPLIER, STRIKE_RANGE_PERCENT
from app.core.data_acquisition import (
    RateLimiter,
    get_current_trading_date,
)
from app.core.market_calendar import session_close
from app.core.provenance import source_timestamp
from app.core.quote_volatility import IMPLIED_VOL_METHOD, volatility_from_quotes

logger = logging.getLogger(__name__)


# Eastern Time timezone
ET = ZoneInfo("America/New_York")


class YFinanceClient(DataProvider):
    """
    Yahoo Finance API client for options data via yfinance library.

    Yahoo publishes a 15-minute OPRA options delay; per-quote freshness is unknown. yfinance is an
    unofficial API and may be subject to rate limiting or changes.

    Key characteristics:
    - Greeks are NOT provided by yfinance (must be calculated separately)
    - Uses SPY as proxy for SPX (SPX options not available on Yahoo)
    - No historical options data available
    - No API key required (free)
    """

    # ---- DataProvider metadata ----
    provider_name = "yfinance"
    display_name = "Yahoo Finance"
    provides_greeks = False
    supports_spx_directly = False
    rate_limit = 60
    requires_api_key = False

    # SPY is used as proxy since SPX options aren't on Yahoo Finance
    # SPY tracks S&P 500 at ~1/10th the price
    SPY_TO_SPX_RATIO = 10.0

    def __init__(
        self,
        calls_per_minute: int = 60,
        use_spy_as_proxy: bool = True,
    ):
        """
        Initialize YFinance client.

        Args:
            calls_per_minute: Rate limit for API calls.
            use_spy_as_proxy: If True, use SPY options as proxy for SPX.
        """
        self._rate_limiter = RateLimiter(calls_per_minute=calls_per_minute)
        self._unknown_symbols = UnknownSymbols()
        self.use_spy_as_proxy = use_spy_as_proxy

        logger.info(
            f"Initialized YFinanceClient with {calls_per_minute} req/min, "
            f"SPY proxy: {use_spy_as_proxy}"
        )

    @staticmethod
    def _safe_float(value) -> float:
        """Safely convert a value to float, handling NaN and None."""
        if value is None or pd.isna(value):
            return 0.0
        try:
            return float(value)
        except (ValueError, TypeError):
            return 0.0

    def _get_ticker_symbol(self, underlying: str) -> str:
        """
        Get the appropriate ticker symbol for yfinance.

        Args:
            underlying: The underlying symbol (e.g., 'SPX', 'SPY').

        Returns:
            The ticker symbol to use with yfinance.
        """
        if underlying.upper() == "SPX" and self.use_spy_as_proxy:
            return "SPY"
        return underlying.upper()

    def _latest_price(self, ticker: yf.Ticker, symbol: str) -> float | None:
        """Read the last price, or None for a symbol Yahoo does not list. Runs in a thread."""
        try:
            info = ticker.fast_info  # Each value is downloaded when it is read.
            price = info.get("lastPrice") or info.get("regularMarketPrice")
        except KeyError:  # What yfinance raises when Yahoo sends no quote.
            price = None
        if price is not None:
            return float(price)

        try:
            bars = self._history(ticker, symbol, period="1d")
        except SymbolNotFoundError:
            return None
        if bars.empty:
            raise ValueError("Yahoo sent no price")
        return float(bars["Close"].iloc[-1])

    def _history(self, ticker: yf.Ticker, symbol: str, **span: str) -> pd.DataFrame:
        try:
            return ticker.history(raise_errors=True, **span)
        except YFTickerMissingError as error:
            # yfinance raises this when Yahoo is down too, so only Yahoo's own words count.
            if "symbol may be delisted" not in str(error):
                raise
            # Remembered here so it counts even if the request that asked has given up.
            self._unknown_symbols.add(symbol)
            raise SymbolNotFoundError(symbol) from error

    def get_price_history(self, symbol: str, *, period: str, interval: str) -> pd.DataFrame:
        """Download price bars. This waits for Yahoo, so keep it off the event loop."""
        self._unknown_symbols.check(symbol)
        return self._history(yf.Ticker(symbol), symbol, period=period, interval=interval)

    async def get_spot_price(self, symbol: str = "SPX") -> float:
        """
        Fetch current spot price for the underlying.

        Args:
            symbol: The underlying symbol (default: SPX).

        Returns:
            Current spot price.

        Raises:
            SymbolNotFoundError: If Yahoo does not list the symbol.
            ValueError: If price cannot be fetched.
        """
        ticker_symbol = self._get_ticker_symbol(symbol)
        self._unknown_symbols.check(ticker_symbol)

        await self._rate_limiter.acquire()

        try:
            # Run yfinance in thread pool to avoid blocking
            loop = asyncio.get_event_loop()
            ticker = await loop.run_in_executor(None, yf.Ticker, ticker_symbol)

            price = await loop.run_in_executor(None, self._latest_price, ticker, ticker_symbol)
            if price is None:
                raise SymbolNotFoundError(symbol)

            # Convert SPY to SPX equivalent if needed
            if symbol.upper() == "SPX" and ticker_symbol == "SPY":
                price *= self.SPY_TO_SPX_RATIO
                logger.debug(f"Converted SPY price to SPX equivalent: {price}")

            logger.info(f"Got spot price for {symbol}: {price}")
            return float(price)

        except SymbolNotFoundError:
            logger.info(f"Yahoo does not list {ticker_symbol}")
            raise
        except Exception as e:
            logger.error(f"Error fetching spot price for {symbol}: {e}")
            raise ValueError(f"Failed to fetch spot price: {e}") from e

    async def get_expirations(self, underlying: str = "SPX") -> list[str]:
        """
        Get available expiration dates for options.

        Args:
            underlying: The underlying symbol.

        Returns:
            List of expiration dates as strings (YYYY-MM-DD).
        """
        ticker_symbol = self._get_ticker_symbol(underlying)
        self._unknown_symbols.check(ticker_symbol)
        await self._rate_limiter.acquire()

        try:
            loop = asyncio.get_event_loop()
            ticker = await loop.run_in_executor(None, yf.Ticker, ticker_symbol)

            expirations = await loop.run_in_executor(None, lambda: ticker.options)

            logger.debug(f"Available expirations for {ticker_symbol}: {expirations}")
            return list(expirations)

        except Exception as e:
            logger.error(f"Error fetching expirations: {e}")
            return []

    @staticmethod
    def _yahoo_answered(ticker: yf.Ticker) -> bool:
        """yfinance reports a refused request as no options. Only a real answer brings a quote."""
        return bool(getattr(ticker, "_underlying", None))

    async def get_options_chain_snapshot(
        self,
        underlying: str = "SPX",
        expiration_date: date | None = None,
    ) -> pd.DataFrame:
        """
        Fetch options chain snapshot.

        Args:
            underlying: The underlying symbol (default: SPX).
            expiration_date: Optional expiration date (defaults to nearest 0DTE).

        Returns:
            DataFrame with options chain data.
        """
        ticker_symbol = self._get_ticker_symbol(underlying)
        self._unknown_symbols.check(ticker_symbol)
        await self._rate_limiter.acquire()

        if expiration_date is None:
            expiration_date = get_current_trading_date()

        exp_str = expiration_date.strftime("%Y-%m-%d")

        try:
            loop = asyncio.get_event_loop()
            ticker = await loop.run_in_executor(None, yf.Ticker, ticker_symbol)

            # Get available expirations
            expirations = await loop.run_in_executor(None, lambda: ticker.options)

            if not expirations:
                if not self._yahoo_answered(ticker):
                    await self.get_spot_price(underlying)  # Raises when Yahoo doesn't know it.
                    raise ValueError("Yahoo did not send the options")
                logger.warning(f"No expirations available for {ticker_symbol}")
                return pd.DataFrame()

            # Find the closest expiration to target date
            target_exp = exp_str
            if exp_str not in expirations:
                # Find nearest expiration
                exp_dates = [datetime.strptime(e, "%Y-%m-%d").date() for e in expirations]
                closest = min(exp_dates, key=lambda x: abs((x - expiration_date).days))
                target_exp = closest.strftime("%Y-%m-%d")
                logger.info(f"Target expiration {exp_str} not available, using {target_exp}")

            # Fetch options chain
            ticker._underlying = {}
            chain = await loop.run_in_executor(None, lambda: ticker.option_chain(target_exp))
            if chain.calls is None or chain.puts is None:
                if not self._yahoo_answered(ticker):
                    raise ValueError("Yahoo did not send the options")
                logger.warning(f"Empty options chain for {ticker_symbol} exp {target_exp}")
                return pd.DataFrame()

            received_at = datetime.now(ET).isoformat()
            # Combine calls and puts into single DataFrame
            calls_df = chain.calls.copy()
            calls_df["type"] = "call"

            puts_df = chain.puts.copy()
            puts_df["type"] = "put"

            combined = pd.concat([calls_df, puts_df], ignore_index=True)

            if combined.empty:
                logger.warning(f"Empty options chain for {ticker_symbol} exp {target_exp}")
                return pd.DataFrame()

            is_proxy = underlying.upper() == "SPX" and ticker_symbol == "SPY"
            # Transform to standard format
            options_data = []
            for _, row in combined.iterrows():
                strike = float(row.get("strike", 0))

                # Convert SPY strikes to SPX equivalent if using proxy
                if is_proxy:
                    strike *= self.SPY_TO_SPX_RATIO

                bid = optional_market_number(row.get("bid"))
                ask = optional_market_number(row.get("ask"))

                # Convert option prices to SPX equivalent if using proxy
                if is_proxy:
                    bid = bid * self.SPY_TO_SPX_RATIO if bid is not None else None
                    ask = ask * self.SPY_TO_SPX_RATIO if ask is not None else None

                options_data.append(
                    {
                        "symbol": row.get("contractSymbol", ""),
                        "underlying_symbol": ticker_symbol,
                        "received_at": received_at,
                        "last_trade_at": source_timestamp(row.get("lastTradeDate")),
                        "bid_timestamp": None,
                        "ask_timestamp": None,
                        "open_interest_asof": None,
                        "strike": strike,
                        # Prices are ten times SPY's, so each contract is a tenth of the size.
                        "contract_multiplier": CONTRACT_MULTIPLIER / self.SPY_TO_SPX_RATIO
                        if is_proxy
                        else CONTRACT_MULTIPLIER,
                        "expiration": target_exp,
                        "type": row["type"],
                        "bid": bid,
                        "ask": ask,
                        "mid": (bid + ask) / 2 if bid is not None and ask is not None else None,
                        "open_interest": optional_market_number(row.get("openInterest"), integer=True),
                        "volume": optional_market_number(row.get("volume"), integer=True),
                        # yfinance provides IV but not other Greeks
                        "implied_vol": self._safe_float(row.get("impliedVolatility")),
                        "delta": None,  # Must be calculated
                        "gamma": None,  # Must be calculated
                        "vega": None,  # Must be calculated
                        "theta": None,  # Must be calculated
                    }
                )

            df = pd.DataFrame(options_data)
            for column in ("bid", "ask", "mid", "open_interest", "volume"):
                df[column] = pd.to_numeric(df[column], errors="coerce")
            df.attrs["source_metadata"] = {
                "actual_instrument": ticker_symbol,
                "is_proxy": is_proxy,
                "source_received_at": received_at,
                "nominal_options_delay_minutes": 15,
                "quote_freshness": "unknown; last trade is not a bid/ask timestamp",
                "open_interest_frequency": "daily",
                "open_interest_asof": None,
            }
            logger.info(f"Fetched {len(df)} contracts for {underlying} exp {target_exp}")

            return df

        except SymbolNotFoundError:
            raise
        except Exception as e:
            logger.error(f"Error fetching options chain: {e}")
            raise ValueError(f"Failed to fetch options chain: {e}") from e

    def filter_0dte_contracts(
        self,
        df: pd.DataFrame,
        target_date: date | None = None,
    ) -> pd.DataFrame:
        """
        Filter options chain to only include 0DTE contracts.

        Args:
            df: Options chain DataFrame.
            target_date: The target expiration date (defaults to today).

        Returns:
            Filtered DataFrame with only 0DTE contracts.
        """
        if df.empty:
            return df

        # Convert expiration column to date
        df = df.copy()
        df["expiration_date"] = pd.to_datetime(df["expiration"]).dt.date

        if target_date is None:
            # If no target date is forced, just use the nearest expiration we actually fetched
            # This allows weekend queries to naturally use Monday's data seamlessly
            target_date = df["expiration_date"].min()

        # Filter to target date
        mask = df["expiration_date"] == target_date
        filtered_df = df[mask].copy()

        if len(filtered_df) < len(df):
            logger.debug(f"Filtered to {len(filtered_df)} 0DTE contracts (from {len(df)} total)")

        return filtered_df.drop(columns=["expiration_date"])

    def filter_strike_range(
        self,
        df: pd.DataFrame,
        spot_price: float,
        range_percent: float = STRIKE_RANGE_PERCENT,
    ) -> pd.DataFrame:
        """
        Filter options chain to strikes within range of spot price.

        Args:
            df: Options chain DataFrame.
            spot_price: Current spot price of underlying.
            range_percent: Percentage range around spot (default: 0.20 = ±20%).

        Returns:
            Filtered DataFrame.
        """
        if df.empty:
            return df

        min_strike = spot_price * (1 - range_percent)
        max_strike = spot_price * (1 + range_percent)

        mask = (df["strike"] >= min_strike) & (df["strike"] <= max_strike)
        filtered_df = df[mask].copy()

        if len(filtered_df) < len(df):
            logger.debug(
                f"Filtered to {len(filtered_df)} strikes within "
                f"±{range_percent * 100:.0f}% of spot (from {len(df)})"
            )

        return filtered_df

    @staticmethod
    def use_quoted_volatility(df: pd.DataFrame, spot_price: float) -> pd.DataFrame:
        """Replace Yahoo's volatility, which mixes delayed quotes with a live index price."""
        if df.empty:
            return df

        # Yahoo does not time its quotes. The newest trade in the chain is the closest evidence.
        trades = pd.to_datetime(df["last_trade_at"], utc=True, errors="coerce")
        quoted_at = trades.max()
        if pd.isna(quoted_at):
            return df
        expires_at = session_close(date.fromisoformat(df["expiration"].iloc[0]))
        years = (expires_at - quoted_at).total_seconds() / (365.25 * 24 * 3600)

        volatility = volatility_from_quotes(df, spot_price=spot_price, years=years)
        if volatility is None:
            logger.warning("Kept Yahoo's own volatility: too few two-sided quotes to replace it")
            return df

        repaired = df.assign(implied_vol=volatility)
        repaired.attrs["source_metadata"] = {
            **df.attrs.get("source_metadata", {}),
            "implied_vol_method": IMPLIED_VOL_METHOD,
        }
        return repaired

    async def get_options_chain_for_gex(
        self,
        underlying: str = "SPX",
    ) -> tuple[pd.DataFrame, float]:
        """
        Get filtered options chain ready for GEX calculation.

        This is the main entry point for data acquisition.
        Note: Greeks must be calculated separately as yfinance doesn't provide them.

        Args:
            underlying: The underlying symbol.

        Returns:
            Tuple of (options DataFrame, spot price).
        """
        # Get spot price
        spot_price = await self.get_spot_price(underlying)
        logger.info(f"Got spot price: {spot_price}")

        # Get options chain
        df = await self.get_options_chain_snapshot(underlying)

        if df.empty:
            logger.warning("Empty options chain returned")
            return pd.DataFrame(), spot_price

        # Filter to 0DTE
        df = self.filter_0dte_contracts(df)
        df = self.use_quoted_volatility(df, spot_price)

        # Filter strike range
        df = self.filter_strike_range(df, spot_price)

        logger.info(f"Prepared {len(df)} contracts for GEX calculation")

        return df, spot_price

    async def close(self) -> None:
        """Close the client (no-op for yfinance)."""
        pass
