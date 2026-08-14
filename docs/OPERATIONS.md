# Operations

## Deploying to Vercel

1. **Create a database.** Vercel dashboard → Storage → Create → Postgres (this
   provisions Neon). Any Neon project works too.
2. **Set the environment variable.** `DATABASE_URL` = the **pooled** connection
   string, the one whose host contains `-pooler`. Set it for Production and
   Preview. Optionally set `NEXT_PUBLIC_OVERDUE_MINUTES` (default `90`).
3. **Deploy.** Import the repo; the defaults are correct — no build command or
   output directory to configure.
4. **Verify.** Open `/carts`. If it loads, the schema was created on first
   request. `npm run db:setup` with `DATABASE_URL` exported locally does the
   same thing ahead of time.

> **The most important check:** with `DATABASE_URL` unset, the app falls back to
> the local embedded database *without complaining*. On a deployment that means
> data written to a lambda's ephemeral filesystem, disappearing between
> invocations. If carts vanish after a few minutes in production, this is why.

### Before the first real shift

```bash
npm run seed:clear     # against the production DATABASE_URL
```

The sample data is invented, but it is indistinguishable from real data in the
CSV. Clear it before anyone scans a real badge.

## Setting up the fleet

1. Go to **Carts**.
2. Enter the range in **Batch add** — `1-120` for carts numbered 1 through 120,
   or `001-120` if the stickers are zero-padded, or `AJ-1-AJ-40` style prefixes
   via the prefix field.
3. Check the preview line. It shows the first twelve and the total.
4. Add. Re-running later with a wider range is safe: existing carts are skipped,
   not duplicated, and the result says how many of each.

Carts that show up mid-shift go in through **Add one cart**.

## Running the desk

- Leave the browser on `/`. The scan box holds focus by itself.
- **Check out:** student scans → form opens → type cart number, name, phone →
  Enter. Returning students have name and phone prefilled.
- **Return:** student scans → done. The banner confirms which cart and how long
  it was out.
- **Two carts out:** scan shows both — tap the one coming back.
- **Mis-scan:** hit **Undo** in the banner. It's available for about nine
  seconds.
- **Stuck:** `Esc` always returns to the scan box.
- **Badge won't read:** type the ID into the same box and press Enter.
- **Returning a cart without the student:** find it on the Out now board and
  press **Return** on that row.

The Out now board sorts longest-out first. Orange past 90 minutes, red past 180.
Phone numbers are tap-to-call on a phone or tablet.

### Scanner configuration

Keyboard-wedge (HID) mode, with a carriage return as the suffix. That's the
whole configuration. Most scanners ship this way; if scans appear in the box but
nothing happens, the Enter suffix is missing. If scans include stray characters,
they're stripped automatically — no need to reconfigure.

## Exporting

**Transactions → Download CSV.** Filters apply to the export, so set the date
range first. No filters exports everything.

Columns are documented in the [README](../README.md#csv-export). The one worth
knowing: `duration_minutes` is populated on `RETURN` rows, so a pivot on that
column gives turnaround times without any preparation.

Export at the end of each day rather than only at the end of the week — it costs
nothing and it's a backup.

## Multiple desks

Several laptops can run against the same deployment simultaneously. The database
enforces that a cart can't be checked out twice, so the second desk to scan the
same cart gets "Cart 14 is already checked out" rather than a silent
double-issue. Each desk's board refreshes on its own writes; reload to pick up
another desk's.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Data disappears after a few minutes in production | `DATABASE_URL` not set — running on the ephemeral local store | Set it in Vercel, redeploy |
| "Cart 14 isn't in the system" | Cart never added, or the number has a prefix/padding difference | Add it under Carts; check `007` vs `7` |
| "Cart 14 is already checked out" | It's genuinely out, possibly from another desk | Return it from the Out now board first |
| "That cart was already returned" | Double scan, or another desk got there first | Nothing to do — it's returned |
| Scans do nothing | Scanner isn't sending Enter, or focus is elsewhere | Add a CR suffix; click the scan box |
| A cart is on the rack but shows as out | It was taken back without a scan | Press **Return** on its row |
| Board shows stale durations | Durations tick every 30s; the row set is from last load | Reload the page |
| Can't retire a cart | It's currently out | Return it first |
| Can't delete a cart | It has transaction history | Retire it instead — deleting would erase its ledger rows |

## Ending the season

1. Export the full CSV with no filters, and store it wherever Housing keeps
   records.
2. Leave the database as-is until that export is confirmed good.
3. Next year: `npm run seed:clear`, then re-add the fleet.
