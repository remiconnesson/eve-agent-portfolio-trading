import { defineTool } from "eve/tools";
import { z } from "zod";

import { getRecentSecFilings } from "../lib/sec-filings.js";
import { tickerSchema } from "../lib/schemas.js";

const filingFormSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[0-9A-Z-]{1,12}$/u);

export default defineTool({
  description:
    "List recent official SEC EDGAR filings for a US-listed ticker, including direct filing URLs. Use it for material 10-K, 10-Q, and 8-K updates.",
  inputSchema: z.object({
    forms: z
      .array(filingFormSchema)
      .min(1)
      .max(10)
      .default(["10-K", "10-Q", "8-K"]),
    limit: z.number().int().min(1).max(20).default(8),
    ticker: tickerSchema,
  }),
  async execute(input) {
    return getRecentSecFilings(input);
  },
});
