import { randomUUID } from "node:crypto";

import {
  marketGateSchema,
  moneyCents,
  portfolioSchema,
  quoteMarkSchema,
  researchCycleInputSchema,
  storedResearchCycleSchema,
  type DecisionInput,
  type MarketGate,
  type Portfolio,
  type QuoteMark,
  type ResearchCycleInput,
  type StoredResearchCycle,
  type Ticker,
} from "./schemas";

const BASIS_POINTS = 10_000;
const MAX_QUOTE_AGE_MS = 30 * 60 * 1_000;
const MAX_QUOTE_FUTURE_SKEW_MS = 5 * 60 * 1_000;

type LoggedDecision = StoredResearchCycle["decisions"][number];

export interface ApplyResearchCycleInput {
  readonly cycle: ResearchCycleInput;
  readonly marketGate: MarketGate;
  readonly now: Date;
  readonly portfolio: Portfolio;
  readonly quotes: readonly QuoteMark[];
}

export interface ApplyResearchCycleResult {
  readonly cycle: StoredResearchCycle;
  readonly portfolio: Portfolio;
}

export function createInitialPortfolio(input: {
  readonly cashCents: Portfolio["cashCents"];
  readonly constraints: Portfolio["constraints"];
  readonly now: Date;
  readonly watchlist: Portfolio["watchlist"];
}): Portfolio {
  const timestamp = input.now.toISOString();
  return portfolioSchema.parse({
    baseCurrency: "USD",
    cashCents: input.cashCents,
    constraints: input.constraints,
    createdAt: timestamp,
    id: "primary",
    positions: [],
    schemaVersion: 1,
    updatedAt: timestamp,
    version: 0,
    watchlist: input.watchlist,
  });
}

export function portfolioMarketValueCents(portfolio: Portfolio): number {
  return portfolio.positions.reduce(
    (total, position) => total + position.shares * position.lastPriceCents,
    0,
  );
}

export function portfolioNetAssetValueCents(portfolio: Portfolio): number {
  return portfolio.cashCents + portfolioMarketValueCents(portfolio);
}

function formatUsd(cents: number): string {
  return new Intl.NumberFormat("en-US", {
    currency: "USD",
    style: "currency",
  }).format(cents / 100);
}

function percentageBps(value: number, total: number): number {
  if (total <= 0) return 0;
  return Math.round((value / total) * BASIS_POINTS);
}

function refreshPositionMarks(
  portfolio: Portfolio,
  quotes: ReadonlyMap<Ticker, QuoteMark>,
): Portfolio {
  return portfolioSchema.parse({
    ...portfolio,
    positions: portfolio.positions.map((position) => {
      const quote = quotes.get(position.ticker);
      if (!quote || Date.parse(quote.asOf) < Date.parse(position.lastPriceAt)) {
        return position;
      }
      return {
        ...position,
        lastPriceAt: quote.asOf,
        lastPriceCents: quote.priceCents,
      };
    }),
  });
}

function updateThesis(
  portfolio: Portfolio,
  decision: DecisionInput,
): Portfolio {
  if (!decision.thesisUpdate) return portfolio;

  return portfolioSchema.parse({
    ...portfolio,
    positions: portfolio.positions.map((position) =>
      position.ticker === decision.ticker
        ? { ...position, thesis: decision.thesisUpdate }
        : position,
    ),
    watchlist: portfolio.watchlist.map((entry) =>
      entry.ticker === decision.ticker
        ? { ...entry, thesis: decision.thesisUpdate }
        : entry,
    ),
  });
}

function quoteRiskReasons(input: {
  readonly marketGate: MarketGate;
  readonly now: Date;
  readonly quote: QuoteMark | undefined;
}): readonly string[] {
  const reasons: string[] = [];

  if (input.marketGate.kind !== "open") {
    reasons.push(
      input.marketGate.kind === "closed"
        ? `US regular market is closed: ${input.marketGate.reason}`
        : `US market status is unavailable: ${input.marketGate.reason}`,
    );
  }

  if (!input.quote) {
    reasons.push("No verified current quote is available.");
    return reasons;
  }

  const quoteAgeMs = input.now.getTime() - Date.parse(input.quote.asOf);
  if (quoteAgeMs > MAX_QUOTE_AGE_MS) {
    reasons.push("The verified quote is more than 30 minutes old.");
  }
  if (quoteAgeMs < -MAX_QUOTE_FUTURE_SKEW_MS) {
    reasons.push("The quote timestamp is implausibly in the future.");
  }

  return reasons;
}

function tradeEvidenceReasons(decision: DecisionInput): readonly string[] {
  const sourcedEvidence = decision.evidence.filter(
    (evidence) => evidence.kind === "source",
  );
  return sourcedEvidence.length > 0
    ? []
    : ["A trade requires at least one cited source; unavailable data is not evidence."];
}

function commonTradeRiskReasons(input: {
  readonly decision: DecisionInput;
  readonly marketGate: MarketGate;
  readonly now: Date;
  readonly portfolio: Portfolio;
  readonly quote: QuoteMark | undefined;
}): readonly string[] {
  const reasons = [
    ...quoteRiskReasons(input),
    ...tradeEvidenceReasons(input.decision),
  ];

  if (
    input.decision.confidence <
    input.portfolio.constraints.minTradeConfidence
  ) {
    reasons.push(
      `Confidence ${input.decision.confidence} is below the ${input.portfolio.constraints.minTradeConfidence} trade threshold.`,
    );
  }

  return reasons;
}

function rejectedDecision(
  decision: DecisionInput,
  reasons: readonly string[],
): LoggedDecision {
  return {
    decision,
    portfolioImpact: `No trade. Rejected by risk controls: ${reasons.join(" ")}`,
    result: {
      kind: "rejected",
      reasons: [...reasons],
      riskPassed: false,
    },
  };
}

function applyBuy(input: {
  readonly decision: Extract<DecisionInput, { action: "BUY" }>;
  readonly now: Date;
  readonly portfolio: Portfolio;
  readonly quote: QuoteMark;
}): { readonly logged: LoggedDecision; readonly portfolio: Portfolio } {
  const { decision, quote } = input;
  const watchlistEntry = input.portfolio.watchlist.find(
    (entry) => entry.ticker === decision.ticker,
  );
  if (!watchlistEntry) {
    return {
      logged: rejectedDecision(decision, [
        "Ticker is outside the configured watchlist mandate.",
      ]),
      portfolio: input.portfolio,
    };
  }

  const tradeValueCents = decision.shares * quote.priceCents;
  if (!Number.isSafeInteger(tradeValueCents)) {
    return {
      logged: rejectedDecision(decision, ["Trade notional exceeds safe limits."]),
      portfolio: input.portfolio,
    };
  }

  const navCents = portfolioNetAssetValueCents(input.portfolio);
  const cashAfterCents = input.portfolio.cashCents - tradeValueCents;
  const existing = input.portfolio.positions.find(
    (position) => position.ticker === decision.ticker,
  );
  const currentPositionValueCents = existing
    ? existing.shares * quote.priceCents
    : 0;
  const projectedPositionValueCents =
    currentPositionValueCents + tradeValueCents;
  const currentSectorValueCents = input.portfolio.positions
    .filter((position) => position.sector === watchlistEntry.sector)
    .reduce(
      (total, position) => total + position.shares * position.lastPriceCents,
      0,
    );
  const projectedSectorValueCents = currentSectorValueCents + tradeValueCents;
  const projectedPositionCount =
    input.portfolio.positions.length + (existing ? 0 : 1);
  const reasons: string[] = [];

  if (tradeValueCents > input.portfolio.cashCents) {
    reasons.push("Trade exceeds available cash.");
  }
  if (
    percentageBps(tradeValueCents, navCents) >
    input.portfolio.constraints.maxSingleTradeBps
  ) {
    reasons.push("Trade exceeds the maximum single-trade size.");
  }
  if (
    percentageBps(projectedPositionValueCents, navCents) >
    input.portfolio.constraints.maxPositionBps
  ) {
    reasons.push("Projected position exceeds the position-size cap.");
  }
  if (
    percentageBps(projectedSectorValueCents, navCents) >
    input.portfolio.constraints.maxSectorBps
  ) {
    reasons.push("Projected sector exposure exceeds the sector cap.");
  }
  if (
    percentageBps(Math.max(cashAfterCents, 0), navCents) <
    input.portfolio.constraints.minCashBps
  ) {
    reasons.push("Projected cash falls below the minimum cash reserve.");
  }
  if (projectedPositionCount > input.portfolio.constraints.maxPositions) {
    reasons.push("Trade would exceed the maximum number of positions.");
  }

  if (reasons.length > 0) {
    return {
      logged: rejectedDecision(decision, reasons),
      portfolio: input.portfolio,
    };
  }

  const position = existing
    ? {
        ...existing,
        averageCostCents: moneyCents(
          (existing.averageCostCents * existing.shares + tradeValueCents) /
            (existing.shares + decision.shares),
        ),
        lastPriceAt: quote.asOf,
        lastPriceCents: quote.priceCents,
        shares: existing.shares + decision.shares,
        thesis: decision.thesisUpdate ?? existing.thesis,
      }
    : {
        averageCostCents: quote.priceCents,
        lastPriceAt: quote.asOf,
        lastPriceCents: quote.priceCents,
        sector: watchlistEntry.sector,
        shares: decision.shares,
        thesis: decision.thesisUpdate ?? watchlistEntry.thesis,
        ticker: decision.ticker,
      };

  const nextPortfolio = portfolioSchema.parse({
    ...input.portfolio,
    cashCents: moneyCents(cashAfterCents),
    positions: existing
      ? input.portfolio.positions.map((candidate) =>
          candidate.ticker === decision.ticker ? position : candidate,
        )
      : [...input.portfolio.positions, position],
  });

  return {
    logged: {
      decision,
      portfolioImpact: `Bought ${decision.shares} ${decision.ticker} at ${formatUsd(quote.priceCents)}. Cash decreased by ${formatUsd(tradeValueCents)}.`,
      result: {
        cashChangeCents: -tradeValueCents,
        executedAt: input.now.toISOString(),
        executedPriceCents: quote.priceCents,
        executedShares: decision.shares,
        kind: "applied",
        reasons: ["All configured portfolio constraints passed."],
        riskPassed: true,
      },
    },
    portfolio: nextPortfolio,
  };
}

function applySale(input: {
  readonly decision: Extract<DecisionInput, { action: "SELL" | "TRIM" }>;
  readonly now: Date;
  readonly portfolio: Portfolio;
  readonly quote: QuoteMark;
}): { readonly logged: LoggedDecision; readonly portfolio: Portfolio } {
  const existing = input.portfolio.positions.find(
    (position) => position.ticker === input.decision.ticker,
  );
  if (!existing) {
    return {
      logged: rejectedDecision(input.decision, [
        "Cannot sell a ticker with no open position.",
      ]),
      portfolio: input.portfolio,
    };
  }

  const shares =
    input.decision.action === "SELL"
      ? existing.shares
      : input.decision.shares;
  if (input.decision.action === "TRIM" && shares >= existing.shares) {
    return {
      logged: rejectedDecision(input.decision, [
        "TRIM must leave shares in the position; use SELL to exit fully.",
      ]),
      portfolio: input.portfolio,
    };
  }

  const proceedsCents = shares * input.quote.priceCents;
  if (!Number.isSafeInteger(proceedsCents)) {
    return {
      logged: rejectedDecision(input.decision, [
        "Trade proceeds exceed safe limits.",
      ]),
      portfolio: input.portfolio,
    };
  }

  const remainingShares = existing.shares - shares;
  const positions =
    remainingShares === 0
      ? input.portfolio.positions.filter(
          (position) => position.ticker !== input.decision.ticker,
        )
      : input.portfolio.positions.map((position) =>
          position.ticker === input.decision.ticker
            ? {
                ...position,
                lastPriceAt: input.quote.asOf,
                lastPriceCents: input.quote.priceCents,
                shares: remainingShares,
                thesis: input.decision.thesisUpdate ?? position.thesis,
              }
            : position,
        );

  const nextPortfolio = portfolioSchema.parse({
    ...input.portfolio,
    cashCents: moneyCents(input.portfolio.cashCents + proceedsCents),
    positions,
  });
  const realizedPnlCents =
    shares * (input.quote.priceCents - existing.averageCostCents);

  return {
    logged: {
      decision: input.decision,
      portfolioImpact: `${input.decision.action === "SELL" ? "Sold" : "Trimmed"} ${shares} ${input.decision.ticker} at ${formatUsd(input.quote.priceCents)}. Cash increased by ${formatUsd(proceedsCents)}; paper realized P&L was ${formatUsd(realizedPnlCents)}.`,
      result: {
        cashChangeCents: proceedsCents,
        executedAt: input.now.toISOString(),
        executedPriceCents: input.quote.priceCents,
        executedShares: shares,
        kind: "applied",
        reasons: ["All configured portfolio constraints passed."],
        riskPassed: true,
      },
    },
    portfolio: nextPortfolio,
  };
}

function applyDecision(input: {
  readonly decision: DecisionInput;
  readonly duplicate: boolean;
  readonly marketGate: MarketGate;
  readonly now: Date;
  readonly portfolio: Portfolio;
  readonly quote: QuoteMark | undefined;
}): { readonly logged: LoggedDecision; readonly portfolio: Portfolio } {
  if (input.duplicate) {
    return {
      logged: rejectedDecision(input.decision, [
        "A cycle may contain only one decision per ticker.",
      ]),
      portfolio: input.portfolio,
    };
  }

  if (input.decision.action === "HOLD") {
    return {
      logged: {
        decision: input.decision,
        portfolioImpact: input.decision.thesisUpdate
          ? "No trade. Updated the stored thesis note."
          : "No trade and no portfolio change.",
        result: {
          kind: "no_action",
          reasons: ["HOLD requires no capital movement."],
          riskPassed: true,
        },
      },
      portfolio: updateThesis(input.portfolio, input.decision),
    };
  }

  const riskReasons = commonTradeRiskReasons({
    decision: input.decision,
    marketGate: input.marketGate,
    now: input.now,
    portfolio: input.portfolio,
    quote: input.quote,
  });
  if (riskReasons.length > 0 || !input.quote) {
    return {
      logged: rejectedDecision(input.decision, riskReasons),
      portfolio: input.portfolio,
    };
  }

  let applied: {
    readonly logged: LoggedDecision;
    readonly portfolio: Portfolio;
  };
  switch (input.decision.action) {
    case "BUY":
      applied = applyBuy({
        decision: input.decision,
        now: input.now,
        portfolio: input.portfolio,
        quote: input.quote,
      });
      break;
    case "SELL":
    case "TRIM":
      applied = applySale({
        decision: input.decision,
        now: input.now,
        portfolio: input.portfolio,
        quote: input.quote,
      });
      break;
    default: {
      const exhaustive: never = input.decision;
      return exhaustive;
    }
  }

  return applied.logged.result.kind === "applied"
    ? {
        ...applied,
        portfolio: updateThesis(applied.portfolio, input.decision),
      }
    : applied;
}

export function applyResearchCycle(
  input: ApplyResearchCycleInput,
): ApplyResearchCycleResult {
  const portfolio = portfolioSchema.parse(input.portfolio);
  const cycleInput = researchCycleInputSchema.parse(input.cycle);
  if (cycleInput.portfolioVersion !== portfolio.version) {
    throw new Error(
      `Portfolio version ${cycleInput.portfolioVersion} is stale; current version is ${portfolio.version}.`,
    );
  }
  const marketGate = marketGateSchema.parse(input.marketGate);
  const quotes = new Map<Ticker, QuoteMark>();
  for (const rawQuote of input.quotes) {
    const quote = quoteMarkSchema.parse(rawQuote);
    quotes.set(quote.ticker, quote);
  }

  const tickerCounts = new Map<Ticker, number>();
  for (const decision of cycleInput.decisions) {
    tickerCounts.set(
      decision.ticker,
      (tickerCounts.get(decision.ticker) ?? 0) + 1,
    );
  }

  let workingPortfolio = refreshPositionMarks(portfolio, quotes);
  const loggedDecisions: LoggedDecision[] = [];
  for (const decision of cycleInput.decisions) {
    const result = applyDecision({
      decision,
      duplicate: (tickerCounts.get(decision.ticker) ?? 0) > 1,
      marketGate,
      now: input.now,
      portfolio: workingPortfolio,
      quote: quotes.get(decision.ticker),
    });
    workingPortfolio = result.portfolio;
    loggedDecisions.push(result.logged);
  }

  const nextVersion = portfolio.version + 1;
  const completedAt = input.now.toISOString();
  const nextPortfolio = portfolioSchema.parse({
    ...workingPortfolio,
    updatedAt: completedAt,
    version: nextVersion,
  });
  const storedCycle = storedResearchCycleSchema.parse({
    completedAt,
    decisions: loggedDecisions,
    id: randomUUID(),
    keyMarketContext: cycleInput.keyMarketContext,
    notesForFuture: cycleInput.notesForFuture,
    portfolioAfterVersion: nextVersion,
    portfolioBeforeVersion: portfolio.version,
    portfolioSummary: cycleInput.portfolioSummary,
    startedAt: cycleInput.startedAt,
  });

  return { cycle: storedCycle, portfolio: nextPortfolio };
}
