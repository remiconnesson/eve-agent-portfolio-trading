import { defineTool } from "eve/tools";
import { z } from "zod";

import {
  getUsMarketStatus,
  marketGateFromResult,
} from "../lib/market-data.js";

export default defineTool({
  description:
    "Check whether the US equity market is currently in its regular session. Call this before every scheduled research cycle.",
  inputSchema: z.object({}),
  async execute() {
    const provider = await getUsMarketStatus();
    return {
      gate: marketGateFromResult(provider),
      provider,
    };
  },
});
