/**
 * Creates the schema on whatever DATABASE_URL points at (or the local PGlite
 * store when it's unset). Safe to re-run — every statement is idempotent.
 *
 * The app also self-bootstraps on first query, so this exists mainly to
 * initialise a fresh production database from a laptop.
 */
import { getDb } from "../src/db";

async function main() {
  await getDb();
  console.log(
    process.env.DATABASE_URL
      ? "Schema ready on DATABASE_URL."
      : "Schema ready in local PGlite store (./.pgdata).",
  );
}

main().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
