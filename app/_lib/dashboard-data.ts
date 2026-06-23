import {
  getUsMarketStatus,
  marketGateFromResult,
} from "../../agent/lib/market-data";
import { portfolioForModel } from "../../agent/lib/presentation";
import type { StoredResearchCycle } from "../../agent/lib/schemas";
import {
  PortfolioStorageConfigurationError,
  readPortfolioRecord,
} from "../../agent/lib/storage";

type PortfolioView = ReturnType<typeof portfolioForModel>;

export type MarketSummary =
  | {
      readonly exchange: string;
      readonly kind: "open";
      readonly observedAt: string;
      readonly session: "regular";
    }
  | {
      readonly exchange: string;
      readonly holiday: string | null;
      readonly kind: "closed";
      readonly observedAt: string;
      readonly session: "pre-market" | "regular" | "post-market" | null;
    }
  | {
      readonly kind: "unavailable";
      readonly observedAt: string;
      readonly reason: string;
    };

export type DashboardData =
  | {
      readonly history: readonly StoredResearchCycle[];
      readonly kind: "available";
      readonly market: MarketSummary;
      readonly portfolio: PortfolioView;
      readonly storage: "local" | "neon";
    }
  | {
      readonly kind: "unavailable";
      readonly observedAt: string;
      readonly reason: string;
    };

export type AvailableDashboardData = Extract<
  DashboardData,
  { readonly kind: "available" }
>;

export async function getDashboardData(): Promise<DashboardData> {
  const observedAt = new Date().toISOString();

  try {
    const [record, marketResult] = await Promise.all([
      readPortfolioRecord(12),
      getUsMarketStatus(),
    ]);

    return {
      history: record.history,
      kind: "available",
      market: summarizeMarket(marketResult),
      portfolio: portfolioForModel(record.portfolio),
      storage: record.storage,
    };
  } catch (error) {
    return {
      kind: "unavailable",
      observedAt,
      reason:
        error instanceof PortfolioStorageConfigurationError
          ? error.message
          : "The portfolio snapshot could not be loaded.",
    };
  }
}

function summarizeMarket(
  result: Awaited<ReturnType<typeof getUsMarketStatus>>,
): MarketSummary {
  if (result.kind === "unavailable") {
    return {
      kind: "unavailable",
      observedAt: result.retrievedAt,
      reason: result.reason,
    };
  }

  const gate = marketGateFromResult(result);
  switch (gate.kind) {
    case "open":
      return {
        exchange: result.data.exchange,
        kind: "open",
        observedAt: gate.observedAt,
        session: gate.session,
      };
    case "closed":
      return {
        exchange: result.data.exchange,
        holiday: result.data.holiday,
        kind: "closed",
        observedAt: gate.observedAt,
        session: result.data.session,
      };
    case "unavailable":
      return {
        kind: "unavailable",
        observedAt: gate.observedAt,
        reason: gate.reason,
      };
  }
}
