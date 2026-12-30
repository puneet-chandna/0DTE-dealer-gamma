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

When the S&P 500 moves, option dealers have to trade to stay hedged. Near some prices that trading slows the move down. Near others it speeds it up. Rehedge works out which is which from today's options, strike by strike, and draws it beside the price. The name for this is dealer gamma exposure, or GEX, and Rehedge shows it for SPX options that expire today (0DTE).

It is free for personal use, runs on your own computer, and needs no account.

<p align="center">
  <img src="assets/app.gif" alt="Rehedge in demo mode: reading strikes beside the day's price, moving the price to see what dealers would do, then the volatility smile." width="100%">
</p>

## Install

**The desktop app**, for Linux and macOS:

```bash
curl -fsSL https://rehedge.in/install.sh | sh -s -- --desktop
```

<p align="center">
  <img src="assets/install.gif" alt="The installer in a terminal. A gold price line crosses the screen as it downloads, lighting blue and orange gamma as it passes. Waiting is sped up." width="100%">
</p>

**In your browser**, on any system. This adds a `rehedge` command that starts the app and opens it:

```bash
# Linux and macOS
curl -fsSL https://rehedge.in/install.sh | sh
```

```powershell
# Windows
irm https://rehedge.in/install.ps1 | iex
```

To update, run the same command again. On Ubuntu and Debian the desktop app updates with the rest of your system instead, through `apt`, when the installer says so. You can read the scripts first, [install.sh](scripts/install.sh) and [install.ps1](scripts/install.ps1), or download a file from the [releases page](https://github.com/puneet-chandna/rehedge/releases).

New to this? Press <kbd>D</kbd> in the app for made-up data that works at any hour, and <kbd>?</kbd> for what each word means.

## What you can see

| Page | The question it answers |
| :-- | :-- |
| **Dashboard** | Where would hedging hold the price, and where would it push? Gamma by strike beside today's price, the level where it flips, and an alert when it passes a number you choose. |
| **Dealer flows** | If the price moved 30 points, what would dealers have to buy or sell? And how much does the clock change that? |
| **Analytics** | What is the market paying for a fall against a rise? The volatility smile and price history for SPY, QQQ and IWM. |
| **Backtest** | Would trading on this have worked? Run it on days the app has recorded, with fees and slippage. |

## Before you trust a number

> [!IMPORTANT]
> This is a research and learning tool, not financial advice. Same-day options can lose all their value within minutes.

- **Dealers are assumed to be long calls and short puts.** Open interest does not say who holds what, so the real position can differ, or even be the opposite.
- **Yahoo Finance is the default, and SPX comes from SPY.** Its SPY options are scaled by 10. With your own Tradier key the app reads SPX and SPXW options directly.
- **Free quotes run about 15 minutes late**, and open interest changes once a day. The app names its source and capture time on every screen.

The [dashboard guide](docs/UNDERSTANDING_GEX_DASHBOARD.md#data-delays-and-the-spy-proxy) explains each reading, and the [calculations](docs/ARCHITECTURE.md#gex-calculation-logic) are written out.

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

Then open [localhost:3000](http://localhost:3000), or [localhost:8000/docs](http://localhost:8000/docs) for the API. It stores its data in SQLite, so there is no database to set up. <kbd>Ctrl</kbd> <kbd>C</kbd> stops everything, and the log is in `.local-run/dev.log`.

<details>
<summary><strong>Run the checks</strong></summary>

```bash
(cd backend && .venv/bin/python -m ruff check .)
(cd backend && .venv/bin/python -m pytest -q -m "not integration")
pnpm --dir frontend lint
pnpm --dir frontend test:run
pnpm --dir frontend exec tsc --noEmit
```

Tests marked `integration` ask the live data providers, so they run separately. There are more in [development checks](docs/LOCAL_DEVELOPMENT.md#development-checks).

</details>

| To | Read |
| :-- | :-- |
| Set it up another way | [Local development](docs/LOCAL_DEVELOPMENT.md) · [Deployment](docs/DEPLOYMENT.md) |
| Understand how it works | [Architecture](docs/ARCHITECTURE.md) · [API](docs/API.md) · [Database](docs/POSTGRES_SCHEMA.md) |
| Check its accuracy and speed | [Benchmarks](docs/BENCHMARKS.md) · [Known bugs](docs/bugs.md) |
| Help | [Contributing](CONTRIBUTING.md) · [Plan](docs/PROVIDER_INTEGRATION_PLAN.md) · [Releases](docs/RELEASING.md) |

Rehedge was called 0DTE-dealer-gamma until December 2026. Old links lead here.

## License and Commercial Use

This project is `source-available`, not open source.

- Public license: [PolyForm Noncommercial 1.0.0](LICENSE)
- Ownership notice: [NOTICE](NOTICE)
- Commercial-use policy: [COMMERCIAL-LICENSING.md](COMMERCIAL-LICENSING.md)
- Commercial licensing contact: `puneetchandna21@gmail.com`

The public license allows personal study, research, testing, and other noncommercial uses
allowed by the license text. Commercial use, monetized services, business deployment,
commercial derivatives, and other revenue-generating use cases require a separate written
license from Puneet Chandna and Gunjana Sahoo.

## Contributing

Issues and pull requests are welcome. Contributions are submitted under the repository's
license terms, and no separate CLA is required.

See [CONTRIBUTING.md](CONTRIBUTING.md) for the workflow and contribution expectations.

## Security

Please report security vulnerabilities privately to `puneetchandna21@gmail.com` rather
than opening a public issue.

See [SECURITY.md](SECURITY.md) for reporting guidance and [SUPPORT.md](SUPPORT.md) for
general support routing.
