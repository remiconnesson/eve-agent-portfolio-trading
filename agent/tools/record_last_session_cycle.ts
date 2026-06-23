import { defineTool } from "eve/tools";
import { always } from "eve/tools/approval";

import { prepareLastSessionBackfill } from "../lib/last-session.js";
import { getQuoteMarks, getUsMarketStatus } from "../lib/market-data.js";
import { portfolioForModel } from "../lib/presentation.js";
import {
  lastSessionCycleInputSchema,
  type Ticker,
} from "../lib/schemas.js";
import {
  commitPortfolioCycle,
  PortfolioStorageConfigurationError,
  readPortfolioRecord,
} from "../lib/storage.js";

export default defineTool({
  description:
    "Record one human-requested historical paper cycle against Finnhub's verified last completed US close. It is approval-gated, applies the normal risk rules, works only on the untouched portfolio during pre-market, and is idempotent for that close.",
  inputSchema: lastSessionCycleInputSchema,
  needsApproval: always(),
  async execute(cycleInput) {
    try {
      const record = await readPortfolioRecord(50);
      if (record.portfolio.version !== cycleInput.portfolioVersion) {
        return {
          actualVersion: record.portfolio.version,
          kind: "version_conflict",
          message:
            "The portfolio changed after review. Read it again before backfilling.",
        };
      }

      const tickers = [
        ...new Set<Ticker>(
          cycleInput.decisions.map((decision) => decision.ticker),
        ),
      ];
      const [marketStatus, quotes] = await Promise.all([
        getUsMarketStatus(),
        getQuoteMarks(tickers),
      ]);
      if (marketStatus.kind === "unavailable") {
        return {
          kind: "unavailable",
          reason: marketStatus.reason,
        };
      }

      const prepared = prepareLastSessionBackfill({
        cycle: cycleInput,
        history: record.history,
        marketStatus: marketStatus.data,
        now: new Date(),
        portfolio: record.portfolio,
        quotes,
      });
      if (prepared.kind === "rejected") return prepared;
      if (prepared.kind === "already_recorded") {
        return {
          cycle: prepared.cycle,
          kind: "already_recorded",
          portfolio: portfolioForModel(record.portfolio),
          storage: record.storage,
        };
      }

      const commit = await commitPortfolioCycle(prepared.applied);
      if (commit.kind === "version_conflict") {
        return {
          actualVersion: commit.actualVersion,
          kind: "version_conflict",
          message:
            "The portfolio changed during the backfill. Read it again before retrying.",
        };
      }

      return {
        closeAt: prepared.closeAt,
        cycle: prepared.applied.cycle,
        kind: "recorded",
        portfolio: portfolioForModel(prepared.applied.portfolio),
        storage: commit.storage,
      };
    } catch (error) {
      return {
        kind: "unavailable",
        reason:
          error instanceof PortfolioStorageConfigurationError
            ? error.message
            : "The last-session cycle could not be recorded. No portfolio change was confirmed.",
      };
    }
  },
});
