import { defineTool } from "eve/tools";
import { z } from "zod";

import { researchEquity } from "../lib/market-data.js";
import { tickerSchema } from "../lib/schemas.js";

export default defineTool({
  description:
    "Fetch structured Finnhub quote, company profile, recent company news, analyst recommendation counts, and recent earnings surprises for one equity. Missing fields are returned as unavailable, never guessed.",
  inputSchema: z.object({
    days: z.number().int().min(1).max(30).default(7),
    ticker: tickerSchema,
  }),
  async execute(input) {
    return researchEquity(input);
  },
});
