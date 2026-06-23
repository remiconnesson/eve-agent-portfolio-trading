import {
  portfolioMarketValueCents,
  portfolioNetAssetValueCents,
} from "./portfolio";
import type { Portfolio } from "./schemas";

function usd(cents: number): number {
  return Number((cents / 100).toFixed(2));
}

function percentFromBps(basisPoints: number): number {
  return Number((basisPoints / 100).toFixed(2));
}

export function portfolioForModel(portfolio: Portfolio) {
  const navCents = portfolioNetAssetValueCents(portfolio);
  const marketValueCents = portfolioMarketValueCents(portfolio);

  return {
    asOf: portfolio.updatedAt,
    baseCurrency: portfolio.baseCurrency,
    cashUsd: usd(portfolio.cashCents),
    constraints: {
      maxPositionPct: percentFromBps(
        portfolio.constraints.maxPositionBps,
      ),
      maxPositions: portfolio.constraints.maxPositions,
      maxSectorPct: percentFromBps(portfolio.constraints.maxSectorBps),
      maxSingleTradePct: percentFromBps(
        portfolio.constraints.maxSingleTradeBps,
      ),
      minCashPct: percentFromBps(portfolio.constraints.minCashBps),
      minTradeConfidence: portfolio.constraints.minTradeConfidence,
    },
    id: portfolio.id,
    marketValueUsd: usd(marketValueCents),
    netAssetValueUsd: usd(navCents),
    positions: portfolio.positions.map((position) => {
      const marketValue = position.shares * position.lastPriceCents;
      const costBasis = position.shares * position.averageCostCents;
      return {
        averageCostUsd: usd(position.averageCostCents),
        lastPriceAt: position.lastPriceAt,
        lastPriceUsd: usd(position.lastPriceCents),
        marketValueUsd: usd(marketValue),
        sector: position.sector,
        shares: position.shares,
        thesis: position.thesis,
        ticker: position.ticker,
        unrealizedPnlUsd: usd(marketValue - costBasis),
        weightPct:
          navCents > 0
            ? Number(((marketValue / navCents) * 100).toFixed(2))
            : 0,
      };
    }),
    version: portfolio.version,
    watchlist: portfolio.watchlist,
  };
}
