import { defineTool } from "eve/tools";

import {
  getQuoteMarks,
  getUsMarketStatus,
  marketGateFromResult,
} from "../lib/market-data.js";
import { applyResearchCycle } from "../lib/portfolio.js";
import { portfolioForModel } from "../lib/presentation.js";
import { researchCycleInputSchema, type Ticker } from "../lib/schemas.js";
import {
  commitPortfolioCycle,
  PortfolioStorageConfigurationError,
  readPortfolioRecord,
} from "../lib/storage.js";

export default defineTool({
  description:
    "Risk-check and record one complete paper-portfolio research cycle. It fetches fresh execution quotes, logs every decision, applies only passing paper trades, and has no brokerage capability.",
  inputSchema: researchCycleInputSchema,
  async execute(cycleInput) {
    try {
      const record = await readPortfolioRecord(1);
      if (record.portfolio.version !== cycleInput.portfolioVersion) {
        return {
          actualVersion: record.portfolio.version,
          kind: "version_conflict",
          message:
            "The portfolio changed after review. Read it again and redo the risk check.",
        };
      }

      const quoteTickers = new Set<Ticker>(
        record.portfolio.positions.map((position) => position.ticker),
      );
      for (const decision of cycleInput.decisions) {
        if (decision.action !== "HOLD") quoteTickers.add(decision.ticker);
      }

      const [marketStatus, quotes] = await Promise.all([
        getUsMarketStatus(),
        getQuoteMarks([...quoteTickers]),
      ]);
      const applied = applyResearchCycle({
        cycle: cycleInput,
        marketGate: marketGateFromResult(marketStatus),
        now: new Date(),
        portfolio: record.portfolio,
        quotes,
      });
      const commit = await commitPortfolioCycle(applied);
      if (commit.kind === "version_conflict") {
        return {
          actualVersion: commit.actualVersion,
          kind: "version_conflict",
          message:
            "The portfolio changed during this cycle. Read it again and redo the risk check.",
        };
      }

      return {
        cycle: applied.cycle,
        kind: "recorded",
        portfolio: portfolioForModel(applied.portfolio),
        storage: commit.storage,
      };
    } catch (error) {
      return {
        kind: "unavailable",
        reason:
          error instanceof PortfolioStorageConfigurationError
            ? error.message
            : "The cycle could not be recorded. No paper-portfolio change was confirmed.",
      };
    }
  },
});
