<p align="center">
  <a href="https://rehedge.in"><img src="assets/banner.svg" alt="Rehedge. Push the price. Dealers push back." width="100%"></a>
</p>

<p align="center">
  <a href="https://rehedge.in"><strong>rehedge.in</strong></a> &nbsp;·&nbsp;
  <a href="#install">Install</a> &nbsp;·&nbsp;
  <a href="#what-you-can-see">What you can see</a> &nbsp;·&nbsp;
  <a href="#before-you-trust-a-number">Before you trust a number</a> &nbsp;·&nbsp;
  <a href="#work-on-the-code">Work on the code</a>
</p>

When the S&P 500 moves, option dealers have to trade to stay hedged. Near some prices that trading slows the move down. Near others it speeds it up. Rehedge estimates which is which, strike by strike, and plots it beside the price. This is dealer gamma exposure (GEX) for same-day (0DTE) SPX options.

Around it is a set of tools for studying the same market: a gamma map that prices every contract at every price and time left in the session, a Hawkes model of how fast calls and puts trade, the volatility smile, and backtests on sessions the app has recorded. Point at any name in the app to see what it means.

Free for personal use. It runs on your own computer and needs no account.

<p align="center">
  <img src="assets/app.gif" alt="Rehedge in demo mode: gamma by strike beside the day's price, a name explained by pointing at it, the gamma map followed to the close, then the volatility smile." width="100%">
</p>

## Install

**Desktop app**, for Linux and macOS:

```bash
curl -fsSL https://rehedge.in/install.sh | sh -s -- --desktop
```

**In your browser**, on Linux, macOS and Windows. This adds a `rehedge` command that starts the app and opens it:

```bash
# Linux and macOS
curl -fsSL https://rehedge.in/install.sh | sh
```

```powershell
# Windows, in PowerShell
irm https://rehedge.in/install.ps1 | iex
```

```bat
:: Windows, in Command Prompt
powershell -c "irm https://rehedge.in/install.ps1 | iex"
```

<p align="center">
  <img src="assets/install.gif" alt="The installer in a terminal. As it downloads, a gold price line crosses a map of the trading day and lights up blue and orange gamma behind it. Then an update: the big version number 0.9.1 rolls over to a gold 0.9.2, like an odometer. Waiting is sped up." width="756">
</p>

To update, run the same command again. If you already have the latest version it says so and stops. On Ubuntu and Debian the desktop app updates with the rest of your system instead, through `apt`, when the installer says so. You can read the scripts first, [install.sh](scripts/install.sh) and [install.ps1](scripts/install.ps1), or download the app from [GitHub Releases](https://github.com/puneet-chandna/rehedge/releases).

Market closed, or new to this? In the app, press <kbd>D</kbd> for demo data and <kbd>?</kbd> for a glossary.

## What you can see

| Page | The question it answers |
| :-- | :-- |
| **Dashboard** | Where would hedging hold the price, and where would it push? Gamma by strike beside today's price, the zero-gamma level where it flips, and an alert when net GEX passes a level you set. |
| **Dealer flows** | Where could the price go from here, and what would dealers have to trade on the way? The gamma map shows the rest of the session as time across and price up: blue where hedging would absorb a move, orange where it would push it along. Below it, a Hawkes model shows how fast calls and puts trade against their usual pace and how much of that is echo of earlier trades, and a curve shows what dealers would trade if the price stood still (charm). |
| **Analytics** | What is the market paying for downside versus upside? The volatility smile and price history for SPY, QQQ and IWM. |
| **Backtest** | Would trading the index on net GEX have worked? Test your own levels on days the app has recorded, with fees and slippage. |

## Before you trust a number

> [!IMPORTANT]
> This is a research and learning tool, not financial advice. Same-day options can lose all their value within minutes.

- **Dealers are assumed to be long calls and short puts.** Open interest does not say who holds what, so the real position can differ, or even be the opposite.
- **Yahoo Finance is the default, with SPY standing in for SPX.** SPY prices and strikes are multiplied by 10. With your own Tradier key the app reads SPX and SPXW options directly.
- **Free quotes run about 15 minutes late**, and open interest changes once a day. The app names its source and capture time on every screen.

The [dashboard guide](docs/UNDERSTANDING_GEX_DASHBOARD.md#data-delays-and-the-spy-proxy) explains each reading. The [architecture guide](docs/ARCHITECTURE.md#gex-calculation-logic) has the full calculation.

<details>
<summary><strong>Use Tradier instead of Yahoo Finance</strong></summary>

Put `TRADIER_API_KEY=...` in a file named `.env` in the data folder that `rehedge` prints when it starts, then start it again and choose Tradier at the top. When you run from source, that file is `backend/.env`. `DATA_PROVIDER=tradier` makes it the default.

</details>

## Work on the code

You need Python 3.12 or 3.13, Node.js 20 or newer with pnpm, and Bash 5.1 or newer. On Windows without WSL, follow the [PowerShell setup](docs/LOCAL_DEVELOPMENT.md#native-windows-powershell).

```bash
git clone https://github.com/puneet-chandna/rehedge.git
cd rehedge
python3 -m venv backend/.venv
backend/.venv/bin/python -m pip install -r backend/requirements.txt
pnpm --dir frontend install --frozen-lockfile
./scripts/setup_env.sh
./scripts/dev.sh
```

Then open [localhost:3000](http://localhost:3000), or [localhost:8000/docs](http://localhost:8000/docs) for the API. It uses SQLite unless you choose PostgreSQL, so there is no database to set up. <kbd>Ctrl</kbd> <kbd>C</kbd> stops everything, and the log is in `.local-run/dev.log`.

<details>
<summary><strong>Run the checks</strong></summary>

```bash
(cd backend && .venv/bin/python -m ruff check .)
(cd backend && .venv/bin/python -m pytest -q -m "not integration")
pnpm --dir frontend lint
pnpm --dir frontend test:run
pnpm --dir frontend exec tsc --noEmit
```

Tests marked `integration` call live data providers, so they run separately. There are more in [development checks](docs/LOCAL_DEVELOPMENT.md#development-checks).

</details>

| To | Read |
| :-- | :-- |
| Set it up another way | [Local development](docs/LOCAL_DEVELOPMENT.md) · [Deployment](docs/DEPLOYMENT.md) |
| Understand how it works | [Architecture](docs/ARCHITECTURE.md) · [API](docs/API.md) · [PostgreSQL schema](docs/POSTGRES_SCHEMA.md) |
| Check its accuracy and speed | [Benchmarks](docs/BENCHMARKS.md) · [Known bugs](docs/bugs.md) |
| Help | [Contributing](CONTRIBUTING.md) · [Plan](docs/PROVIDER_INTEGRATION_PLAN.md) · [Releases](docs/RELEASING.md) |

Formerly `0DTE-dealer-gamma`, renamed in December 2026. Old repository links redirect here.

## License

Rehedge is source-available, not open source. Under the [PolyForm Noncommercial License 1.0.0](LICENSE) you can use it for any noncommercial purpose the license allows, such as personal study, research and testing.

Commercial use needs a separate written license from Puneet Chandna and Gunjana Sahoo. That includes paid products, hosted services and use in revenue-generating work. [Commercial licensing](COMMERCIAL-LICENSING.md) has the details, and [NOTICE](NOTICE) says who owns the code. To ask for a license, write to `contact@puneetchandna.com`.

## Contributing and security

Issues and pull requests are welcome, and [CONTRIBUTING.md](CONTRIBUTING.md) explains how. Contributions come under the same license, with no CLA to sign.

Found a security problem? Please write to `contact@puneetchandna.com` instead of opening a public issue. [SECURITY.md](SECURITY.md) says what to include. For anything else, see [SUPPORT.md](SUPPORT.md).
