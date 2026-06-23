import { z } from "zod";

export const tickerSchema = z
  .string()
  .trim()
  .toUpperCase()
  .regex(/^[A-Z][A-Z0-9.-]{0,9}$/u)
  .brand<"Ticker">();

export const moneyCentsSchema = z
  .number()
  .int()
  .nonnegative()
  .safe()
  .brand<"MoneyCents">();

export const positiveMoneyCentsSchema = moneyCentsSchema.refine(
  (value) => value > 0,
  "Amount must be greater than zero.",
);

export const isoTimestampSchema = z.iso.datetime({ offset: true });

export const watchlistEntrySchema = z.object({
  sector: z.string().trim().min(2).max(100),
  thesis: z.string().trim().min(10).max(2_000).nullable(),
  ticker: tickerSchema,
});

export const positionSchema = z.object({
  averageCostCents: positiveMoneyCentsSchema,
  lastPriceAt: isoTimestampSchema,
  lastPriceCents: positiveMoneyCentsSchema,
  sector: z.string().trim().min(2).max(100),
  shares: z.number().int().positive().safe(),
  thesis: z.string().trim().min(10).max(2_000).nullable(),
  ticker: tickerSchema,
});

export const portfolioConstraintsSchema = z
  .object({
    maxPositionBps: z.number().int().min(100).max(2_500),
    maxPositions: z.number().int().min(1).max(50),
    maxSectorBps: z.number().int().min(500).max(5_000),
    maxSingleTradeBps: z.number().int().min(100).max(2_000),
    minCashBps: z.number().int().min(0).max(5_000),
    minTradeConfidence: z.number().int().min(50).max(100),
  })
  .refine(
    (constraints) =>
      constraints.maxSingleTradeBps <= constraints.maxPositionBps,
    "A single trade cannot exceed the maximum position size.",
  );

export const portfolioSchema = z.object({
  baseCurrency: z.literal("USD"),
  cashCents: moneyCentsSchema,
  constraints: portfolioConstraintsSchema,
  createdAt: isoTimestampSchema,
  id: z.string().trim().min(1).max(100),
  positions: z.array(positionSchema).max(50),
  schemaVersion: z.literal(1),
  updatedAt: isoTimestampSchema,
  version: z.number().int().nonnegative().safe(),
  watchlist: z.array(watchlistEntrySchema).max(100),
});

export const sourcedEvidenceSchema = z.object({
  kind: z.literal("source"),
  observedAt: isoTimestampSchema,
  publishedAt: isoTimestampSchema.nullable(),
  source: z.string().trim().min(2).max(200),
  summary: z.string().trim().min(5).max(1_000),
  title: z.string().trim().min(2).max(500),
  url: z.url(),
});

export const unavailableEvidenceSchema = z.object({
  kind: z.literal("unavailable"),
  reason: z.string().trim().min(5).max(500),
  topic: z.string().trim().min(2).max(200),
});

export const evidenceSchema = z.discriminatedUnion("kind", [
  sourcedEvidenceSchema,
  unavailableEvidenceSchema,
]);

const decisionCore = {
  confidence: z.number().int().min(0).max(100),
  evidence: z.array(evidenceSchema).max(30),
  rationale: z.string().trim().min(20).max(3_000),
  thesisUpdate: z.string().trim().min(10).max(2_000).nullable(),
  ticker: tickerSchema,
};

export const holdDecisionSchema = z.object({
  ...decisionCore,
  action: z.literal("HOLD"),
});

export const buyDecisionSchema = z.object({
  ...decisionCore,
  action: z.literal("BUY"),
  shares: z.number().int().positive().max(1_000_000),
});

export const sellDecisionSchema = z.object({
  ...decisionCore,
  action: z.literal("SELL"),
});

export const trimDecisionSchema = z.object({
  ...decisionCore,
  action: z.literal("TRIM"),
  shares: z.number().int().positive().max(1_000_000),
});

export const decisionInputSchema = z.discriminatedUnion("action", [
  buyDecisionSchema,
  holdDecisionSchema,
  sellDecisionSchema,
  trimDecisionSchema,
]);

export const futureNoteSchema = z.object({
  note: z.string().trim().min(10).max(2_000),
  revisitOn: z.iso.date().nullable(),
  ticker: tickerSchema.nullable(),
});

export const researchCycleInputSchema = z.object({
  decisions: z.array(decisionInputSchema).max(50),
  keyMarketContext: z.string().trim().min(10).max(3_000),
  notesForFuture: z.array(futureNoteSchema).max(50),
  portfolioSummary: z.string().trim().min(10).max(2_000),
  portfolioVersion: z.number().int().nonnegative().safe(),
  startedAt: isoTimestampSchema,
});

export const lastSessionCycleInputSchema = z.object({
  decisions: z.array(decisionInputSchema).min(1).max(50),
  keyMarketContext: z.string().trim().min(10).max(2_600),
  notesForFuture: z.array(futureNoteSchema).max(49),
  portfolioSummary: z.string().trim().min(10).max(2_000),
  portfolioVersion: z.number().int().nonnegative().safe(),
});

export const quoteMarkSchema = z.object({
  asOf: isoTimestampSchema,
  priceCents: positiveMoneyCentsSchema,
  source: z.literal("Finnhub"),
  ticker: tickerSchema,
});

export const marketGateSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("open"),
    observedAt: isoTimestampSchema,
    session: z.literal("regular"),
  }),
  z.object({
    kind: z.literal("closed"),
    observedAt: isoTimestampSchema,
    reason: z.string().trim().min(3).max(500),
  }),
  z.object({
    kind: z.literal("unavailable"),
    observedAt: isoTimestampSchema,
    reason: z.string().trim().min(3).max(500),
  }),
]);

export const decisionResultSchema = z.discriminatedUnion("kind", [
  z.object({
    kind: z.literal("no_action"),
    reasons: z.array(z.string().min(1)),
    riskPassed: z.literal(true),
  }),
  z.object({
    cashChangeCents: z.number().int().safe(),
    executedAt: isoTimestampSchema,
    executedPriceCents: positiveMoneyCentsSchema,
    executedShares: z.number().int().positive().safe(),
    kind: z.literal("applied"),
    reasons: z.array(z.string().min(1)),
    riskPassed: z.literal(true),
  }),
  z.object({
    kind: z.literal("rejected"),
    reasons: z.array(z.string().min(1)).min(1),
    riskPassed: z.literal(false),
  }),
]);

export const loggedDecisionSchema = z.object({
  decision: decisionInputSchema,
  portfolioImpact: z.string().trim().min(3).max(1_000),
  result: decisionResultSchema,
});

export const storedResearchCycleSchema = z.object({
  completedAt: isoTimestampSchema,
  decisions: z.array(loggedDecisionSchema).max(50),
  id: z.uuid(),
  keyMarketContext: z.string().trim().min(10).max(3_000),
  notesForFuture: z.array(futureNoteSchema).max(50),
  portfolioAfterVersion: z.number().int().nonnegative().safe(),
  portfolioBeforeVersion: z.number().int().nonnegative().safe(),
  portfolioSummary: z.string().trim().min(10).max(2_000),
  startedAt: isoTimestampSchema,
});

export const localPortfolioEnvelopeSchema = z.object({
  cycles: z.array(storedResearchCycleSchema),
  portfolio: portfolioSchema,
});

export type DecisionInput = z.infer<typeof decisionInputSchema>;
export type LocalPortfolioEnvelope = z.infer<
  typeof localPortfolioEnvelopeSchema
>;
export type LastSessionCycleInput = z.infer<
  typeof lastSessionCycleInputSchema
>;
export type MarketGate = z.infer<typeof marketGateSchema>;
export type MoneyCents = z.infer<typeof moneyCentsSchema>;
export type Portfolio = z.infer<typeof portfolioSchema>;
export type QuoteMark = z.infer<typeof quoteMarkSchema>;
export type ResearchCycleInput = z.infer<typeof researchCycleInputSchema>;
export type StoredResearchCycle = z.infer<typeof storedResearchCycleSchema>;
export type Ticker = z.infer<typeof tickerSchema>;
export type WatchlistEntry = z.infer<typeof watchlistEntrySchema>;

export function moneyCents(value: number): MoneyCents {
  return moneyCentsSchema.parse(Math.round(value));
}

export function ticker(value: string): Ticker {
  return tickerSchema.parse(value);
}
