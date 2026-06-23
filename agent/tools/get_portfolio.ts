import { defineTool } from "eve/tools";
import { z } from "zod";

import { portfolioForModel } from "../lib/presentation.js";
import {
  PortfolioStorageConfigurationError,
  readPortfolioRecord,
} from "../lib/storage.js";

export default defineTool({
  description:
    "Read the current paper portfolio, constraints, watchlist, prior decisions, thesis notes, and cash. This never accesses a brokerage.",
  inputSchema: z.object({
    historyLimit: z.number().int().min(1).max(20).default(10),
  }),
  async execute({ historyLimit }) {
    try {
      const record = await readPortfolioRecord(historyLimit);
      return {
        history: record.history,
        kind: "available",
        portfolio: portfolioForModel(record.portfolio),
        storage: record.storage,
      };
    } catch (error) {
      return {
        kind: "unavailable",
        reason:
          error instanceof PortfolioStorageConfigurationError
            ? error.message
            : "The paper portfolio could not be read. Do not infer its contents.",
      };
    }
  },
});
