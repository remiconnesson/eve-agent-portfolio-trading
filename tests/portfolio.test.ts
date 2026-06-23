import assert from "node:assert/strict";
import test from "node:test";

import {
  applyResearchCycle,
  createInitialPortfolio,
} from "../agent/lib/portfolio.js";
import {
  moneyCents,
  type DecisionInput,
  type MarketGate,
  type Portfolio,
  type QuoteMark,
  type ResearchCycleInput,
  ticker,
} from "../agent/lib/schemas.js";

const now = new Date("2026-06-23T15:00:00.000Z");

function createPortfolio(): Portfolio {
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
    now: new Date("2026-06-23T14:00:00.000Z"),
    watchlist: [
      {
        sector: "Information Technology",
        thesis: null,
        ticker: ticker("MSFT"),
      },
      {
        sector: "Information Technology",
        thesis: null,
        ticker: ticker("AAPL"),
      },
    ],
  });
}

function evidence(): DecisionInput["evidence"][number] {
  return {
    kind: "source",
    observedAt: "2026-06-23T14:58:00.000Z",
    publishedAt: "2026-06-23T13:00:00.000Z",
    source: "Issuer IR",
    summary: "The issuer reaffirmed its full-year operating guidance.",
    title: "Quarterly trading update",
    url: "https://example.com/investors/update",
  };
}

function cycle(
  portfolio: Portfolio,
  decisions: readonly DecisionInput[],
): ResearchCycleInput {
  return {
    decisions: [...decisions],
    keyMarketContext:
      "The regular US session is open and broad indices are mixed.",
    notesForFuture: [],
    portfolioSummary:
      "The portfolio starts fully in cash with no open positions.",
    portfolioVersion: portfolio.version,
    startedAt: "2026-06-23T14:55:00.000Z",
  };
}

function buyDecision(input?: {
  readonly confidence?: number;
  readonly shares?: number;
}): DecisionInput {
  return {
    action: "BUY",
    confidence: input?.confidence ?? 80,
    evidence: [evidence()],
    rationale:
      "Fresh issuer guidance supports the stored thesis at the current paper price.",
    shares: input?.shares ?? 20,
    thesisUpdate:
      "Guidance remains intact; invalidate if management cuts the full-year outlook.",
    ticker: ticker("MSFT"),
  };
}

const openGate: MarketGate = {
  kind: "open",
  observedAt: "2026-06-23T14:59:30.000Z",
  session: "regular",
};

const msftQuote: QuoteMark = {
  asOf: "2026-06-23T14:59:00.000Z",
  priceCents: moneyCents(10_000),
  source: "Finnhub",
  ticker: ticker("MSFT"),
};

test("applies a BUY that passes every portfolio constraint", () => {
  const portfolio = createPortfolio();
  const result = applyResearchCycle({
    cycle: cycle(portfolio, [buyDecision()]),
    marketGate: openGate,
    now,
    portfolio,
    quotes: [msftQuote],
  });

  assert.equal(result.portfolio.cashCents, 9_800_000);
  assert.equal(result.portfolio.positions[0]?.shares, 20);
  assert.equal(result.cycle.decisions[0]?.result.kind, "applied");
  assert.equal(result.portfolio.version, 1);
});

test("rejects a BUY that exceeds the single-trade and position caps", () => {
  const portfolio = createPortfolio();
  const result = applyResearchCycle({
    cycle: cycle(portfolio, [buyDecision({ shares: 200 })]),
    marketGate: openGate,
    now,
    portfolio,
    quotes: [msftQuote],
  });

  assert.equal(result.portfolio.cashCents, portfolio.cashCents);
  assert.equal(result.portfolio.positions.length, 0);
  assert.equal(result.cycle.decisions[0]?.result.kind, "rejected");
  assert.match(
    result.cycle.decisions[0]?.portfolioImpact ?? "",
    /maximum single-trade size/u,
  );
});

test("rejects trading below the confidence threshold", () => {
  const portfolio = createPortfolio();
  const result = applyResearchCycle({
    cycle: cycle(portfolio, [buyDecision({ confidence: 60 })]),
    marketGate: openGate,
    now,
    portfolio,
    quotes: [msftQuote],
  });

  assert.equal(result.cycle.decisions[0]?.result.kind, "rejected");
  assert.match(
    result.cycle.decisions[0]?.portfolioImpact ?? "",
    /below the 70 trade threshold/u,
  );
  assert.equal(result.portfolio.watchlist[0]?.thesis, null);
});

test("rejects a trade when the regular market is closed", () => {
  const portfolio = createPortfolio();
  const result = applyResearchCycle({
    cycle: cycle(portfolio, [buyDecision()]),
    marketGate: {
      kind: "closed",
      observedAt: "2026-06-23T21:30:00.000Z",
      reason: "Reported session is post-market.",
    },
    now,
    portfolio,
    quotes: [msftQuote],
  });

  assert.equal(result.cycle.decisions[0]?.result.kind, "rejected");
  assert.equal(result.portfolio.positions.length, 0);
});

test("records HOLD without a quote or sourced evidence", () => {
  const portfolio = createPortfolio();
  const hold: DecisionInput = {
    action: "HOLD",
    confidence: 40,
    evidence: [
      {
        kind: "unavailable",
        reason: "The market-data provider is temporarily unavailable.",
        topic: "Current quote",
      },
    ],
    rationale:
      "Evidence is incomplete, so capital should not move during this cycle.",
    thesisUpdate: null,
    ticker: ticker("MSFT"),
  };
  const result = applyResearchCycle({
    cycle: cycle(portfolio, [hold]),
    marketGate: {
      kind: "unavailable",
      observedAt: "2026-06-23T15:00:00.000Z",
      reason: "Market status provider unavailable.",
    },
    now,
    portfolio,
    quotes: [],
  });

  assert.equal(result.cycle.decisions[0]?.result.kind, "no_action");
  assert.equal(result.portfolio.cashCents, portfolio.cashCents);
});

test("rejects every duplicate ticker decision before applying either", () => {
  const portfolio = createPortfolio();
  const result = applyResearchCycle({
    cycle: cycle(portfolio, [buyDecision(), buyDecision({ shares: 10 })]),
    marketGate: openGate,
    now,
    portfolio,
    quotes: [msftQuote],
  });

  assert.equal(result.portfolio.positions.length, 0);
  assert.deepEqual(
    result.cycle.decisions.map((decision) => decision.result.kind),
    ["rejected", "rejected"],
  );
});

test("rejects a stale portfolio version", () => {
  const portfolio = createPortfolio();
  const staleCycle = cycle(portfolio, [buyDecision()]);

  assert.throws(
    () =>
      applyResearchCycle({
        cycle: { ...staleCycle, portfolioVersion: 9 },
        marketGate: openGate,
        now,
        portfolio,
        quotes: [msftQuote],
      }),
    /Portfolio version 9 is stale/u,
  );
});
