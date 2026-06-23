import type { FinnhubMarketStatus } from "./market-data";
import {
  applyResearchCycle,
  type ApplyResearchCycleResult,
} from "./portfolio";
import {
  lastSessionCycleInputSchema,
  marketGateSchema,
  portfolioSchema,
  type LastSessionCycleInput,
  type Portfolio,
  type QuoteMark,
  type StoredResearchCycle,
  type Ticker,
} from "./schemas";

const MAX_CLOSE_AGE_MS = 7 * 24 * 60 * 60 * 1_000;
const BACKFILL_PREFIX = "last-session-backfill";

export type LastSessionBackfillResult =
  | {
      readonly cycle: StoredResearchCycle;
      readonly kind: "already_recorded";
    }
  | {
      readonly applied: ApplyResearchCycleResult;
      readonly closeAt: string;
      readonly kind: "ready";
    }
  | {
      readonly kind: "rejected";
      readonly reason: string;
    };

export function prepareLastSessionBackfill(input: {
  readonly cycle: LastSessionCycleInput;
  readonly history: readonly StoredResearchCycle[];
  readonly marketStatus: FinnhubMarketStatus;
  readonly now: Date;
  readonly portfolio: Portfolio;
  readonly quotes: readonly QuoteMark[];
}): LastSessionBackfillResult {
  const cycleInput = lastSessionCycleInputSchema.parse(input.cycle);
  const portfolio = portfolioSchema.parse(input.portfolio);

  if (input.marketStatus.isOpen || input.marketStatus.session !== "pre-market") {
    return {
      kind: "rejected",
      reason:
        "A last-session backfill may run only during the following pre-market, before live prices replace the completed close.",
    };
  }

  const decisionTickers = new Set<Ticker>(
    cycleInput.decisions.map((decision) => decision.ticker),
  );
  const relevantQuotes = input.quotes.filter((quote) =>
    decisionTickers.has(quote.ticker),
  );
  if (relevantQuotes.length !== decisionTickers.size) {
    return {
      kind: "rejected",
      reason: "Every reviewed ticker needs a verified last-session quote.",
    };
  }

  const closeTimes = new Set(relevantQuotes.map((quote) => quote.asOf));
  if (closeTimes.size !== 1) {
    return {
      kind: "rejected",
      reason: "The verified quotes do not share one completed-session close.",
    };
  }
  const closeAt = relevantQuotes.at(0)?.asOf;
  if (!closeAt) {
    return { kind: "rejected", reason: "No completed-session close was found." };
  }

  const closeAgeMs = input.now.getTime() - Date.parse(closeAt);
  if (closeAgeMs <= 0 || closeAgeMs > MAX_CLOSE_AGE_MS) {
    return {
      kind: "rejected",
      reason: "The completed-session quote is missing, future-dated, or too old.",
    };
  }

  const marker = backfillMarker(closeAt);
  const existingCycle = input.history.find((cycle) =>
    cycle.notesForFuture.some((note) => note.note.includes(marker)),
  );
  if (existingCycle) {
    return { cycle: existingCycle, kind: "already_recorded" };
  }

  if (portfolio.version !== 0 || portfolio.positions.length !== 0) {
    return {
      kind: "rejected",
      reason:
        "The one-time backfill requires the untouched version-0 portfolio with no positions.",
    };
  }

  const historicalNow = new Date(closeAt);
  const startedAt = new Date(
    historicalNow.getTime() - 15 * 60 * 1_000,
  ).toISOString();
  const applied = applyResearchCycle({
    cycle: {
      ...cycleInput,
      keyMarketContext: `Historical paper backfill for the completed US session ending ${closeAt}. ${cycleInput.keyMarketContext}`,
      notesForFuture: [
        ...cycleInput.notesForFuture,
        {
          note: `Recorded ${marker}. This historical paper cycle must not be repeated.`,
          revisitOn: null,
          ticker: null,
        },
      ],
      startedAt,
    },
    marketGate: marketGateSchema.parse({
      kind: "open",
      observedAt: closeAt,
      session: "regular",
    }),
    now: historicalNow,
    portfolio,
    quotes: relevantQuotes,
  });

  if (
    !applied.cycle.decisions.some(
      (decision) => decision.result.kind === "applied",
    )
  ) {
    return {
      kind: "rejected",
      reason:
        "The backfill produced no applied trades, so the portfolio was left unchanged.",
    };
  }

  return {
    applied: {
      cycle: applied.cycle,
      portfolio: portfolioSchema.parse({
        ...applied.portfolio,
        updatedAt: input.now.toISOString(),
      }),
    },
    closeAt,
    kind: "ready",
  };
}

export function backfillMarker(closeAt: string): string {
  return `${BACKFILL_PREFIX}:${closeAt}`;
}
