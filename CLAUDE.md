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
npm run dev          # http://localhost:3000 — embedded Postgres, no setup
npm run build        # production build (also type-checks)
npm run test:smoke   # end-to-end checks against a throwaway database
npm run seed:sample  # load demo fleet + live checkouts + history
npm run seed:clear   # wipe all carts and transactions
npm run db:setup     # create schema on DATABASE_URL (or the local store)
npx tsc --noEmit     # type-check alone
```

No lint script exists: `next lint` was removed in Next 16 and no ESLint config
replaced it. `tsc --noEmit` and the build are the gate.

**Run `npm run test:smoke` after touching `actions.ts`, `queries.ts`, the
schema, or `src/lib/time.ts`.** It drives the real Server Actions against a
scratch database and covers what's awkward to check by hand — double check-out,
double return, undo, the cart picker, building tagging, CSV shape, timezone
boundaries. It refuses to run when `DATABASE_URL` is set.

Note that `next dev` loads `.env.local` if present, so a `DATABASE_URL` left
there by `vercel env pull` silently repoints local development at production.

## Architecture in one paragraph

Next.js App Router, React Server Components for reads, Server Actions for
writes, Drizzle over Postgres. `src/lib/queries.ts` is the only place that
reads, `src/lib/actions.ts` is the only place that writes, and pages and
components call into those two. There is no REST API except `/api/export`,
which exists because a CSV download needs real response headers.

See `docs/ARCHITECTURE.md` for the full picture and `docs/DECISIONS.md` for why
things are the way they are.

## Rules that matter here

### The ledger

**It is append-only and it is the source of truth.** A cart's status is derived
from it (`kind = 'OUT' AND closed = false`), never stored as a `carts.status`
column. If you're about to add one, read
`docs/DECISIONS.md#no-status-column-on-carts` first.

**Building is a tag on the cart, copied onto the transaction at check-out.**
Never resolve a transaction's building by joining to `carts` — carts get moved
between halls and that would rewrite history. `returnCart` carries it forward
from the OUT row it closes. And never scope a *return* by building:
`findOpenCheckoutsForStudent` deliberately searches every hall, because a
student can hand a cart back at any desk. See `docs/DECISIONS.md#buildings`.

### Writes

**Never use `db.transaction()`.** The production driver is Neon over HTTP, which
has no interactive transactions. Multi-step writes are a single atomic statement
plus follow-ups — see `returnCart` for the compare-and-swap pattern.

**Correctness never rests on the poll.** New mutations need a real
database-level guard, not a read-then-write check: two desks can pass the same
read.

**Adding a column means three edits, not two.** `schema.ts`, the `CREATE TABLE`
in `bootstrap.ts`, *and* an `ALTER TABLE ... ADD COLUMN IF NOT EXISTS` in the
same list for databases that already exist — then repoint `SCHEMA_PROBE` at the
new column. The probe decides whether the DDL runs at all, so leaving it on an
older column means deployed databases silently never get the migration.

### The desk UI

**Don't break focus on the scan box.** `ScanConsole` deliberately keeps keyboard
focus. A scanner types wherever focus happens to be, so a scan landing on the
page body is a cart that silently walked away. Any new dialog, toast, or
autofocus on `/` must hand focus back.

**Only the student ID is scannable.** The cart number is picked from
`listAvailableCarts()` through `Combobox`. Don't make it a `<select>` — that
takes away "type 37, Enter" — and don't treat the list as authoritative. It's a
15-second-old snapshot; `checkoutCart` plus the partial unique index decide. See
`docs/DECISIONS.md#cart-picker`.

**Creating a cart at the desk is opt-in.** `checkoutCart`'s `newCart` field is
set only when staff pick the combobox's "Add cart …" row for that exact number.
Never infer it from "the typed value matched nothing" — cart numbers are short
and mistyped, and a silent create is a phantom cart discovered in September. The
new cart's building comes from the page's `?building=` filter, or null.

**`Combobox` must never swallow a bare Enter.** It highlights nothing until
someone presses an arrow key, so Enter falls through to the form. Options
`preventDefault` on mousedown so a click never moves focus out of the input —
which is also what keeps the inline building editor's blur-commit honest.

**Scan handling normalizes aggressively.** `normalizeStudentId` strips every
non-alphanumeric character because scanners bracket payloads with control
characters. Compare IDs only after normalizing.

**Filter state goes in the URL, not `useState`.** `LiveRefresh` calls
`router.refresh()` every 15s, and a desk that picked a building must still have
it picked afterwards — plus it makes the view bookmarkable, which is how a
single-building desk is set up. `BuildingFilter` renders links for this reason.

**Pages must survive re-rendering mid-shift.** `LiveRefresh` polls `/` and
`/carts` every 15s. Anything added there has to tolerate that without losing
client state or focus.

### Environment

**Never render a timestamp in the host's local zone.** Use `formatClock` /
`formatDateTime` from `@/lib/time`, which pin to `DISPLAY_TIME_ZONE`. Vercel runs
in UTC and every device has its own locale, so a bare `toLocaleString()` produces
a page that disagrees with itself and with the next desk over. Date filter
boundaries go through `zonedInstant` for the same reason.

**The embedded dev database is single-process.** Two processes on one `.pgdata`
silently diverge. Multi-device behavior can only be tested against a real
`DATABASE_URL`.

**Sample data is not production data.** `scripts/seed-sample.ts` is invented and
must be cleared before real use. It truncates both tables and refuses to run
against a set `DATABASE_URL` without `--force`. Don't weaken that guard.

## Conventions

- Path alias `@/*` → `src/*`.
- Server Actions return `ActionResult<T>` (`{ok: true, data}` / `{ok: false,
  error}`) rather than throwing. Errors are shown to staff, so write them as
  instructions ("Add it under Carts first"), not diagnostics.
- Classify Postgres errors with the helpers in `src/db/errors.ts`, never by
  reading `error.code` directly. Drizzle wraps driver errors, so the SQLSTATE
  sits on `.cause` and a naive check silently fails open — turning an expected
  "already checked out" result into a crashed page.
- Cart numbers and IDs render in a fixed-width context (`tabular-nums`) so a
  column of them scans visually.
- The Virginia Tech palette lives in `@theme` in `src/app/globals.css`. Use
  `maroon-*`, `orange-vt`, `stone-*` — never raw hex.

## Deployment

Vercel, framework preset Next.js, all defaults. Set `DATABASE_URL` to a pooled
Vercel Postgres / Neon connection string. Unset, the app falls back to an
embedded local database — correct for development, refused outright when
`VERCEL=1` or `NODE_ENV=production` (override locally with `ALLOW_LOCAL_DB=1`).
See `docs/OPERATIONS.md` for the variable table and the move-in-day runbook.
