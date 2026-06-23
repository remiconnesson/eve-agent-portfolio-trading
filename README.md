# Paper portfolio research agent

An Eve agent that reviews a US equity paper portfolio during regular market hours, researches holdings and watchlist names, applies code-level risk limits, and records every decision. It has no brokerage integration and cannot place a real trade.

The root page is a read-only portfolio dashboard. It shows live market status, NAV, cash, holdings, allocation, risk limits, the watchlist, and recent recorded cycles without exposing a public agent trigger.

## Configure

Copy `.env.example` to `.env` and set:

- `FINNHUB_API_KEY` for market status, quotes, company news, analyst recommendation counts, and earnings surprises.
- `SEC_USER_AGENT` with an application name and contact email for SEC EDGAR requests.
- `DATABASE_URL` for durable Neon storage on Vercel. Local development uses `.data/portfolio-state.json` when this is absent.
- `PORTFOLIO_INITIAL_CASH_USD` and `PORTFOLIO_WATCHLIST_JSON` before the first portfolio read. Later watchlist or risk-limit changes go through the approval-gated `configure_portfolio` tool.

The default limits are a 15% maximum position, 35% maximum sector exposure, 5% maximum single trade, 10% minimum cash, 12 positions, and 70 minimum confidence for a trade.

## Run

```sh
pnpm dev
```

In another terminal, dispatch one cycle without waiting for the cron:

```sh
curl -X POST http://localhost:3000/eve/v1/dev/schedules/market-hours-cycle
```

Preview the complete production build:

```sh
pnpm build:eve
pnpm build
pnpm start
```

The schedule fires every 30 minutes across a UTC window that covers 09:30 to 16:00 America/New_York in both daylight-saving regimes. `get_market_status` stops early, late, weekend, and holiday runs.

## Verify

```sh
pnpm check
pnpm info --json
```

`pnpm check` runs the typecheck, unit tests, and Eve build. Production requires durable storage. The app refuses to use the local JSON fallback on Vercel.
