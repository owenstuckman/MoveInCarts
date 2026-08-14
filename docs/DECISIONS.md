# Design decisions

Why the code looks the way it does. Each entry states the decision, the reason,
and what it costs — the cost matters most, because that's what a future change
has to weigh.

---

## One scan box, no mode switch

**Decision.** The desk has a single input. A badge scan is resolved against the
ledger, and the ledger decides whether it means "check out" or "return."

**Why.** The requirement was that a student scans their badge and it just shows
as a return. Generalizing that: the system already knows whether this person has
a cart. Asking staff to press "Return mode" before scanning adds a step that can
be forgotten, and a forgotten mode switch produces a *wrong* transaction rather
than a failed one. Wrong data is worse than no data.

It also collapses the busiest interaction to one gesture. During a move-in rush
the difference between one action and three per student is the length of the
line.

**Cost.** A student who somehow has a cart out and wants a *second* one can't
get it from a scan alone — the scan is interpreted as a return. In practice one
cart per person is the policy, and the multi-cart chooser covers the case where
the policy is relaxed (a returning student picks which cart they're bringing
back). If second checkouts ever become routine, the chooser needs a "check out
another cart" option added to it.

---

## The ledger is the source of truth

**Decision.** `transactions` is append-only. Every check-out and every return is
a row. Nothing is updated in place except the `closed` flag.

**Why.** The deliverable is a CSV of transactions. If transactions are the
output, they should be the storage, not something reconstructed from a mutable
state table at export time. It also means the export can never disagree with
what the desk saw, and a dispute about who had cart 14 at 3pm is answerable.

**Cost.** Every "what's out right now" question is a query with a predicate, not
a column read. The partial index makes that cheap, but it's still indirection.

---

## No `status` column on carts {#no-status-column-on-carts}

**Decision.** `carts` has no `status`. A cart's availability is derived from the
ledger.

**Why.** A status column and a ledger are two representations of the same fact,
and they will eventually disagree — a write that lands in one and not the other
leaves a cart permanently "out" that's sitting on the rack, or vice versa.
Deriving it means there is exactly one thing to get right.

**Cost.** `listCarts` needs a LEFT JOIN against the open-checkout predicate
rather than reading a column. Negligible at this scale (hundreds of carts, low
thousands of transactions per season).

**If you're tempted to add one:** the thing you actually want is probably a
materialized view or a cached count. Adding the column reintroduces exactly the
drift this avoided.

---

## The `closed` flag exists to make a constraint possible

**Decision.** `OUT` rows carry a `closed` boolean, redundant with the existence
of a `RETURN` row pointing at them.

**Why.** The invariant worth enforcing in the database is "a cart can only be
out once at a time." Expressed naturally that's a partial unique index whose
predicate is "no matching RETURN row exists" — and Postgres does not allow
subqueries in index predicates. A boolean the return path flips is expressible:

```sql
CREATE UNIQUE INDEX transactions_one_open_per_cart
  ON transactions (cart_id) WHERE kind = 'OUT' AND closed = false;
```

The redundancy buys a real constraint. Without it, "cart already checked out"
would be a read-then-write check in application code, which two simultaneous
scans can both pass.

**Cost.** Two facts to keep consistent (`closed` and `linked_out_id`). Both are
written by `returnCart` and reversed by `undoTransaction`, and those are the only
two places that touch either.

---

## No interactive transactions

**Decision.** `db.transaction()` is never used. Multi-step writes are a single
atomic statement followed by dependent ones.

**Why.** Production runs on Neon over HTTP, which has no interactive
transactions — each statement is its own request. Writing code that depends on
`BEGIN`/`COMMIT` would work locally on PGlite and silently fail to be atomic in
production, which is the worst possible failure mode.

So `returnCart` claims the checkout with a conditional `UPDATE ... RETURNING`
first. That single statement is atomic on its own, and whoever wins it owns the
return. The `RETURN` row insert that follows can't be raced, because only one
caller ever gets there.

**Cost.** A crash between the CAS and the insert would leave a closed `OUT` row
with no `RETURN` row — the cart reads as available (correct) but the CSV loses a
return event. The window is milliseconds and the failure is recoverable by hand.
Interactive transactions would close it, at the price of a connection-pooled
driver and its cold-start cost on every serverless invocation.

---

## Postgres both places, two drivers

**Decision.** `DATABASE_URL` set → Neon over HTTP. Unset → PGlite, embedded
Postgres in WASM, on disk at `./.pgdata`.

**Why.** `npm install && npm run dev` should produce a working app. Requiring
Docker or a local Postgres install for a tool that a student staffer might need
to run on a laptop the morning of move-in is a real barrier — and Docker was in
fact unavailable on the machine this was built on.

The alternative — SQLite locally, Postgres in production — means two dialects,
two sets of type quirks, and bugs that only appear after deploy. PGlite is
actual Postgres, so the same SQL and the same schema run in both places.

**Cost.** Two drivers in `package.json`, a `serverExternalPackages` entry so the
WASM bundle isn't webpack-processed, and one `as unknown as AppDatabase` cast to
reconcile the two driver types behind a single interface.

---

## No migration tool {#no-migration-tool}

**Decision.** Schema is a list of idempotent `CREATE ... IF NOT EXISTS`
statements in `src/db/bootstrap.ts`, run on first connection. No drizzle-kit, no
migration files.

**Why.** Two tables and a seasonal lifecycle. The database is created once, used
for a few weeks of move-in, and exported. A migration runner is machinery for a
schema that evolves against data that must survive — neither is true here.
Self-bootstrapping also means a fresh Vercel Postgres works with zero deploy
steps beyond setting the environment variable.

**Cost.** `bootstrap.ts` and `schema.ts` describe the same tables and are kept in
sync by hand. Adding a column means editing both. And there is no path for
altering an existing table in place — a real schema change against a database
with data would need a hand-written `ALTER`. If this ever outgrows two tables,
adopt drizzle-kit and generate the initial migration from `schema.ts`.

---

## No students table {#no-students-table}

**Decision.** Name and phone are copied onto every transaction rather than
stored once per student.

**Why.** The transaction is a record of what staff were told *at that moment*.
If a student gives a different phone number the next day, the old transaction
should still show the number that was on file when that cart went out — that's
what makes the ledger evidence. A normalized `students` table would rewrite
history on every update.

Prefill gives the ergonomic benefit of normalization without the semantic cost:
`lastKnownStudent` reads the most recent transaction for that ID and fills the
form, and staff confirm or correct it.

**Cost.** Contact details are duplicated across rows, and correcting a typo
doesn't propagate backward. Both are acceptable — the CSV is meant to be a log,
not a directory.

---

## Server Actions instead of an API

**Decision.** Writes are Server Actions. The only HTTP endpoint is
`/api/export`.

**Why.** Every mutation has exactly one caller — the component next to it. A
REST layer would add a serialization boundary, hand-written fetch calls, and a
second place to validate, all for a UI with one client. Actions are typed
end-to-end and delete a whole layer.

The CSV export is an endpoint because it needs `Content-Disposition` to trigger a
download, and because a shareable URL with filters in the query string is
genuinely useful — Housing can bookmark "yesterday's returns."

**Cost.** Server Actions are a Next.js/Vercel-shaped commitment. Moving this off
Vercel means rewriting `actions.ts` as route handlers. Given the deploy target
was specified, that's a fair trade.

---

## Actions return results, they don't throw

**Decision.** Every action returns `{ok: true, data}` or `{ok: false, error}`.

**Why.** Nearly every failure here is an expected outcome staff need to read —
"that cart is already checked out," "cart 14 isn't in the system." Those aren't
exceptions, they're answers. Throwing would route them through an error boundary
that can't say anything useful, and would lose the desk's place in the workflow.
Genuine faults (a dead database) still throw and hit the boundary.

The error strings are written as instructions rather than diagnostics, because a
student staffer at 7am is the reader.

---

## Focus is managed aggressively

**Decision.** `ScanConsole` pulls keyboard focus back to the scan box, including
a 1.2-second interval that reclaims it whenever focus has fallen to `<body>`.

**Why.** A keyboard-wedge scanner types into whatever has focus. If focus is
nowhere — someone clicked an empty part of the page — the scan goes into the
void, silently. There's no error, no beep, nothing: the cart just leaves without
a record. Polling for lost focus is inelegant and it prevents the single worst
failure this app has.

The interval only fires when focus is on `document.body`, so it never steals
focus from the name or phone field mid-typing.

**Cost.** A timer running on the dashboard, and a rule that any new focusable UI
on `/` must hand focus back when it closes.

---

## Undo, not an admin edit screen

**Decision.** The only correction mechanism is an Undo button on the last
action's flash banner.

**Why.** Mis-scans happen constantly at a busy desk — wrong cart number typed,
badge scanned twice, wrong student. The correction has to be available in the
two seconds after it happens, from the same screen, without leaving the line
waiting. A general-purpose edit screen would take longer to build, be used
rarely, and make the ledger arbitrarily mutable.

**Cost.** A mistake noticed ten minutes later has no in-app fix. Given the CSV
is the deliverable and it's editable downstream, that's acceptable; the
alternative is auditing who edited what, which is a much larger feature.

---

## Batch entry parses ranges, with a live preview

**Decision.** `parseCartSpec` accepts `1-50, 60, 62`, `A1-A24`, `001-010`, and an
optional prefix, and the UI previews the expansion before anything is written.

**Why.** Fleet intake is a once-a-season, high-volume, high-stakes action:
someone typing 400 cart numbers by hand will make mistakes, and a typo'd range
inserts hundreds of wrong rows. The preview turns a destructive-feeling action
into a reviewable one. Zero-padding is preserved because carts labeled `001` and
`1` are different carts to the person reading the sticker.

Insertion uses `ON CONFLICT DO NOTHING` and reports added-vs-skipped, so re-running
a batch after adding ten more carts is safe rather than an error.

**Cost.** A parser with its own edge cases (backwards ranges, mismatched
prefixes, a 2000-cart cap). All are covered by explicit error messages.

---

## Deletion is refused once a cart has history

**Decision.** `deleteCart` fails if any transaction references the cart;
retiring is offered instead.

**Why.** The foreign key cascades. Deleting a cart with history would silently
delete that history from the ledger — the exact records the CSV exists to
preserve. Retiring removes it from circulation and keeps every row.

---

## Virginia Tech palette as design tokens

**Decision.** Chicago Maroon (`#861F41`) and Burnt Orange (`#E5751F`) are defined
as Tailwind v4 `@theme` tokens in `globals.css`; components never write hex.

**Why.** The brand colors carry meaning here — maroon is chrome and identity,
orange is "out." Status colors (green available, red very overdue) were picked to
stay distinguishable *next to* maroon and orange rather than competing with them,
which is why "out" is orange and not yellow. Tokens keep that relationship
adjustable in one place.
