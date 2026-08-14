# Architecture

## The shape of the thing

```
Browser                          Server (Vercel)                Postgres
──────────────────────────────   ────────────────────────────   ─────────────────
ScanConsole  ──server action──▶  src/lib/actions.ts  ──write──▶  transactions
OutCartsBoard                            │                       carts
CartManager                              │
                                         ▼
page.tsx (RSC) ◀──rendered HTML── src/lib/queries.ts ──read───▶  (same tables)

/transactions "Download CSV" ──▶ /api/export ──▶ src/lib/csv.ts ──▶ queries.ts
```

Two modules own all database access:

- **`src/lib/queries.ts`** — every read. Pure functions, no side effects, safe to
  call from Server Components and from the export route alike.
- **`src/lib/actions.ts`** — every write. All exports are Server Actions
  (`"use server"`), all return `ActionResult<T>` rather than throwing, and each
  one calls `refresh()` to revalidate the three pages after a successful write.

Nothing else imports `@/db` directly. If a component needs data, it goes through
one of those two files. This is what keeps the "one open checkout per cart"
invariant enforceable in a single place.

## Data model

Two tables.

**`carts`** — the physical fleet.

| column       | notes                                                |
| ------------ | ---------------------------------------------------- |
| `id`         | surrogate key                                        |
| `number`     | what's painted on the cart; unique; what staff type  |
| `active`     | `false` = retired (broken, lost); keeps its history  |
| `notes`      | free text, e.g. "sticky front-left wheel"            |
| `created_at` |                                                      |

**`transactions`** — the append-only ledger. Every check-out and every return is
a row here. This is the record of the season and the thing the CSV exports.

| column           | notes                                                        |
| ---------------- | ------------------------------------------------------------ |
| `id`             |                                                              |
| `cart_id`        | → `carts.id`                                                  |
| `kind`           | `'OUT'` or `'RETURN'`                                         |
| `student_id`     | normalized: alphanumerics only, uppercased                    |
| `student_name`   | typed by staff                                                |
| `phone`          | stored formatted, `(540) 555-0142`                            |
| `linked_out_id`  | on a `RETURN` row: the `OUT` row it closes                    |
| `closed`         | on an `OUT` row: `false` while the cart is out                |
| `created_at`     | when it happened                                              |

Student contact details are denormalized onto each transaction on purpose —
see [DECISIONS.md](DECISIONS.md#no-students-table).

### The central invariant

**A cart is out if and only if it has a transaction with
`kind = 'OUT' AND closed = false`.** There is no status column; status is
derived. The database enforces uniqueness directly:

```sql
CREATE UNIQUE INDEX transactions_one_open_per_cart
  ON transactions (cart_id)
  WHERE kind = 'OUT' AND closed = false;
```

Two staff members scanning the same cart out at the same moment cannot both
succeed — the second insert raises `23505` and `checkoutCart` turns it into
"Cart 14 is already checked out."

The `closed` flag exists only so this index can be written. A partial index
predicate cannot contain a subquery, so "has no matching RETURN row" is not
expressible; a boolean the return path flips is. It's redundant with
`linked_out_id`, and that redundancy is what buys the constraint.

## Request flows

### A badge scan

1. `ScanConsole` submits the raw scanner payload to `resolveScan`.
2. `normalizeStudentId` strips control characters and prefixes.
3. The ledger is queried for open checkouts under that ID.
4. The result decides the UI: `return` (one or many) or `checkout`.
5. On `checkout`, `lastKnownStudent` supplies name and phone from that student's
   most recent transaction, so a repeat visitor is a two-field confirmation
   rather than a full retype.

The client never tells the server what the scan *means*. That's the whole point:
staff cannot put the desk into the wrong mode.

### A return

`returnCart` does a compare-and-swap first:

```sql
UPDATE transactions SET closed = true
 WHERE id = $1 AND kind = 'OUT' AND closed = false
RETURNING *;
```

Whoever gets a row back owns the return and writes the `RETURN` row. Anyone else
gets "That cart was already returned." This matters because a scanner will
happily fire twice off one badge swipe.

### Undo

`undoTransaction` reverses the last thing that happened to a cart: deleting a
`RETURN` row also reopens the `OUT` row it closed; deleting an unreturned `OUT`
row just removes it. This is the only place the ledger is not append-only, and
it is deliberately limited to correcting a mis-scan that just happened — the
Undo button appears in the flash banner and nowhere else.

## Rendering

- All three pages are `export const dynamic = "force-dynamic"`. A cached cart
  board is a wrong cart board.
- Reads happen in Server Components; the client bundle carries no database code.
- `OutCartsBoard` is a Client Component only so durations can tick every 30
  seconds without a server round trip. The server sends timestamps; the client
  does the arithmetic.
- Writes call `revalidatePath` on the server and `router.refresh()` on the
  client. The first invalidates the cache, the second re-renders the current
  view.

## Database connection

`src/db/index.ts` picks a driver at runtime:

- **`DATABASE_URL` set** → `@neondatabase/serverless` over HTTP. One round trip
  per statement, no pool to leak across lambda invocations.
- **unset** → `@electric-sql/pglite`, real Postgres compiled to WASM, persisted
  to `./.pgdata`.

Both are the Postgres dialect, so the same SQL, the same schema, and the same
Drizzle query builder work in both. The connection is cached in a module-level
promise; a failed connection is *not* cached, so the next request retries.

Schema creation is a list of idempotent `CREATE ... IF NOT EXISTS` statements in
`src/db/bootstrap.ts`, executed once per connection. Each entry must be a single
statement — the Neon HTTP driver rejects multi-statement queries.

`src/db/schema.ts` mirrors the same shape in Drizzle for type inference and
query building. **The two must be kept in sync by hand.** That is the price of
having no migration runner; see [DECISIONS.md](DECISIONS.md#no-migration-tool).

## File map

```
src/
  app/
    layout.tsx              shell, nav, VT header
    page.tsx                the desk: stats + scan + out-board
    carts/page.tsx          fleet management
    transactions/page.tsx   ledger with filters
    api/export/route.ts     CSV download
    globals.css             Tailwind v4 + VT palette tokens
  components/
    ScanConsole.tsx         the scan box and its three modes
    OutCartsBoard.tsx       live board, ticking durations
    StatCards.tsx           available / out / overdue / total
    CartManager.tsx         single add, batch add, fleet list
  db/
    index.ts                driver selection + bootstrap
    schema.ts               Drizzle table definitions
    bootstrap.ts            idempotent DDL
  lib/
    actions.ts              all writes (Server Actions)
    queries.ts              all reads
    csv.ts                  CSV building + URL filter parsing
    parse.ts                scan/phone normalization, batch range syntax
    time.ts                 durations, severity thresholds
    config.ts               overdue thresholds
scripts/
  setup-db.ts               create schema on a fresh database
  seed-sample.ts            demo data / wipe (development only)
```
