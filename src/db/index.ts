import { sql } from "drizzle-orm";
import type { NeonHttpDatabase } from "drizzle-orm/neon-http";

import { BOOTSTRAP_STATEMENTS } from "./bootstrap";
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

async function connect(): Promise<AppDatabase> {
  const url = process.env.DATABASE_URL;
  let db: AppDatabase;

  if (url) {
    // Production / preview: serverless Postgres over HTTP (Vercel Postgres,
    // Neon). One round trip per statement, no connection pool to leak across
    // lambda invocations.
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

  for (const statement of BOOTSTRAP_STATEMENTS) {
    await db.execute(sql.raw(statement));
  }

  return db;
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
