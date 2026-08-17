import { sql } from "drizzle-orm";
import type { NeonHttpDatabase } from "drizzle-orm/neon-http";

import { BOOTSTRAP_STATEMENTS } from "./bootstrap";
import { isConcurrentDdlRace } from "./errors";
import * as schema from "./schema";

/**
 * Both drivers expose the same query-builder surface for everything this app
 * does, so the rest of the codebase is written against one type. Interactive
 * transactions are deliberately not used: the Neon HTTP driver has no support
 * for them, so writes are structured as single atomic statements instead
 * (see `src/lib/actions.ts`).
 */
export type AppDatabase = NeonHttpDatabase<typeof schema>;

const LOCAL_DATA_DIR = process.env.PGLITE_DATA_DIR ?? "./.pgdata";

let cached: Promise<AppDatabase> | undefined;

/**
 * The embedded fallback writes to the local filesystem, which on a serverless
 * host is per-instance and erased between invocations. Two devices would see
 * two different databases and neither would keep its data — so a deployment
 * without DATABASE_URL fails loudly instead of appearing to work.
 */
function assertDeployableConfig(url: string | undefined) {
  if (url) return;

  const isDeployed =
    process.env.VERCEL === "1" ||
    (process.env.NODE_ENV === "production" && !process.env.ALLOW_LOCAL_DB);

  if (isDeployed) {
    throw new Error(
      "DATABASE_URL is not set. This deployment would fall back to an " +
        "embedded per-instance database: data would not persist and would " +
        "not be shared between devices. Set DATABASE_URL to your Vercel " +
        "Postgres / Neon pooled connection string. (To run a production " +
        "build locally against the embedded database on purpose, set " +
        "ALLOW_LOCAL_DB=1.)",
    );
  }
}

async function connect(): Promise<AppDatabase> {
  const url = process.env.DATABASE_URL;
  assertDeployableConfig(url);

  let db: AppDatabase;

  if (url) {
    // Production / preview: serverless Postgres over HTTP (Vercel Postgres,
    // Neon). One round trip per statement, no connection pool to leak across
    // lambda invocations, and every instance talks to the same database — the
    // multi-device story depends on this branch.
    const { neon } = await import("@neondatabase/serverless");
    const { drizzle } = await import("drizzle-orm/neon-http");
    db = drizzle(neon(url), { schema });
  } else {
    // Local development: embedded Postgres compiled to WASM, persisted to
    // disk. Same dialect as production, but nothing to install or run.
    const { PGlite } = await import("@electric-sql/pglite");
    const { drizzle } = await import("drizzle-orm/pglite");
    const client = new PGlite(LOCAL_DATA_DIR);
    db = drizzle(client, { schema }) as unknown as AppDatabase;
  }

  await ensureSchema(db);
  return db;
}

/** True once the tables exist, so warm starts skip the DDL entirely. */
async function schemaExists(db: AppDatabase): Promise<boolean> {
  try {
    const result = await db.execute(
      sql`SELECT to_regclass('public.transactions') IS NOT NULL AS present`,
    );
    const rows = (result as unknown as { rows?: Array<{ present?: unknown }> })
      .rows;
    return rows?.[0]?.present === true;
  } catch {
    // If the probe itself fails, fall through and let the DDL decide.
    return false;
  }
}

/**
 * Serverless cold starts arrive in parallel, so several instances can run this
 * at the same moment against a brand-new database. `IF NOT EXISTS` is not
 * enough on its own — concurrent catalog writes surface as duplicate-object or
 * "tuple concurrently updated" errors — so those are treated as success. The
 * loser of the race gets the same schema either way.
 */
async function ensureSchema(db: AppDatabase) {
  if (await schemaExists(db)) return;

  for (const statement of BOOTSTRAP_STATEMENTS) {
    try {
      await db.execute(sql.raw(statement));
    } catch (error) {
      if (!isConcurrentDdlRace(error)) throw error;
    }
  }
}

/** Returns the shared connection, creating and bootstrapping it on first use. */
export function getDb(): Promise<AppDatabase> {
  cached ??= connect().catch((error) => {
    // Don't cache a failed connection: the next request should retry.
    cached = undefined;
    throw error;
  });
  return cached;
}

export { schema };
