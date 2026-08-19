# Hokie Cart Check-Out

Move-in cart tracking for Virginia Tech. Built for a folding table at a
residence hall entrance: a student scans their Hokie Passport, staff pick a cart
and take a name and phone, and the cart is out. When the student comes back they
scan the same badge and the cart is in — no mode switch, no lookup, no second
screen.

Everything lands in an append-only ledger that exports to CSV.

<!-- Inspired by https://github.com/acohrssen/cartmovein -->

## Quick start

```bash
npm install
npm run seed:sample   # optional demo data
npm run dev
```

Open <http://localhost:3000>. There's no database to install — development runs
on an embedded Postgres (PGlite) in `./.pgdata`.

> **If `.env.local` exists, `npm run dev` uses whatever `DATABASE_URL` it
> contains.** Next.js loads that file automatically, so a file left behind by
> `vercel env pull` points local development at your *production* database.
> Rename it to `.env.vercel` unless that's what you want.

## How the desk works

**One scan box does everything.** The badge scan is resolved against the ledger,
which decides what it means:

| What the ledger says        | What happens                                    |
| --------------------------- | ----------------------------------------------- |
| Student has a cart out      | Returned immediately, with an Undo button        |
| Student has two or more out | A short list appears — tap the cart coming back  |
| Student has nothing out     | Check-out form opens, ID prefilled               |
| Student has been here before| Name and phone prefill too — staff just confirm  |

Only the **student ID** is scanned. The **cart number is picked** from a list of
what's genuinely available — a text box with a dropdown of tiles, so staff can
tap a cart or just type `37` and press Enter. A cart that isn't in the fleet yet
can be added from that same dropdown, tagged with whichever building the desk is
filtered to. Carts already out, retired, or not in
the fleet aren't offered. Name and phone are typed by hand.

`Esc` resets to the scan box at any point.

**Scanner setup:** any USB or Bluetooth scanner in keyboard-wedge (HID) mode —
the kind that "types" what it reads — configured to send Enter after the
payload. That's the whole configuration; no driver, no vendor SDK. Stray prefix
and control characters are stripped automatically.

## Pages

- **Check-Out Desk** (`/`) — scan box, live counts, and the board of carts
  currently out. Longest-out first, with a duration bar that turns orange past
  90 minutes and red past 180.
- **Carts** (`/carts`) — the fleet. Add one at a time or batch-add with ranges
  (`1-50, 60, 62`, `A1-A24`, `001-010`, optional prefix) with a live preview.
  Tag carts with their building. Retire to keep history; delete only works while
  a cart has none.
- **Transactions** (`/transactions`) — the full ledger with date, type,
  building, and free-text filters, plus **Download CSV**.

## Buildings

Carts can be tagged with the residence hall they're staged at — inline per cart,
by range, or as part of a batch add. Once anything is tagged, a building filter
appears on the desk and on Transactions, narrowing the counts, the out-now
board, and the ledger.

The filter lives in the URL, so a desk working one hall can bookmark
`/?building=Pritchard%20Hall`. It also decides where a cart added at the desk
lands: filtered to Pritchard, a new cart is tagged Pritchard; unfiltered, it's
left untagged.

Two deliberate limits:

- **Returns are never filtered.** A badge scan searches every building, because
  students hand carts back wherever they end up.
- **The building is stamped on each transaction**, not looked up at export time.
  Move a cart between halls and its past trips still report where they actually
  happened.

Untagged carts are a normal state; they just don't appear under any filter.

## CSV export

```
GET /api/export?from=YYYY-MM-DD&to=YYYY-MM-DD&kind=OUT|RETURN&building=Name&q=search
```

One row per transaction:

```
transaction_id, type, cart_number, building, student_id, student_name, phone,
timestamp_iso, timestamp_local, linked_checkout_id, duration_minutes
```

`duration_minutes` is filled in on `RETURN` rows, so turnaround charts need no
row-pairing downstream. `timestamp_local` is campus time for humans;
`timestamp_iso` is UTC for machines.

## Multiple desks

Every device points at the same deployment and the same database — nothing to
pair or sync by hand. Screens re-read the server every 15 seconds, and
immediately when a tab returns to the foreground.

Correctness doesn't rely on that refresh: the database enforces that a cart can
only be out once, so two desks scanning the same cart produce one success and
one clear message. A stale board can produce an error; it can't produce a wrong
record. See [OPERATIONS](docs/OPERATIONS.md#multiple-desks).

> Multi-device behavior **can't be tested against the local database** — PGlite
> is single-process, and two `npm run dev` instances silently won't see each
> other's writes. Point them at a real `DATABASE_URL`.

## Tests

```bash
npm run test:smoke
```

Drives the real Server Actions against a throwaway database and deletes it
afterward: fleet intake, building tagging, scan routing, the cart picker, both
collision cases, undo, CSV shape, and timezone boundaries. A few seconds, no
setup. Run it before deploying.

There is no lint script — `next lint` was removed in Next 16 and no ESLint
config replaced it. `npx tsc --noEmit` and `npm run build` are the gate.

## Deploying

Create a Postgres database, set `DATABASE_URL` to its **pooled** connection
string for Production and Preview, and deploy. The schema creates itself on
first request. Full steps, the environment-variable table, and the move-in-day
runbook are in [docs/OPERATIONS.md](docs/OPERATIONS.md).

## Documentation

| Document | What's in it |
| --- | --- |
| [docs/OPERATIONS.md](docs/OPERATIONS.md) | Deploying, configuring, and running a shift |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | How the pieces fit together |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Why each significant choice was made |
| [CLAUDE.md](CLAUDE.md) | Working notes for Claude Code |

## Stack

Next.js 16 (App Router) · React 19 · TypeScript · Tailwind CSS v4 ·
Drizzle ORM · Postgres (Neon in production, PGlite locally)
