import { z } from "zod";

import { finnhubApiKey } from "./config";
import {
  marketGateSchema,
  moneyCents,
  quoteMarkSchema,
  tickerSchema,
  type MarketGate,
  type QuoteMark,
  type Ticker,
} from "./schemas";

const FINNHUB_BASE_URL = "https://finnhub.io/api/v1";
const REQUEST_TIMEOUT_MS = 10_000;

const marketStatusSchema = z.object({
  exchange: z.string(),
  holiday: z.string().nullable(),
  isOpen: z.boolean(),
  session: z
    .enum(["pre-market", "regular", "post-market"])
    .nullable(),
  t: z.number(),
  timezone: z.string(),
});

const quoteSchema = z.object({
  c: z.number(),
  d: z.number(),
  dp: z.number(),
  h: z.number(),
  l: z.number(),
  o: z.number(),
  pc: z.number(),
  t: z.number(),
});

const companyProfileSchema = z.object({
  country: z.string(),
  currency: z.string(),
  exchange: z.string(),
  finnhubIndustry: z.string(),
  ipo: z.string(),
  marketCapitalization: z.number(),
  name: z.string(),
  shareOutstanding: z.number(),
  ticker: z.string(),
  weburl: z.string(),
});

const newsItemSchema = z.object({
  category: z.string(),
  datetime: z.number(),
  headline: z.string(),
  id: z.number(),
  related: z.string(),
  source: z.string(),
  summary: z.string(),
  url: z.url(),
});

const recommendationSchema = z.object({
  buy: z.number(),
  hold: z.number(),
  period: z.string(),
  sell: z.number(),
  strongBuy: z.number(),
  strongSell: z.number(),
  symbol: z.string(),
});

const earningsSurpriseSchema = z.object({
  actual: z.number().nullable(),
  estimate: z.number().nullable(),
  period: z.string(),
  quarter: z.number(),
  surprise: z.number().nullable(),
  surprisePercent: z.number().nullable(),
  symbol: z.string(),
  year: z.number(),
});

export type DataResult<T> =
  | {
      readonly data: T;
      readonly kind: "available";
      readonly retrievedAt: string;
      readonly sourceUrl: string;
    }
  | {
      readonly kind: "unavailable";
      readonly reason: string;
      readonly retrievedAt: string;
      readonly sourceUrl: string;
    };

export type FinnhubMarketStatus = z.infer<typeof marketStatusSchema>;
export type FinnhubQuote = z.infer<typeof quoteSchema>;

function finnhubUrl(
  resource: string,
  params: Readonly<Record<string, string>>,
): URL {
  const url = new URL(`${FINNHUB_BASE_URL}/${resource}`);
  for (const [key, value] of Object.entries(params)) {
    url.searchParams.set(key, value);
  }
  return url;
}

async function fetchFinnhub<T>(input: {
  readonly params: Readonly<Record<string, string>>;
  readonly resource: string;
  readonly schema: z.ZodType<T>;
}): Promise<DataResult<T>> {
  const retrievedAt = new Date().toISOString();
  const url = finnhubUrl(input.resource, input.params);
  const apiKey = finnhubApiKey();
  if (!apiKey) {
    return {
      kind: "unavailable",
      reason: "FINNHUB_API_KEY is not configured.",
      retrievedAt,
      sourceUrl: url.toString(),
    };
  }

  try {
    const response = await fetch(url, {
      headers: { "X-Finnhub-Token": apiKey },
      signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
    });
    if (!response.ok) {
      return {
        kind: "unavailable",
        reason: `Finnhub returned HTTP ${response.status}.`,
        retrievedAt,
        sourceUrl: url.toString(),
      };
    }

    const raw: unknown = await response.json();
    const parsed = input.schema.safeParse(raw);
    if (!parsed.success) {
      return {
        kind: "unavailable",
        reason: "Finnhub returned an unexpected response shape.",
        retrievedAt,
        sourceUrl: url.toString(),
      };
    }

    return {
      data: parsed.data,
      kind: "available",
      retrievedAt,
      sourceUrl: url.toString(),
    };
  } catch (error) {
    return {
      kind: "unavailable",
      reason:
        error instanceof Error
          ? `Finnhub request failed: ${error.message}`
          : "Finnhub request failed.",
      retrievedAt,
      sourceUrl: url.toString(),
    };
  }
}

export function marketGateFromResult(
  result: DataResult<FinnhubMarketStatus>,
): MarketGate {
  if (result.kind === "unavailable") {
    return marketGateSchema.parse({
      kind: "unavailable",
      observedAt: result.retrievedAt,
      reason: result.reason,
    });
  }
  if (result.data.isOpen && result.data.session === "regular") {
    return marketGateSchema.parse({
      kind: "open",
      observedAt: result.retrievedAt,
      session: "regular",
    });
  }
  return marketGateSchema.parse({
    kind: "closed",
    observedAt: result.retrievedAt,
    reason: result.data.holiday
      ? `${result.data.exchange} holiday: ${result.data.holiday}.`
      : `Reported session is ${result.data.session ?? "closed"}.`,
  });
}

export async function getUsMarketStatus(): Promise<
  DataResult<FinnhubMarketStatus>
> {
  return fetchFinnhub({
    params: { exchange: "US" },
    resource: "stock/market-status",
    schema: marketStatusSchema,
  });
}

export async function getQuote(
  rawTicker: string,
): Promise<DataResult<FinnhubQuote>> {
  const symbol = tickerSchema.parse(rawTicker);
  const result = await fetchFinnhub({
    params: { symbol },
    resource: "quote",
    schema: quoteSchema,
  });
  if (result.kind === "available" && (result.data.c <= 0 || result.data.t <= 0)) {
    return {
      kind: "unavailable",
      reason: `Finnhub returned no current quote for ${symbol}.`,
      retrievedAt: result.retrievedAt,
      sourceUrl: result.sourceUrl,
    };
  }
  return result;
}

export function quoteMarkFromResult(input: {
  readonly result: DataResult<FinnhubQuote>;
  readonly ticker: Ticker;
}): QuoteMark | undefined {
  if (input.result.kind === "unavailable") return undefined;
  return quoteMarkSchema.parse({
    asOf: new Date(input.result.data.t * 1_000).toISOString(),
    priceCents: moneyCents(input.result.data.c * 100),
    source: "Finnhub",
    ticker: input.ticker,
  });
}

export async function getQuoteMarks(
  tickers: readonly Ticker[],
): Promise<readonly QuoteMark[]> {
  const marks: QuoteMark[] = [];
  const uniqueTickers = [...new Set(tickers)];

  for (let index = 0; index < uniqueTickers.length; index += 10) {
    const batch = uniqueTickers.slice(index, index + 10);
    const results = await Promise.all(
      batch.map(async (symbol) => ({
        result: await getQuote(symbol),
        ticker: symbol,
      })),
    );
    for (const result of results) {
      const mark = quoteMarkFromResult(result);
      if (mark) marks.push(mark);
    }
  }

  return marks;
}

function dateOnly(date: Date): string {
  return date.toISOString().slice(0, 10);
}

export async function researchEquity(input: {
  readonly days: number;
  readonly ticker: Ticker;
}) {
  const to = new Date();
  const from = new Date(to.getTime() - input.days * 24 * 60 * 60 * 1_000);
  const [quote, profile, news, recommendations, earningsSurprises] =
    await Promise.all([
      getQuote(input.ticker),
      fetchFinnhub({
        params: { symbol: input.ticker },
        resource: "stock/profile2",
        schema: companyProfileSchema,
      }),
      fetchFinnhub({
        params: {
          from: dateOnly(from),
          symbol: input.ticker,
          to: dateOnly(to),
        },
        resource: "company-news",
        schema: z.array(newsItemSchema),
      }),
      fetchFinnhub({
        params: { symbol: input.ticker },
        resource: "stock/recommendation",
        schema: z.array(recommendationSchema),
      }),
      fetchFinnhub({
        params: { limit: "4", symbol: input.ticker },
        resource: "stock/earnings",
        schema: z.array(earningsSurpriseSchema),
      }),
    ]);

  const volume = z
    .object({
      kind: z.literal("unavailable"),
      reason: z.string(),
    })
    .parse({
      kind: "unavailable",
      reason:
        "The configured Finnhub quote endpoint does not include volume. Find a cited exchange or market-data source if volume is material to the decision.",
    });

  return {
    analystRecommendations: recommendations,
    earningsSurprises,
    news:
      news.kind === "available"
        ? { ...news, data: news.data.slice(0, 12) }
        : news,
    priceAndIntradayRange: quote,
    profile,
    ticker: input.ticker,
    volume,
  };
}
