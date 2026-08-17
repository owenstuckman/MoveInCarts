# Hokie Cart Check-Out

Move-in cart tracking for Virginia Tech. Built for a folding table at a
residence hall entrance: a student scans their Hokie Passport, staff type a cart
number, and the cart is out. When the student comes back, they scan the same
badge and the cart is in — no mode switch, no lookup, no second screen.

Everything lands in an append-only ledger that exports to CSV.

<!-- Inspired by https://github.com/acohrssen/cartmovein -->

## Quick start

```bash
npm install
npm run seed:sample   # optional demo data — see "Sample data" below
npm run dev
```

Open http://localhost:3000. No database to install: development runs on an
embedded Postgres (PGlite) stored in `./.pgdata`.

## How the desk works

**One scan box does everything.** The badge scan is looked up in the ledger and
routed automatically:

| What the ledger says            | What happens                                          |
| ------------------------------- | ----------------------------------------------------- |
| Student has a cart out          | It's returned immediately, with an Undo button         |
| Student has two or more out     | A short list appears — tap the cart coming back        |
| Student has nothing out         | Check-out form opens, ID prefilled                     |
| Student has been here before    | Name and phone prefill too — staff just confirm        |

The student ID only ever comes from the scanner (or the same box, typed, if a
badge won't read). The **cart number is picked from a list of what's actually
available**, not scanned — it's a text box with a dropdown, so staff can either
choose from the menu or type `37` and press Enter without touching the mouse.
Carts that are already out or retired aren't offered. Name and phone are typed
by hand.

Press `Esc` at any point to reset to the scan box.

### Scanner setup

Any USB/Bluetooth barcode scanner in keyboard-wedge mode works — the kind that
"types" what it reads. Configure it to send a carriage return (Enter) after the
payload; that's what submits the scan. Nothing else is required, and no driver
or vendor SDK is involved. Prefix or control characters the scanner adds are
stripped automatically.

## Pages

- **Check-Out Desk** (`/`) — the scan box, live counts, and the board of carts
  currently out. Rows sort longest-out first with a duration bar that turns
  orange past 90 minutes and red past 180. A summary strip at the top shows the
  aging split at a glance.
- **Carts** (`/carts`) — the fleet. Add one cart, or batch-add with ranges
  (`1-50, 60, 62`, `A1-A24`, `001-010`, plus an optional prefix) with a live
  preview before anything is written. Tag carts with the building they're
  staged at, one at a time or by range. Retire a cart to keep its history;
  delete only works while it has none.
- **Transactions** (`/transactions`) — the full ledger with date, type,
  building, and free-text filters, and a **Download CSV** button that exports
  exactly what the filters show.

## Buildings

Each cart can be tagged with the residence hall it's staged at. Tag them on the
**Carts** page — inline per cart, by range under **Assign carts to a
building**, or as part of a batch add.

Once anything is tagged, a **building filter** appears at the top of the desk
and on Transactions. Picking one narrows the counts, the out-now board, and the
ledger to that hall. The choice lives in the URL, so a desk that only works one
building can bookmark `/?building=Pritchard%20Hall` and land there every time.

Two things it deliberately does *not* do:

- **Returns are never filtered.** A student can hand a cart back at any desk,
  so a badge scan searches every building. Only the board and the counts narrow.
- **The building is stamped on the transaction, not looked up later.** Move a
  cart to another hall and its past trips still report where they actually
  happened — the same reason name and phone are stored per transaction.

Untagged carts are normal — they just don't appear under any building filter,
and the Carts page says how many are in that state.

## CSV export

```
GET /api/export
  ?from=YYYY-MM-DD&to=YYYY-MM-DD&kind=OUT|RETURN&building=Name&q=search
```

One row per transaction:

```
transaction_id, type, cart_number, building, student_id, student_name, phone,
timestamp_iso, timestamp_local, linked_checkout_id, duration_minutes
```

`duration_minutes` is filled in on `RETURN` rows, so turnaround time charts
without any row-pairing on the spreadsheet side. `timestamp_local` is Eastern
time for humans; `timestamp_iso` is UTC for machines.

## Multiple desks

Every device points at the same deployment and the same database — nothing to
pair, nothing to sync by hand. Screens re-read the server every 15 seconds (and
immediately when a tab is brought back to the foreground), so one desk's
checkout shows up on the others within about that long.

Correctness doesn't rely on that refresh. The database enforces that a cart can
only be out once, so if two desks scan the same cart at the same moment, one
succeeds and the other is told "Cart 14 is already checked out." Same for
returns. A stale board can produce an error message; it can't produce a wrong
record.

All timestamps render in campus time (`America/New_York`) rather than each
device's local zone, so two desks never disagree about when a cart went out.

> Multi-device behavior **can't be tested against the local development
> database** — it's single-process, and two `npm run dev` instances silently
> won't see each other's writes. Point them at a real `DATABASE_URL` instead.

## Configuration

| Variable | Default | Purpose |
| --- | --- | --- |
| `DATABASE_URL` | — | Pooled Postgres connection. **Required in any deployment**; a deployed build refuses to start without it. |
| `NEXT_PUBLIC_OVERDUE_MINUTES` | `90` | Minutes before a cart is flagged. The red threshold is always double. |
| `NEXT_PUBLIC_DISPLAY_TIME_ZONE` | `America/New_York` | Zone all timestamps render in. |
| `NEXT_PUBLIC_LIVE_REFRESH_MS` | `15000` | How often a screen picks up other desks' work. |
| `ALLOW_LOCAL_DB` | unset | Run a *local* production build against the embedded database. Never set in a deployment. |

## Sample data

`npm run seed:sample` loads 40 carts across three buildings (two left untagged
on purpose), 10 live checkouts spread across the overdue thresholds, one student
holding two carts, 14 completed trips, and one retired cart. Every name, ID,
phone number, and building in it is invented.

**Before production: `npm run seed:clear`.** It truncates both tables. When
`DATABASE_URL` is set, both seed commands refuse unless you add `--force`
(`npm run seed:clear -- --force`) — so a reflexive `seed:sample` can't wipe a
move-in day's records.

## Deploying to Vercel

1. Create a Postgres database (Vercel Postgres or Neon).
2. Set `DATABASE_URL` to the **pooled** connection string, for Production *and*
   Preview.
3. Deploy. The schema creates itself on first request; `npm run db:setup` does
   it ahead of time if you'd rather.

Nothing else to configure — no build command, no output directory. The build
never touches the database, so a missing `DATABASE_URL` surfaces at runtime as
an explicit startup error rather than a build failure or, worse, an app that
appears to work while writing to per-instance disposable storage.

`docs/OPERATIONS.md` has the move-in-day runbook.

## Tests

```bash
npm run test:smoke
```

Drives the real check-out desk logic against a throwaway database and deletes it
afterward: fleet intake, scan routing, both collision cases, undo, the fleet
rules, CSV shape, and timezone boundaries. Takes a few seconds and needs no
setup. Run it before deploying.

## Documentation

- `docs/ARCHITECTURE.md` — how the pieces fit together
- `docs/DECISIONS.md` — why each significant choice was made
- `docs/OPERATIONS.md` — deployment and move-in-day operations
- `CLAUDE.md` — working notes for Claude Code

## Stack

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS v4 ·
Drizzle ORM · Postgres (Neon in production, PGlite locally)
