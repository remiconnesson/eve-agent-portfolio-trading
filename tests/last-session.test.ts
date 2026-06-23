import assert from "node:assert/strict";
import test from "node:test";

import {
  backfillMarker,
  prepareLastSessionBackfill,
} from "../agent/lib/last-session.js";
import type { FinnhubMarketStatus } from "../agent/lib/market-data.js";
import { createInitialPortfolio } from "../agent/lib/portfolio.js";
import {
  moneyCents,
  type LastSessionCycleInput,
  type QuoteMark,
  ticker,
} from "../agent/lib/schemas.js";

const closeAt = "2026-06-22T20:00:00.000Z";
const now = new Date("2026-06-23T11:35:00.000Z");

function portfolio() {
  return createInitialPortfolio({
    cashCents: moneyCents(10_000_000),
    constraints: {
      maxPositionBps: 1_500,
      maxPositions: 12,
      maxSectorBps: 3_500,
      maxSingleTradeBps: 500,
      minCashBps: 1_000,
      minTradeConfidence: 70,
    },
    now: new Date("2026-06-23T10:50:00.000Z"),
    watchlist: [
      {
        sector: "Information Technology",
        thesis: null,
        ticker: ticker("MSFT"),
      },
      {
        sector: "Financials",
        thesis: null,
        ticker: ticker("JPM"),
      },
    ],
  });
}

function sourceEvidence(input: {
  readonly summary: string;
  readonly ticker: "JPM" | "MSFT";
}): LastSessionCycleInput["decisions"][number]["evidence"][number] {
  return {
    kind: "source",
    observedAt: now.toISOString(),
    publishedAt: "2026-06-01T00:00:00.000Z",
    source: "Finnhub",
    summary: input.summary,
    title: `${input.ticker} structured market context`,
    url: `https://finnhub.io/api/v1/stock/recommendation?symbol=${input.ticker}`,
  };
}

function cycle(): LastSessionCycleInput {
  return {
    decisions: [
      {
        action: "BUY",
        confidence: 78,
        evidence: [
          sourceEvidence({
            summary:
              "The June recommendation snapshot showed a large positive analyst skew.",
            ticker: "MSFT",
          }),
        ],
        rationale:
          "A small paper position is supported by the dated recommendation context and remains below every configured exposure limit.",
        shares: 10,
        thesisUpdate:
          "Maintain while earnings delivery supports the cloud and AI demand thesis; reassess on a material guidance cut.",
        ticker: ticker("MSFT"),
      },
      {
        action: "BUY",
        confidence: 74,
        evidence: [
          sourceEvidence({
            summary:
              "The latest completed quarter exceeded the consensus earnings estimate.",
            ticker: "JPM",
          }),
        ],
        rationale:
          "A small paper position is supported by the completed earnings beat and remains below every configured exposure limit.",
        shares: 12,
        thesisUpdate:
          "Maintain while earnings resilience and credit quality remain intact; reassess if loss provisions rise materially.",
        ticker: ticker("JPM"),
      },
    ],
    keyMarketContext:
      "The two watchlist names ended the completed session with divergent price action and dated fundamental support.",
    notesForFuture: [
      {
        note: "Recheck both positions during the next regular-session research cycle.",
        revisitOn: "2026-06-23",
        ticker: null,
      },
    ],
    portfolioSummary:
      "The portfolio was fully in cash before the historical paper allocation.",
    portfolioVersion: 0,
  };
}

function quotes(): readonly QuoteMark[] {
  return [
    {
      asOf: closeAt,
      priceCents: moneyCents(36_734),
      source: "Finnhub",
      ticker: ticker("MSFT"),
    },
    {
      asOf: closeAt,
      priceCents: moneyCents(33_148),
      source: "Finnhub",
      ticker: ticker("JPM"),
    },
  ];
}

const preMarket: FinnhubMarketStatus = {
  exchange: "US",
  holiday: null,
  isOpen: false,
  session: "pre-market",
  t: 1_782_213_659,
  timezone: "America/New_York",
};

test("prepares two historical BUYs using one verified completed close", () => {
  const result = prepareLastSessionBackfill({
    cycle: cycle(),
    history: [],
    marketStatus: preMarket,
    now,
    portfolio: portfolio(),
    quotes: quotes(),
  });

  assert.equal(result.kind, "ready");
  if (result.kind !== "ready") return;

  assert.equal(result.closeAt, closeAt);
  assert.equal(result.applied.portfolio.version, 1);
  assert.equal(result.applied.portfolio.cashCents, 9_234_884);
  assert.deepEqual(
    result.applied.portfolio.positions.map((position) => [
      position.ticker,
      position.shares,
    ]),
    [
      ["MSFT", 10],
      ["JPM", 12],
    ],
  );
  assert.equal(result.applied.portfolio.updatedAt, now.toISOString());
  assert.equal(result.applied.cycle.completedAt, closeAt);
  assert.deepEqual(
    result.applied.cycle.decisions.map((decision) => decision.result.kind),
    ["applied", "applied"],
  );
  assert.ok(
    result.applied.cycle.notesForFuture.some((note) =>
      note.note.includes(backfillMarker(closeAt)),
    ),
  );
});

test("returns the recorded cycle when the same close is replayed", () => {
  const first = prepareLastSessionBackfill({
    cycle: cycle(),
    history: [],
    marketStatus: preMarket,
    now,
    portfolio: portfolio(),
    quotes: quotes(),
  });
  assert.equal(first.kind, "ready");
  if (first.kind !== "ready") return;

  const second = prepareLastSessionBackfill({
    cycle: cycle(),
    history: [first.applied.cycle],
    marketStatus: preMarket,
    now,
    portfolio: first.applied.portfolio,
    quotes: quotes(),
  });

  assert.equal(second.kind, "already_recorded");
  if (second.kind !== "already_recorded") return;
  assert.equal(second.cycle.id, first.applied.cycle.id);
});

test("rejects a backfill outside the following pre-market", () => {
  const result = prepareLastSessionBackfill({
    cycle: cycle(),
    history: [],
    marketStatus: { ...preMarket, isOpen: true, session: "regular" },
    now,
    portfolio: portfolio(),
    quotes: quotes(),
  });

  assert.equal(result.kind, "rejected");
  if (result.kind !== "rejected") return;
  assert.match(result.reason, /only during the following pre-market/u);
});

test("rejects quotes that do not share one close timestamp", () => {
  const mismatchedQuotes = quotes().map((quote) =>
    quote.ticker === "JPM"
      ? { ...quote, asOf: "2026-06-22T19:59:00.000Z" }
      : quote,
  );
  const result = prepareLastSessionBackfill({
    cycle: cycle(),
    history: [],
    marketStatus: preMarket,
    now,
    portfolio: portfolio(),
    quotes: mismatchedQuotes,
  });

  assert.equal(result.kind, "rejected");
  if (result.kind !== "rejected") return;
  assert.match(result.reason, /do not share one completed-session close/u);
});

test("does not return a committable result when every decision is HOLD", () => {
  const holdCycle: LastSessionCycleInput = {
    ...cycle(),
    decisions: cycle().decisions.map(
      (decision): LastSessionCycleInput["decisions"][number] => ({
        action: "HOLD",
        confidence: decision.confidence,
        evidence: decision.evidence,
        rationale:
          "The dated evidence does not justify moving capital in this historical paper cycle.",
        thesisUpdate: null,
        ticker: decision.ticker,
      }),
    ),
  };
  const result = prepareLastSessionBackfill({
    cycle: holdCycle,
    history: [],
    marketStatus: preMarket,
    now,
    portfolio: portfolio(),
    quotes: quotes(),
  });

  assert.equal(result.kind, "rejected");
  if (result.kind !== "rejected") return;
  assert.match(result.reason, /produced no applied trades/u);
});
