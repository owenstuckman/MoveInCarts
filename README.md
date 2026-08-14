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

Cart number, name, and phone are typed by hand; the student ID only ever comes
from the scanner (or the same box, typed, if a badge won't read).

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
  preview before anything is written. Retire a cart to keep its history; delete
  only works while it has none.
- **Transactions** (`/transactions`) — the full ledger with date, type, and
  free-text filters, and a **Download CSV** button that exports exactly what the
  filters show.

## CSV export

`GET /api/export?from=YYYY-MM-DD&to=YYYY-MM-DD&kind=OUT|RETURN&q=search`

One row per transaction:

```
transaction_id, type, cart_number, student_id, student_name, phone,
timestamp_iso, timestamp_local, linked_checkout_id, duration_minutes
```

`duration_minutes` is filled in on `RETURN` rows, so turnaround time charts
without any row-pairing on the spreadsheet side. `timestamp_local` is Eastern
time for humans; `timestamp_iso` is UTC for machines.

## Overdue thresholds

Default 90 minutes to flag, 180 to escalate. Change with
`NEXT_PUBLIC_OVERDUE_MINUTES` (the escalation is always double).

## Sample data

`npm run seed:sample` loads 40 carts, 10 live checkouts spread across the
overdue thresholds, one student holding two carts, 14 completed trips, and one
retired cart. Every name, ID, and phone number in it is invented.

**Before production: `npm run seed:clear`.** It truncates both tables, so never
point it at a database holding real records.

## Deploying to Vercel

1. Create a Postgres database (Vercel Postgres or Neon).
2. Set `DATABASE_URL` to the **pooled** connection string.
3. Deploy. The schema creates itself on first request; `npm run db:setup` does
   it ahead of time if you'd rather.

With `DATABASE_URL` unset the app silently uses the local embedded database —
fine for a laptop, wrong for a deployment. `docs/OPERATIONS.md` has the
move-in-day runbook.

## Documentation

- `docs/ARCHITECTURE.md` — how the pieces fit together
- `docs/DECISIONS.md` — why each significant choice was made
- `docs/OPERATIONS.md` — deployment and move-in-day operations
- `CLAUDE.md` — working notes for Claude Code

## Stack

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS v4 ·
Drizzle ORM · Postgres (Neon in production, PGlite locally)
