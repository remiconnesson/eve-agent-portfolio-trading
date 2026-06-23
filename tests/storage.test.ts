import assert from "node:assert/strict";
import { mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";

import { applyResearchCycle } from "../agent/lib/portfolio.js";
import {
  localPortfolioEnvelopeSchema,
  ticker,
} from "../agent/lib/schemas.js";
import {
  commitPortfolioCycle,
  readPortfolioRecord,
} from "../agent/lib/storage.js";

test("persists a complete cycle to the local paper-portfolio record", async () => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "eve-portfolio-"));
  const filePath = path.join(directory, "portfolio.json");
  const previous = {
    databaseUrl: process.env.DATABASE_URL,
    initialCash: process.env.PORTFOLIO_INITIAL_CASH_USD,
    localPath: process.env.PORTFOLIO_LOCAL_DATA_PATH,
    vercel: process.env.VERCEL,
    watchlist: process.env.PORTFOLIO_WATCHLIST_JSON,
  };

  delete process.env.DATABASE_URL;
  delete process.env.VERCEL;
  process.env.PORTFOLIO_INITIAL_CASH_USD = "25000";
  process.env.PORTFOLIO_LOCAL_DATA_PATH = filePath;
  process.env.PORTFOLIO_WATCHLIST_JSON = "[]";

  try {
    const record = await readPortfolioRecord(5);
    const applied = applyResearchCycle({
      cycle: {
        decisions: [
          {
            action: "HOLD",
            confidence: 30,
            evidence: [
              {
                kind: "unavailable",
                reason: "Structured market data is not configured for the test.",
                topic: "Market data",
              },
            ],
            rationale:
              "No trade is appropriate because current market evidence is unavailable.",
            thesisUpdate: null,
            ticker: ticker("MSFT"),
          },
        ],
        keyMarketContext:
          "Market context is unavailable in this deterministic storage test.",
        notesForFuture: [
          {
            note: "Retry market research after structured data is configured.",
            revisitOn: null,
            ticker: ticker("MSFT"),
          },
        ],
        portfolioSummary:
          "The test portfolio is entirely in cash with no open positions.",
        portfolioVersion: record.portfolio.version,
        startedAt: "2026-06-23T14:55:00.000Z",
      },
      marketGate: {
        kind: "unavailable",
        observedAt: "2026-06-23T15:00:00.000Z",
        reason: "FINNHUB_API_KEY is not configured.",
      },
      now: new Date("2026-06-23T15:00:00.000Z"),
      portfolio: record.portfolio,
      quotes: [],
    });

    const commit = await commitPortfolioCycle(applied);
    assert.equal(commit.kind, "committed");

    const reloaded = await readPortfolioRecord(5);
    assert.equal(reloaded.portfolio.cashCents, 2_500_000);
    assert.equal(reloaded.portfolio.version, 1);
    assert.equal(reloaded.history.length, 1);
    assert.equal(reloaded.history[0]?.decisions[0]?.result.kind, "no_action");

    const rawSerialized: unknown = JSON.parse(
      await readFile(filePath, "utf8"),
    );
    const serialized = localPortfolioEnvelopeSchema.parse(rawSerialized);
    assert.equal(serialized.portfolio.version, 1);
    assert.equal(serialized.cycles.length, 1);
  } finally {
    if (previous.databaseUrl === undefined) delete process.env.DATABASE_URL;
    else process.env.DATABASE_URL = previous.databaseUrl;
    if (previous.initialCash === undefined)
      delete process.env.PORTFOLIO_INITIAL_CASH_USD;
    else process.env.PORTFOLIO_INITIAL_CASH_USD = previous.initialCash;
    if (previous.localPath === undefined)
      delete process.env.PORTFOLIO_LOCAL_DATA_PATH;
    else process.env.PORTFOLIO_LOCAL_DATA_PATH = previous.localPath;
    if (previous.vercel === undefined) delete process.env.VERCEL;
    else process.env.VERCEL = previous.vercel;
    if (previous.watchlist === undefined)
      delete process.env.PORTFOLIO_WATCHLIST_JSON;
    else process.env.PORTFOLIO_WATCHLIST_JSON = previous.watchlist;
    await rm(directory, { force: true, recursive: true });
  }
});
