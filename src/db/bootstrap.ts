/**
 * Schema DDL, expressed as idempotent statements so it can run on any
 * connection without a migration runner. Each entry must be a *single*
 * statement: the Neon HTTP driver rejects multi-statement queries.
 */
export const BOOTSTRAP_STATEMENTS: string[] = [
  `CREATE TABLE IF NOT EXISTS carts (
     id serial PRIMARY KEY,
     number text NOT NULL UNIQUE,
     active boolean NOT NULL DEFAULT true,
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
     linked_out_id integer,
     closed boolean NOT NULL DEFAULT false,
     created_at timestamptz NOT NULL DEFAULT now()
   )`,
  `CREATE INDEX IF NOT EXISTS carts_active_idx ON carts (active)`,
  `CREATE INDEX IF NOT EXISTS transactions_cart_idx ON transactions (cart_id)`,
  `CREATE INDEX IF NOT EXISTS transactions_student_idx ON transactions (student_id)`,
  `CREATE INDEX IF NOT EXISTS transactions_linked_idx ON transactions (linked_out_id)`,
  // A cart can only have one open checkout at a time. Enforced by the database
  // so two people scanning at once can't double-issue the same cart.
  `CREATE UNIQUE INDEX IF NOT EXISTS transactions_one_open_per_cart
     ON transactions (cart_id)
     WHERE kind = 'OUT' AND closed = false`,
];
