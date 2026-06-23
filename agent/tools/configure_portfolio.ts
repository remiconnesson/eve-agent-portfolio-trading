import { randomUUID } from "node:crypto";

import { defineTool } from "eve/tools";
import { always } from "eve/tools/approval";
import { z } from "zod";

import { portfolioForModel } from "../lib/presentation.js";
import {
  portfolioConstraintsSchema,
  portfolioSchema,
  storedResearchCycleSchema,
  watchlistEntrySchema,
} from "../lib/schemas.js";
import {
  commitPortfolioCycle,
  PortfolioStorageConfigurationError,
  readPortfolioRecord,
} from "../lib/storage.js";

const uniqueWatchlistSchema = z
  .array(watchlistEntrySchema)
  .max(100)
  .superRefine((entries, context) => {
    const seen = new Set<string>();
    for (const entry of entries) {
      if (seen.has(entry.ticker)) {
        context.addIssue({
          code: "custom",
          message: `Duplicate watchlist ticker: ${entry.ticker}.`,
        });
      }
      seen.add(entry.ticker);
    }
  });

const configurationSchema = z.object({
  change: z.discriminatedUnion("kind", [
    z.object({
      kind: z.literal("replace_watchlist"),
      watchlist: uniqueWatchlistSchema,
    }),
    z.object({
      constraints: portfolioConstraintsSchema,
      kind: z.literal("replace_constraints"),
    }),
  ]),
  portfolioVersion: z.number().int().nonnegative().safe(),
});

export default defineTool({
  description:
    "Replace the paper portfolio watchlist or risk limits. This changes the research mandate, requires human approval, and never contacts a broker.",
  inputSchema: configurationSchema,
  needsApproval: always(),
  async execute(configuration) {
    try {
      const record = await readPortfolioRecord(1);
      if (record.portfolio.version !== configuration.portfolioVersion) {
        return {
          actualVersion: record.portfolio.version,
          kind: "version_conflict",
          message: "Read the portfolio again before changing its mandate.",
        };
      }

      if (configuration.change.kind === "replace_watchlist") {
        for (const position of record.portfolio.positions) {
          const entry = configuration.change.watchlist.find(
            (candidate) => candidate.ticker === position.ticker,
          );
          if (entry && entry.sector !== position.sector) {
            return {
              kind: "rejected",
              reason: `${position.ticker} is held in sector "${position.sector}"; the replacement watchlist uses "${entry.sector}".`,
            };
          }
        }
      }

      const now = new Date().toISOString();
      const nextPortfolio = portfolioSchema.parse({
        ...record.portfolio,
        constraints:
          configuration.change.kind === "replace_constraints"
            ? configuration.change.constraints
            : record.portfolio.constraints,
        updatedAt: now,
        version: record.portfolio.version + 1,
        watchlist:
          configuration.change.kind === "replace_watchlist"
            ? configuration.change.watchlist
            : record.portfolio.watchlist,
      });
      const label =
        configuration.change.kind === "replace_watchlist"
          ? "watchlist"
          : "risk constraints";
      const cycle = storedResearchCycleSchema.parse({
        completedAt: now,
        decisions: [],
        id: randomUUID(),
        keyMarketContext:
          "Human-approved portfolio mandate configuration update. No market decision was made.",
        notesForFuture: [
          {
            note: `The human-approved ${label} changed. Use portfolio version ${nextPortfolio.version} in the next cycle.`,
            revisitOn: null,
            ticker: null,
          },
        ],
        portfolioAfterVersion: nextPortfolio.version,
        portfolioBeforeVersion: record.portfolio.version,
        portfolioSummary: `Updated the paper portfolio ${label}; holdings and cash were unchanged.`,
        startedAt: now,
      });
      const commit = await commitPortfolioCycle({ cycle, portfolio: nextPortfolio });
      if (commit.kind === "version_conflict") {
        return {
          actualVersion: commit.actualVersion,
          kind: "version_conflict",
          message: "The portfolio changed during configuration. Read it again.",
        };
      }

      return {
        kind: "configured",
        portfolio: portfolioForModel(nextPortfolio),
        storage: commit.storage,
      };
    } catch (error) {
      return {
        kind: "unavailable",
        reason:
          error instanceof PortfolioStorageConfigurationError
            ? error.message
            : "The paper portfolio configuration was not changed.",
      };
    }
  },
});
