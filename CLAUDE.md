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
npm run seed:sample  # load demo fleet + live checkouts + history
npm run seed:clear   # wipe all carts and transactions
npm run db:setup     # create schema on DATABASE_URL (or the local store)
npx tsc --noEmit     # type-check alone
```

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

**Scan handling normalizes aggressively.** `normalizeStudentId` strips every
non-alphanumeric character because scanners bracket payloads with control
characters. Compare IDs only after normalizing.

**Sample data is not production data.** `scripts/seed-sample.ts` is invented and
must be cleared before real use. It also truncates both tables — never run it
against a database with real records.

## Conventions

- Path alias `@/*` → `src/*`.
- Server Actions return `ActionResult<T>` (`{ok: true, data}` / `{ok: false, error}`)
  rather than throwing. Errors are shown to staff, so write them as instructions
  ("Add it under Carts first"), not as diagnostics.
- Money-free tabular numbers use `tabular-nums`; cart numbers and IDs are always
  rendered in a fixed-width context so a line of them scans visually.
- Virginia Tech palette lives in `@theme` in `src/app/globals.css`. Use
  `maroon-*`, `orange-vt`, `stone-*` — don't introduce raw hex values.

## Deployment

Vercel. Set `DATABASE_URL` to a Vercel Postgres/Neon pooled connection string;
with it unset the app falls back to an embedded local database, which is correct
for development and wrong for production. See `docs/OPERATIONS.md`.
