import { randomUUID } from "node:crypto";
import { mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";

import {
  neon,
  type NeonQueryFunction,
} from "@neondatabase/serverless";
import { z } from "zod";

import {
  defaultConstraints,
  initialCashCents,
  initialWatchlist,
  isHostedWithoutDurableStorage,
  isNeonConfigured,
  localPortfolioPath,
  optionalEnv,
} from "./config";
import { createInitialPortfolio } from "./portfolio";
import {
  localPortfolioEnvelopeSchema,
  portfolioSchema,
  storedResearchCycleSchema,
  type LocalPortfolioEnvelope,
  type Portfolio,
  type StoredResearchCycle,
} from "./schemas";

const historyLimitSchema = z.number().int().min(1).max(50);
const portfolioRowSchema = z.object({
  snapshot: z.unknown(),
  version: z.coerce.number().int().nonnegative().safe(),
});
const cycleRowSchema = z.object({ cycle: z.unknown() });

let sqlClient: NeonQueryFunction<false, false> | undefined;
let schemaPromise: Promise<void> | undefined;
let localQueue: Promise<unknown> = Promise.resolve();

export interface PortfolioRecord {
  readonly history: readonly StoredResearchCycle[];
  readonly portfolio: Portfolio;
  readonly storage: "local" | "neon";
}

export type CommitCycleResult =
  | { readonly kind: "committed"; readonly storage: "local" | "neon" }
  | {
      readonly actualVersion: number;
      readonly kind: "version_conflict";
      readonly storage: "local" | "neon";
    };

export class PortfolioStorageConfigurationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "PortfolioStorageConfigurationError";
  }
}

function createDefaultPortfolio(): Portfolio {
  return createInitialPortfolio({
    cashCents: initialCashCents(),
    constraints: defaultConstraints(),
    now: new Date(),
    watchlist: [...initialWatchlist()],
  });
}

function storageMode(): "local" | "neon" {
  if (isNeonConfigured()) return "neon";
  if (isHostedWithoutDurableStorage()) {
    throw new PortfolioStorageConfigurationError(
      "DATABASE_URL is required on Vercel. Local file storage is development-only.",
    );
  }
  return "local";
}

function getSql(): NeonQueryFunction<false, false> {
  const databaseUrl = optionalEnv("DATABASE_URL");
  if (!databaseUrl) {
    throw new PortfolioStorageConfigurationError(
      "DATABASE_URL is not configured.",
    );
  }
  sqlClient ??= neon(databaseUrl);
  return sqlClient;
}

async function ensureNeonSchema(): Promise<void> {
  schemaPromise ??= createNeonSchema().catch((error: unknown) => {
    schemaPromise = undefined;
    throw error;
  });
  return schemaPromise;
}

async function createNeonSchema(): Promise<void> {
  const sql = getSql();
  await sql`
    CREATE TABLE IF NOT EXISTS paper_portfolios (
      id TEXT PRIMARY KEY,
      snapshot JSONB NOT NULL,
      version BIGINT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE TABLE IF NOT EXISTS paper_portfolio_cycles (
      cycle_id UUID PRIMARY KEY,
      portfolio_id TEXT NOT NULL REFERENCES paper_portfolios(id) ON DELETE CASCADE,
      cycle JSONB NOT NULL,
      portfolio_before_version BIGINT NOT NULL,
      portfolio_after_version BIGINT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    )
  `;
  await sql`
    CREATE INDEX IF NOT EXISTS paper_portfolio_cycles_recent_idx
    ON paper_portfolio_cycles (portfolio_id, created_at DESC)
  `;

  const initial = createDefaultPortfolio();
  await sql`
    INSERT INTO paper_portfolios (id, snapshot, version)
    VALUES (${initial.id}, ${JSON.stringify(initial)}::jsonb, ${initial.version})
    ON CONFLICT (id) DO NOTHING
  `;
}

async function readNeonRecord(limit: number): Promise<PortfolioRecord> {
  await ensureNeonSchema();
  const sql = getSql();
  const [portfolioRows, cycleRows] = await sql.transaction(
    (transaction) => [
      transaction`
      SELECT snapshot, version
      FROM paper_portfolios
      WHERE id = 'primary'
      LIMIT 1
      `,
      transaction`
      SELECT cycle
      FROM paper_portfolio_cycles
      WHERE portfolio_id = 'primary'
      ORDER BY created_at DESC
      LIMIT ${limit}
      `,
    ],
    { isolationLevel: "RepeatableRead", readOnly: true },
  );

  const rawPortfolioRow = portfolioRows.at(0);
  if (!rawPortfolioRow) {
    throw new Error("The primary paper portfolio was not initialized.");
  }
  const portfolioRow = portfolioRowSchema.parse(rawPortfolioRow);
  const portfolio = portfolioSchema.parse(portfolioRow.snapshot);
  if (portfolio.version !== portfolioRow.version) {
    throw new Error("Paper portfolio version metadata is inconsistent.");
  }

  const history = cycleRows.map((rawRow) => {
    const row = cycleRowSchema.parse(rawRow);
    return storedResearchCycleSchema.parse(row.cycle);
  });
  return { history, portfolio, storage: "neon" };
}

async function commitNeonCycle(input: {
  readonly cycle: StoredResearchCycle;
  readonly portfolio: Portfolio;
}): Promise<CommitCycleResult> {
  await ensureNeonSchema();
  const sql = getSql();
  const cycle = storedResearchCycleSchema.parse(input.cycle);
  const portfolio = portfolioSchema.parse(input.portfolio);
  const rows = await sql`
    WITH updated AS (
      UPDATE paper_portfolios
      SET
        snapshot = ${JSON.stringify(portfolio)}::jsonb,
        version = ${portfolio.version},
        updated_at = NOW()
      WHERE id = ${portfolio.id}
        AND version = ${cycle.portfolioBeforeVersion}
      RETURNING id
    ), inserted AS (
      INSERT INTO paper_portfolio_cycles (
        cycle_id,
        portfolio_id,
        cycle,
        portfolio_before_version,
        portfolio_after_version
      )
      SELECT
        ${cycle.id},
        id,
        ${JSON.stringify(cycle)}::jsonb,
        ${cycle.portfolioBeforeVersion},
        ${cycle.portfolioAfterVersion}
      FROM updated
      RETURNING cycle_id
    )
    SELECT cycle_id FROM inserted
  `;

  if (rows.length > 0) {
    return { kind: "committed", storage: "neon" };
  }

  const currentRows = await sql`
    SELECT version
    FROM paper_portfolios
    WHERE id = ${portfolio.id}
    LIMIT 1
  `;
  const current = currentRows.at(0);
  if (!current) {
    throw new Error("The primary paper portfolio no longer exists.");
  }
  return {
    actualVersion: portfolioRowSchema
      .pick({ version: true })
      .parse(current).version,
    kind: "version_conflict",
    storage: "neon",
  };
}

function withLocalLock<T>(operation: () => Promise<T>): Promise<T> {
  const result = localQueue.then(operation, operation);
  localQueue = result.then(
    () => undefined,
    () => undefined,
  );
  return result;
}

async function writeLocalEnvelope(
  filePath: string,
  envelope: LocalPortfolioEnvelope,
): Promise<void> {
  await mkdir(path.dirname(filePath), { recursive: true });
  const temporaryPath = `${filePath}.${randomUUID()}.tmp`;
  await writeFile(
    temporaryPath,
    `${JSON.stringify(localPortfolioEnvelopeSchema.parse(envelope), null, 2)}\n`,
    "utf8",
  );
  await rename(temporaryPath, filePath);
}

async function readOrCreateLocalEnvelope(): Promise<LocalPortfolioEnvelope> {
  const filePath = localPortfolioPath();
  try {
    const text = await readFile(filePath, "utf8");
    const parsed: unknown = JSON.parse(text);
    return localPortfolioEnvelopeSchema.parse(parsed);
  } catch (error) {
    if (
      error instanceof Error &&
      "code" in error &&
      error.code === "ENOENT"
    ) {
      const envelope = localPortfolioEnvelopeSchema.parse({
        cycles: [],
        portfolio: createDefaultPortfolio(),
      });
      await writeLocalEnvelope(filePath, envelope);
      return envelope;
    }
    throw error;
  }
}

async function readLocalRecord(limit: number): Promise<PortfolioRecord> {
  return withLocalLock(async () => {
    const envelope = await readOrCreateLocalEnvelope();
    return {
      history: envelope.cycles.slice(-limit).reverse(),
      portfolio: envelope.portfolio,
      storage: "local",
    };
  });
}

async function commitLocalCycle(input: {
  readonly cycle: StoredResearchCycle;
  readonly portfolio: Portfolio;
}): Promise<CommitCycleResult> {
  return withLocalLock(async () => {
    const envelope = await readOrCreateLocalEnvelope();
    if (envelope.portfolio.version !== input.cycle.portfolioBeforeVersion) {
      return {
        actualVersion: envelope.portfolio.version,
        kind: "version_conflict",
        storage: "local",
      };
    }

    const nextEnvelope = localPortfolioEnvelopeSchema.parse({
      cycles: [...envelope.cycles, input.cycle],
      portfolio: input.portfolio,
    });
    await writeLocalEnvelope(localPortfolioPath(), nextEnvelope);
    return { kind: "committed", storage: "local" };
  });
}

export async function readPortfolioRecord(
  historyLimit = 10,
): Promise<PortfolioRecord> {
  const limit = historyLimitSchema.parse(historyLimit);
  return storageMode() === "neon"
    ? readNeonRecord(limit)
    : readLocalRecord(limit);
}

export async function commitPortfolioCycle(input: {
  readonly cycle: StoredResearchCycle;
  readonly portfolio: Portfolio;
}): Promise<CommitCycleResult> {
  const cycle = storedResearchCycleSchema.parse(input.cycle);
  const portfolio = portfolioSchema.parse(input.portfolio);
  if (
    cycle.portfolioAfterVersion !== portfolio.version ||
    cycle.portfolioAfterVersion !== cycle.portfolioBeforeVersion + 1
  ) {
    throw new Error("Cycle and portfolio versions do not form one atomic update.");
  }
  if (portfolio.id !== "primary") {
    throw new Error("Only the primary paper portfolio may be updated.");
  }
  return storageMode() === "neon"
    ? commitNeonCycle({ cycle, portfolio })
    : commitLocalCycle({ cycle, portfolio });
}
