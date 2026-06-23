import { z } from "zod";

import { secUserAgent } from "./config.js";
import { tickerSchema, type Ticker } from "./schemas.js";

const SEC_TICKER_URL = "https://www.sec.gov/files/company_tickers.json";
const SEC_SUBMISSIONS_BASE_URL = "https://data.sec.gov/submissions";
const REQUEST_TIMEOUT_MS = 10_000;

const companyTickerRowSchema = z.object({
  cik_str: z.number().int().positive(),
  ticker: z.string(),
  title: z.string(),
});
const companyTickerFileSchema = z.record(z.string(), companyTickerRowSchema);

const recentFilingsSchema = z.object({
  acceptanceDateTime: z.array(z.string()),
  accessionNumber: z.array(z.string()),
  filingDate: z.array(z.string()),
  form: z.array(z.string()),
  items: z.array(z.string()),
  primaryDocument: z.array(z.string()),
  reportDate: z.array(z.string()),
});

const submissionsSchema = z.object({
  cik: z.string(),
  entityType: z.string(),
  filings: z.object({ recent: recentFilingsSchema }),
  name: z.string(),
  sic: z.string(),
  sicDescription: z.string(),
  tickers: z.array(z.string()),
});

export type SecFilingsResult =
  | {
      readonly company: string;
      readonly filings: readonly {
        readonly accessionNumber: string;
        readonly acceptedAt: string;
        readonly filedAt: string;
        readonly filingUrl: string;
        readonly form: string;
        readonly items: string | null;
        readonly reportDate: string | null;
      }[];
      readonly kind: "available";
      readonly retrievedAt: string;
      readonly sourceUrl: string;
      readonly ticker: Ticker;
    }
  | {
      readonly kind: "unavailable";
      readonly reason: string;
      readonly retrievedAt: string;
      readonly sourceUrl: string;
      readonly ticker: Ticker;
    };

interface CompanyIdentity {
  readonly cik: number;
  readonly name: string;
  readonly ticker: Ticker;
}

let companyMapPromise: Promise<ReadonlyMap<Ticker, CompanyIdentity>> | undefined;

async function secFetch(url: string): Promise<unknown> {
  const userAgent = secUserAgent();
  if (!userAgent) {
    throw new Error(
      "SEC_USER_AGENT is not configured. Set it to an application name and contact email.",
    );
  }
  const response = await fetch(url, {
    headers: {
      Accept: "application/json",
      "User-Agent": userAgent,
    },
    signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
  });
  if (!response.ok) {
    throw new Error(`SEC EDGAR returned HTTP ${response.status}.`);
  }
  return response.json();
}

async function loadCompanyMap(): Promise<ReadonlyMap<Ticker, CompanyIdentity>> {
  const raw = await secFetch(SEC_TICKER_URL);
  const rows = companyTickerFileSchema.parse(raw);
  const companies = new Map<Ticker, CompanyIdentity>();
  for (const row of Object.values(rows)) {
    const symbol = tickerSchema.safeParse(row.ticker);
    if (!symbol.success) continue;
    companies.set(symbol.data, {
      cik: row.cik_str,
      name: row.title,
      ticker: symbol.data,
    });
  }
  return companies;
}

async function getCompanyMap(): Promise<ReadonlyMap<Ticker, CompanyIdentity>> {
  companyMapPromise ??= loadCompanyMap().catch((error: unknown) => {
    companyMapPromise = undefined;
    throw error;
  });
  return companyMapPromise;
}

function filingUrl(input: {
  readonly accessionNumber: string;
  readonly cik: number;
  readonly primaryDocument: string;
}): string | undefined {
  if (!/^\d{10}-\d{2}-\d{6}$/u.test(input.accessionNumber)) {
    return undefined;
  }
  if (!/^[A-Za-z0-9_.-]+$/u.test(input.primaryDocument)) {
    return undefined;
  }
  const accession = input.accessionNumber.replaceAll("-", "");
  return `https://www.sec.gov/Archives/edgar/data/${input.cik}/${accession}/${input.primaryDocument}`;
}

function isoDate(value: string): string {
  return new Date(`${value}T00:00:00.000Z`).toISOString();
}

function isoAcceptedAt(value: string, fallbackDate: string): string {
  const normalized = value.endsWith("Z") ? value : `${value}Z`;
  const timestamp = new Date(normalized);
  return Number.isNaN(timestamp.getTime())
    ? isoDate(fallbackDate)
    : timestamp.toISOString();
}

export async function getRecentSecFilings(input: {
  readonly forms: readonly string[];
  readonly limit: number;
  readonly ticker: Ticker;
}): Promise<SecFilingsResult> {
  const retrievedAt = new Date().toISOString();
  let sourceUrl = SEC_TICKER_URL;

  try {
    const companies = await getCompanyMap();
    const company = companies.get(input.ticker);
    if (!company) {
      return {
        kind: "unavailable",
        reason: `SEC ticker mapping has no entry for ${input.ticker}.`,
        retrievedAt,
        sourceUrl,
        ticker: input.ticker,
      };
    }

    const paddedCik = String(company.cik).padStart(10, "0");
    sourceUrl = `${SEC_SUBMISSIONS_BASE_URL}/CIK${paddedCik}.json`;
    const raw = await secFetch(sourceUrl);
    const submissions = submissionsSchema.parse(raw);
    const forms = new Set(input.forms.map((form) => form.toUpperCase()));
    const filings = [];
    const recent = submissions.filings.recent;

    for (let index = 0; index < recent.form.length; index += 1) {
      const form = recent.form[index];
      const accessionNumber = recent.accessionNumber[index];
      const primaryDocument = recent.primaryDocument[index];
      const filingDate = recent.filingDate[index];
      const acceptanceDateTime = recent.acceptanceDateTime[index];
      if (
        !form ||
        !accessionNumber ||
        !primaryDocument ||
        !filingDate ||
        !acceptanceDateTime ||
        !forms.has(form.toUpperCase())
      ) {
        continue;
      }
      const url = filingUrl({
        accessionNumber,
        cik: company.cik,
        primaryDocument,
      });
      if (!url) continue;

      filings.push({
        accessionNumber,
        acceptedAt: isoAcceptedAt(acceptanceDateTime, filingDate),
        filedAt: isoDate(filingDate),
        filingUrl: url,
        form,
        items: recent.items[index] || null,
        reportDate: recent.reportDate[index] || null,
      });
      if (filings.length >= input.limit) break;
    }

    return {
      company: submissions.name || company.name,
      filings,
      kind: "available",
      retrievedAt,
      sourceUrl,
      ticker: input.ticker,
    };
  } catch (error) {
    return {
      kind: "unavailable",
      reason:
        error instanceof Error
          ? `SEC EDGAR request failed: ${error.message}`
          : "SEC EDGAR request failed.",
      retrievedAt,
      sourceUrl,
      ticker: input.ticker,
    };
  }
}
