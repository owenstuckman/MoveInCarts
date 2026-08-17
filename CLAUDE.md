# CLAUDE.md

Guidance for Claude Code when working in this repository.

## What this is

A cart check-out desk for Virginia Tech move-in. Students scan their Hokie
Passport, take a cart, bring it back, scan again. Staff need it to be fast under
a line of people, and Housing needs a CSV of every transaction afterward.

Inspired by [acohrssen/cartmovein](https://github.com/acohrssen/cartmovein), but
rebuilt around a scanner-first workflow and an append-only ledger.

## Commands

```bash
npm run dev          # http://localhost:3000 — uses embedded Postgres, no setup
npm run build        # production build (also type-checks)
npm run test:smoke   # end-to-end checks against a throwaway database
npm run seed:sample  # load demo fleet + live checkouts + history
npm run seed:clear   # wipe all carts and transactions
npm run db:setup     # create schema on DATABASE_URL (or the local store)
npx tsc --noEmit     # type-check alone
```

There is no lint script: `next lint` was removed in Next 16 and no ESLint
config was added in its place. `tsc --noEmit` and the build are the gate.

**Run `npm run test:smoke` after touching `actions.ts`, `queries.ts`, the
schema, or anything in `src/lib/time.ts`.** It drives the real Server Actions
against a scratch database and covers the paths that are awkward to check by
hand — double check-out, double return, undo, CSV shape, and the timezone
boundaries. It refuses to run when `DATABASE_URL` is set.

## Architecture in one paragraph

Next.js App Router, React Server Components for reads, Server Actions for
writes, Drizzle over Postgres. `src/lib/queries.ts` is the only place that
reads, `src/lib/actions.ts` is the only place that writes, and pages/components
call into those two. There is no REST API except `/api/export`, which exists
because a CSV download needs real response headers.

See `docs/ARCHITECTURE.md` for the full picture and `docs/DECISIONS.md` for why
things are the way they are.

## Rules that matter here

**The ledger is append-only, and it is the source of truth.** A cart's status is
derived from it (`kind = 'OUT' AND closed = false`), never stored as a
`carts.status` column. If you find yourself adding one, read
`docs/DECISIONS.md#no-status-column-on-carts` first.

**Never use `db.transaction()`.** The production driver is Neon over HTTP, which
has no interactive transactions. Multi-step writes are structured as a single
atomic statement plus follow-ups — see `returnCart` in `src/lib/actions.ts` for
the compare-and-swap pattern this codebase uses.

**Don't break focus on the scan box.** `ScanConsole` deliberately keeps keyboard
focus. A barcode scanner types wherever focus happens to be, so a scan that
lands on the page body is a cart that silently walked away. Any new dialog,
toast, or autofocus elsewhere on `/` needs to hand focus back.

**Filter state goes in the URL, not `useState`.** `LiveRefresh` calls
`router.refresh()` every 15s, and a desk that has picked a building must still
have it picked afterwards — plus it makes the view bookmarkable, which is how a
single-building desk is meant to be set up. `BuildingFilter` renders links for
this reason.

**Scan handling normalizes aggressively.** `normalizeStudentId` strips every
non-alphanumeric character because scanners bracket payloads with control
characters. Compare IDs only after normalizing.

**Only the student ID is scannable.** The cart number is picked from
`listAvailableCarts()` via a datalist — don't turn it into a `<select>` (that
takes the keyboard away from "type 37, Enter") and don't treat the list as
authoritative. It's a 15-second-old snapshot; `checkoutCart` plus the partial
unique index are what actually decide. See
`docs/DECISIONS.md#cart-picker`.

**Building is a tag on the cart, copied onto the transaction at check-out.**
Never resolve a transaction's building by joining to `carts` — carts get moved
between halls and that would rewrite history. `returnCart` carries the building
forward from the OUT row it closes. And never scope a *return* by building:
`findOpenCheckoutsForStudent` deliberately searches every hall, because a
student can hand a cart back at any desk. See `docs/DECISIONS.md#buildings`.

**Adding a column means three edits, not two.** `schema.ts`, the `CREATE TABLE`
in `bootstrap.ts`, *and* an `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` in the
same list for databases that already exist — then repoint `SCHEMA_PROBE` at the
new column. The probe is what decides whether the DDL runs at all, so leaving it
on an older column means deployed databases silently never get the migration.

**Sample data is not production data.** `scripts/seed-sample.ts` is invented and
must be cleared before real use. It truncates both tables, and refuses to run
against a set `DATABASE_URL` without `--force`. Don't weaken that guard.

**Never render a timestamp in the host's local zone.** Use `formatClock` /
`formatDateTime` from `@/lib/time`, which pin to `DISPLAY_TIME_ZONE`. Vercel
runs in UTC and each device has its own locale, so a bare `toLocaleString()`
produces a page that disagrees with itself and with the next desk over. Date
filter boundaries go through `zonedInstant` for the same reason.

**Multiple desks share one database, and the screens poll.** `LiveRefresh`
calls `router.refresh()` every 15s on `/` and `/carts`. Anything added to those
pages must tolerate re-rendering mid-shift without losing client state or focus.
Correctness never rests on the poll — the partial unique index does that — so
new mutations need a real database-level guard, not a read-then-write check.

**The embedded dev database is single-process.** Two processes on one `.pgdata`
silently diverge. Multi-device behavior can only be tested against a real
`DATABASE_URL`.

## Conventions

- Path alias `@/*` → `src/*`.
- Server Actions return `ActionResult<T>` (`{ok: true, data}` / `{ok: false, error}`)
  rather than throwing. Errors are shown to staff, so write them as instructions
  ("Add it under Carts first"), not as diagnostics.
- Classify Postgres errors with the helpers in `src/db/errors.ts`, never by
  reading `error.code` directly. Drizzle wraps driver errors, so the SQLSTATE
  sits on `.cause` and a naive check silently fails open — turning an expected
  "already checked out" result into a crashed page.
- Money-free tabular numbers use `tabular-nums`; cart numbers and IDs are always
  rendered in a fixed-width context so a line of them scans visually.
- Virginia Tech palette lives in `@theme` in `src/app/globals.css`. Use
  `maroon-*`, `orange-vt`, `stone-*` — don't introduce raw hex values.

## Deployment

Vercel. Set `DATABASE_URL` to a Vercel Postgres/Neon pooled connection string.
With it unset the app falls back to an embedded local database — correct for
development, and refused outright when `VERCEL=1` or `NODE_ENV=production`
(override locally with `ALLOW_LOCAL_DB=1`). See `docs/OPERATIONS.md` for the
full variable table and the move-in-day runbook.
