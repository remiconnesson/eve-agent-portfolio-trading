import path from "node:path";

import { z } from "zod";

import {
  moneyCents,
  portfolioConstraintsSchema,
  watchlistEntrySchema,
  type WatchlistEntry,
} from "./schemas";

const positiveUsdSchema = z.coerce.number().positive().max(1_000_000_000);
const watchlistSchema = z.array(watchlistEntrySchema).max(100);

export function optionalEnv(name: string): string | undefined {
  const value = process.env[name]?.trim();
  return value ? value : undefined;
}

export function isNeonConfigured(): boolean {
  return Boolean(optionalEnv("DATABASE_URL"));
}

export function isHostedWithoutDurableStorage(): boolean {
  return process.env.VERCEL === "1" && !isNeonConfigured();
}

export function localPortfolioPath(): string {
  return path.resolve(
    /* turbopackIgnore: true */
    optionalEnv("PORTFOLIO_LOCAL_DATA_PATH") ??
      ".data/portfolio-state.json",
  );
}

export function initialCashCents() {
  const dollars = positiveUsdSchema.parse(
    optionalEnv("PORTFOLIO_INITIAL_CASH_USD") ?? "100000",
  );
  return moneyCents(dollars * 100);
}

export function initialWatchlist(): readonly WatchlistEntry[] {
  const configured = optionalEnv("PORTFOLIO_WATCHLIST_JSON");
  if (!configured) return [];

  const parsed: unknown = JSON.parse(configured);
  return watchlistSchema.parse(parsed);
}

export function defaultConstraints() {
  return portfolioConstraintsSchema.parse({
    maxPositionBps: 1_500,
    maxPositions: 12,
    maxSectorBps: 3_500,
    maxSingleTradeBps: 500,
    minCashBps: 1_000,
    minTradeConfidence: 70,
  });
}

export function finnhubApiKey(): string | undefined {
  return optionalEnv("FINNHUB_API_KEY");
}

export function secUserAgent(): string | undefined {
  return optionalEnv("SEC_USER_AGENT");
}
