# Architecture

How the pieces fit together. For *why*, see [DECISIONS.md](DECISIONS.md); for
running it, [OPERATIONS.md](OPERATIONS.md).

- [The shape of the thing](#the-shape-of-the-thing)
- [Data model](#data-model)
- [Request flows](#request-flows)
- [Rendering](#rendering)
- [Database connection](#database-connection)
- [File map](#file-map)
- [A note on error handling](#a-note-on-error-handling)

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

| `queries.ts` (reads) | Returns |
| --- | --- |
| `listOpenCheckouts(building?)` | What's out now, longest-out first |
| `findOpenCheckoutsForStudent(id)` | One student's open carts — never building-scoped |
| `lastKnownStudent(id)` | Name and phone for check-out prefill |
| `listCarts()` | The fleet with current status folded in |
| `listAvailableCarts()` | Active, un-checked-out carts — backs the picker |
| `listBuildings()` | Distinct buildings in use, for the filters |
| `getStats(building?)` | Available / out / retired / total |
| `listTransactions(filters)` | The ledger; also backs the CSV |
| `getOutTimestamps(ids)` | Check-out times, so RETURN rows can carry a duration |

| `actions.ts` (writes) | Does |
| --- | --- |
| `resolveScan(raw)` | Decides what a badge scan means |
| `checkoutCart(input)` | Writes the OUT row; creates the cart first when `input.newCart` says so |
| `returnCart(outId)` | Claims the checkout, writes the RETURN row |
| `undoTransaction(id)` | Reverses the last action on a cart |
| `addCart` / `addCartsBatch` | Fleet intake |
| `setCartBuilding` / `assignBuilding` | Tag one cart, or a range |
| `setCartActive` | Retire or restore |
| `deleteCart` | Hard delete, refused once history exists |

## Data model

Two tables.

**`carts`** — the physical fleet.

| column       | notes                                                |
| ------------ | ---------------------------------------------------- |
| `id`         | surrogate key                                        |
| `number`     | what's painted on the cart; unique; what staff pick  |
| `active`     | `false` = retired (broken, lost); keeps its history  |
| `building`   | residence hall it's staged at; null = untagged       |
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
| `building`       | the cart's building **at the time of this transaction**        |
| `linked_out_id`  | on a `RETURN` row: the `OUT` row it closes                    |
| `closed`         | on an `OUT` row: `false` while the cart is out                |
| `created_at`     | when it happened                                              |

Student contact details are denormalized onto each transaction on purpose —
see [DECISIONS.md](DECISIONS.md#no-students-table). `building` is denormalized
for the same reason and is written by `checkoutCart` from the cart's current
tag, then carried forward onto the RETURN row; see
[DECISIONS.md](DECISIONS.md#buildings).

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
3. The ledger is queried for open checkouts under that ID — across every
   building, never scoped by the desk's filter.
4. The result decides the UI: `return` (one or many) or `checkout`.
5. On `checkout`, `lastKnownStudent` supplies name and phone from that student's
   most recent transaction, so a repeat visitor is a two-field confirmation
   rather than a full retype. The cart number is then picked from
   `listAvailableCarts()` rather than typed blind.

The client never tells the server what the scan *means*. That's the whole point:
staff cannot put the desk into the wrong mode.

### Choosing a cart

`listAvailableCarts()` returns active carts with no open checkout. It feeds the
`Combobox` in `ScanConsole` — a text input with its own dropdown, shared with
the building fields on `/carts` — and is refreshed by the same 15-second poll as
the rest of the page.

It is a snapshot, not a lock. Between render and submit another desk can take a
cart, so `checkoutCart` still validates and the partial unique index still
decides. The picker exists to keep typos and already-out carts off the common
path — see [DECISIONS.md](DECISIONS.md#cart-picker).

A cart that isn't in the list at all can be added without leaving the desk. The
combobox offers a final *Add cart 41 to Pritchard Hall* row; choosing it sets
`newCart: { building }` on the `checkoutCart` call, and the action inserts the
cart and the OUT row in the same request. The building is the desk's current
`?building=` filter, or `null` when unfiltered.

Three things hold that path together. Creation is opt-in — `ScanConsole` tracks
the exact number staff confirmed, so editing the field afterwards disarms it and
a bare Enter still fails. An existing cart always wins: if the number turns out
to exist, retired or already out, the action uses that row and returns the
ordinary message. And a `23505` on `carts.number` — two desks confirming the
same number — is caught, re-read, and carried into the normal check-out path.
See [DECISIONS.md](DECISIONS.md#new-cart-at-checkout).

### Filtering by building

`?building=Name` on `/` and `/transactions` is read server-side and passed into
`listOpenCheckouts`, `getStats`, and `listTransactions`. It lives in the URL
rather than component state so it survives `LiveRefresh`'s `router.refresh()`
and can be bookmarked.

Comparison is case-insensitive against `transactions.building` — the value
stamped at check-out, not the cart's current tag. `listBuildings()` derives the
menu from `carts.building`, so the filter offers exactly the halls in use.

Returns are the deliberate exception: `findOpenCheckoutsForStudent` never
applies the filter. See [DECISIONS.md](DECISIONS.md#buildings).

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
- `LiveRefresh` polls `router.refresh()` every 15 seconds on `/` and `/carts`
  so a desk sees other desks' work. It stands down while the tab is hidden or
  while a form field other than the scan box has focus, and fires immediately
  when a hidden tab becomes visible. See
  [DECISIONS.md](DECISIONS.md#polling-not-realtime).
- All displayed times are pinned to `DISPLAY_TIME_ZONE`, never the host's local
  zone, so server renders (UTC on Vercel) and client renders agree with each
  other and across devices.

## Database connection

`src/db/index.ts` picks a driver at runtime:

- **`DATABASE_URL` set** → `@neondatabase/serverless` over HTTP. One round trip
  per statement, no pool to leak across lambda invocations. Every instance and
  every device shares this one database; that is the whole multi-desk story.
- **unset** → `@electric-sql/pglite`, real Postgres compiled to WASM, persisted
  to `./.pgdata`. Development only, and **single-process**: two processes on one
  data directory won't error and won't see each other's writes.
- **unset while deployed** (`VERCEL=1`, or `NODE_ENV=production` without
  `ALLOW_LOCAL_DB=1`) → startup throws, rather than serving an app backed by
  disposable per-instance storage. See
  [DECISIONS.md](DECISIONS.md#fail-fast-on-missing-database-url).

Both are the Postgres dialect, so the same SQL, the same schema, and the same
Drizzle query builder work in both. The connection is cached in a module-level
promise; a failed connection is *not* cached, so the next request retries.

Schema creation is a list of idempotent `CREATE ... IF NOT EXISTS` statements in
`src/db/bootstrap.ts`. Each entry must be a single statement — the Neon HTTP
driver rejects multi-statement queries.

`ensureSchema` runs `SCHEMA_PROBE` first and skips the DDL entirely once the
schema is current, so a warm database costs one cheap query per cold start
instead of a dozen DDL round trips.

That probe checks for the **most recently added column**, not merely that the
tables exist. Columns added after the first release ship as
`ALTER TABLE ... ADD COLUMN IF NOT EXISTS` entries in the same list, and a probe
that only asked "does `transactions` exist?" would short-circuit on an
already-deployed database and skip them — leaving a live database one column
behind the code that queries it. Whenever a column is added, repoint
`SCHEMA_PROBE` at it.

On a brand-new database several
serverless instances can run the DDL simultaneously; `IF NOT EXISTS` alone
doesn't cover that, because concurrent catalog writes surface as
duplicate-object or "tuple concurrently updated" errors. Those are caught and
treated as success — the loser of the race ends up with the same schema.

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
    ScanConsole.tsx         the scan box, its three modes, the cart picker
    OutCartsBoard.tsx       live board, ticking durations
    StatCards.tsx           available / out / overdue / total
    CartManager.tsx         single add, batch add, building tagging, fleet list
    BuildingFilter.tsx      URL-backed building selector
    LiveRefresh.tsx         cross-device polling
  db/
    index.ts                driver selection + bootstrap
    schema.ts               Drizzle table definitions
    bootstrap.ts            idempotent DDL
    errors.ts               Postgres error classification (unwraps `.cause`)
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
  smoke-test.ts             end-to-end checks against a scratch database
```

## A note on error handling

Drizzle wraps driver errors in a `DrizzleQueryError` whose message is the failed
SQL, so the Postgres SQLSTATE lives on `.cause`. Reading `error.code` off what
Drizzle throws always yields `undefined` — and because the classification then
returns `false`, the error propagates instead of being handled. In this codebase
that meant a second desk checking out an already-issued cart got a crashed page
instead of "Cart 5 is already checked out."

`src/db/errors.ts` walks the cause chain. Use `isUniqueViolation` and
`isConcurrentDdlRace` from there rather than inspecting errors inline; both
paths are covered by `npm run test:smoke`.
