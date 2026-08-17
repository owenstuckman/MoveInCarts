/**
 * Schema DDL, expressed as idempotent statements so it can run on any
 * connection without a migration runner. Each entry must be a *single*
 * statement: the Neon HTTP driver rejects multi-statement queries.
 *
 * Because there is no migration runner, columns added after the first release
 * appear twice: in the `CREATE TABLE` for a fresh database, and again as an
 * `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` for one that already exists.
 * Keep both in sync with `schema.ts`.
 */
export const BOOTSTRAP_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS carts (
     id serial PRIMARY KEY,
     number text NOT NULL UNIQUE,
     active boolean NOT NULL DEFAULT true,
     building text,
     notes text,
     created_at timestamptz NOT NULL DEFAULT now()
   )`,
  `CREATE TABLE IF NOT EXISTS transactions (
     id serial PRIMARY KEY,
     cart_id integer NOT NULL REFERENCES carts(id) ON DELETE CASCADE,
     kind text NOT NULL,
     student_id text NOT NULL,
     student_name text NOT NULL,
     phone text NOT NULL,
     building text,
     linked_out_id integer,
     closed boolean NOT NULL DEFAULT false,
     created_at timestamptz NOT NULL DEFAULT now()
   )`,
  // Added after the first release — no-ops on a fresh database.
  `ALTER TABLE carts ADD COLUMN IF NOT EXISTS building text`,
  `ALTER TABLE transactions ADD COLUMN IF NOT EXISTS building text`,
  `CREATE INDEX IF NOT EXISTS carts_active_idx ON carts (active)`,
  `CREATE INDEX IF NOT EXISTS carts_building_idx ON carts (building)`,
  `CREATE INDEX IF NOT EXISTS transactions_cart_idx ON transactions (cart_id)`,
  `CREATE INDEX IF NOT EXISTS transactions_student_idx ON transactions (student_id)`,
  `CREATE INDEX IF NOT EXISTS transactions_building_idx ON transactions (building)`,
  `CREATE INDEX IF NOT EXISTS transactions_linked_idx ON transactions (linked_out_id)`,
  // A cart can only have one open checkout at a time. Enforced by the database
  // so two people scanning at once can't double-issue the same cart.
  `CREATE UNIQUE INDEX IF NOT EXISTS transactions_one_open_per_cart
     ON transactions (cart_id)
     WHERE kind = 'OUT' AND closed = false`,
];

/**
 * Cheap "is the schema current?" probe, run on every cold start so a warm
 * database skips the DDL entirely.
 *
 * It checks for the *most recently added* column rather than merely that the
 * tables exist. A database created before that column would otherwise pass the
 * probe and never receive the `ALTER`s above, and every query naming the new
 * column would fail. Whenever a column is added, point this at it.
 */
export const SCHEMA_PROBE = `SELECT EXISTS (
   SELECT 1 FROM information_schema.columns
    WHERE table_schema = 'public'
      AND table_name = 'transactions'
      AND column_name = 'building'
 ) AS present`;
