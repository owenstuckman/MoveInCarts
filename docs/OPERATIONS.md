# Operations

## Pre-deploy check

```bash
npm run test:smoke && npm run build
```

The smoke test exercises the real desk logic against a scratch database
(including the two-desks-at-once collisions and the timezone boundaries) and
cleans up after itself. The build type-checks. Both should be clean before you
push.

## Deploying to Vercel

1. **Create a database.** Vercel dashboard → Storage → Create → Postgres (this
   provisions Neon). Any Neon project works too.
2. **Set the environment variable.** `DATABASE_URL` = the **pooled** connection
   string, the one whose host contains `-pooler`. Set it for Production and
   Preview.
3. **Deploy.** Import the repo; the defaults are correct — no build command or
   output directory to configure. Node 20+ (Vercel's default is fine).
4. **Verify.** Open `/carts`. If it loads, the schema created itself on first
   request. `npm run db:setup` with `DATABASE_URL` exported locally does the
   same thing ahead of time.

The build itself never touches the database — every page is dynamic — so a
missing `DATABASE_URL` shows up at runtime, not as a build failure.

### Environment variables

| Variable | Required | Default | Purpose |
| --- | --- | --- | --- |
| `DATABASE_URL` | **yes, in any deployment** | — | Pooled Postgres connection. Without it a deployment refuses to start. |
| `NEXT_PUBLIC_OVERDUE_MINUTES` | no | `90` | Minutes before a cart is flagged. Red is always double. |
| `NEXT_PUBLIC_DISPLAY_TIME_ZONE` | no | `America/New_York` | Zone all timestamps render in. |
| `NEXT_PUBLIC_LIVE_REFRESH_MS` | no | `15000` | How often a screen picks up other desks' work. |
| `ALLOW_LOCAL_DB` | no | unset | Escape hatch to run a **local** production build on the embedded database. Never set in a deployment. |

> **On the missing-`DATABASE_URL` case.** Without it the app would fall back to
> an embedded per-instance database — data on a lambda's ephemeral disk, a
> different copy per instance, nothing shared between devices, everything lost
> between invocations. Rather than appear to work, a deployed build now throws
> on startup with a message saying exactly this. If a deploy 500s immediately
> after going live, check that variable first.

### Before the first real shift

```bash
DATABASE_URL="<production url>" npm run seed:clear -- --force
```

The sample data is invented, but it is indistinguishable from real data in the
CSV. Clear it before anyone scans a real badge.

`--force` is required whenever `DATABASE_URL` is set, because both seed commands
delete every cart and transaction. Without it they refuse and name the host they
would have wiped.

## Setting up the fleet

1. Go to **Carts**.
2. Enter the range in **Batch add** — `1-120` for carts numbered 1 through 120,
   or `001-120` if the stickers are zero-padded, or `AJ-1-AJ-40` style prefixes
   via the prefix field.
3. Optionally set **Building** — everything in this batch is tagged with it.
4. Check the preview line. It shows the first twelve and the total.
5. Add. Re-running later with a wider range is safe: existing carts are skipped,
   not duplicated, and the result says how many of each.

Carts that show up mid-shift go in through **Add one cart**.

### Tagging buildings

Three ways, all on the **Carts** page:

- **In the batch add form** — tags everything in that batch as it's created.
- **Assign carts to a building** — retags carts that already exist. `1-40`,
  pick or type the hall, Assign. This is the one to use when a batch went in
  untagged, or when a hall's allocation changes.
- **Inline on any row** — click the building cell, type, press Enter or click
  away. Leave it empty to untag.

Building names come from a dropdown of the ones already in use, so pick rather
than retype: "Pritchard" and "Pritchard Hall" are two different buildings as far
as the filter is concerned. Case and extra spaces don't matter.

A banner on the Carts page counts carts with no building yet. Untagged is a
legitimate state — those carts just won't show under any building filter.

**Retagging a cart does not rewrite its history.** Past transactions keep the
building they were recorded with, which is what makes the CSV trustworthy.
Only future check-outs use the new tag.

## Running the desk

- Leave the browser on `/`. The scan box holds focus by itself.
- **Check out:** student scans → form opens → choose the cart, type name and
  phone → Enter. Returning students have name and phone prefilled.
  - The cart field lists only carts that are actually free. Type the number and
    press Enter, or open the menu and pick. A cart that's out, retired, or not
    in the fleet won't be offered and won't be accepted.
  - With a building selected, that hall's carts sort to the top of the list.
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

### Working one building

Once any cart is tagged, a building selector appears above the counts. Pick a
hall and the counts, the Out now board, and the Transactions page all narrow to
it. The choice is in the URL, so **bookmark it** — `/?building=Pritchard%20Hall`
opens that desk's view directly, and it survives reloads and the 15-second
refresh.

**Returns are never filtered.** A badge scan searches every building, so a
student who took a cart from one hall can hand it back at another desk and it
still closes correctly. If you return a cart belonging to another building, it
simply disappears from that building's board, not yours.

### Scanner configuration

Keyboard-wedge (HID) mode, with a carriage return as the suffix. That's the
whole configuration. Most scanners ship this way; if scans appear in the box but
nothing happens, the Enter suffix is missing. If scans include stray characters,
they're stripped automatically — no need to reconfigure.

## Exporting

**Transactions → Download CSV.** Filters apply to the export, so set the date
range and building first. No filters exports everything.

Columns are documented in the [README](../README.md#csv-export). Two worth
knowing: `duration_minutes` is populated on `RETURN` rows, so a pivot on that
column gives turnaround times without any preparation; and `building` is the
hall the cart went out from *at the time*, so a pivot of duration by building
is a fair comparison even if carts were reallocated during the week.

Export at the end of each day rather than only at the end of the week — it costs
nothing and it's a backup.

## Multiple desks

Any number of laptops, tablets, or phones can run against the same deployment at
once. They all talk to the one Postgres database — there is no per-device state
and nothing to pair or sync manually. Open the URL and start scanning.

**How current each screen is.** Every desk re-reads the server every 15 seconds,
so another desk's checkout or return shows up within about that long. A screen
also refreshes the instant it's brought back to the foreground, and immediately
after its own actions. The refresh is skipped while someone is typing into the
name or phone field, so a half-finished checkout is never disturbed.

**When two desks collide.** Correctness doesn't depend on the refresh. The
database itself enforces that a cart can only be out once:

- Two desks check out cart 14 at the same moment → one succeeds, the other is
  told "Cart 14 is already checked out." No double-issue, ever.
- Two desks return the same cart → one records the return, the other is told
  "That cart was already returned." Exactly one RETURN row lands in the CSV.
- A desk presses **Return** on a row another desk already cleared → same
  message, and the board corrects itself on refresh.

So a slightly stale board can produce a harmless error message, never a wrong
record.

**Times agree across devices.** All timestamps render in campus time regardless
of how each device's clock or locale is set, so two desks never disagree about
when a cart went out.

> **Testing this locally doesn't work.** The embedded development database is
> single-process: two `npm run dev` instances against the same `./.pgdata` will
> not error, but they will silently not see each other's writes. To rehearse a
> multi-desk setup, point both at a real `DATABASE_URL` — a free Neon database
> is enough.

## Troubleshooting

| Symptom | Cause | Fix |
| --- | --- | --- |
| Deploy 500s on every page, logs say "DATABASE_URL is not set" | Exactly what it says — the guard is doing its job | Set `DATABASE_URL` in Vercel, redeploy |
| Two devices show different carts | They're not on the same database — one is running locally, or `DATABASE_URL` differs per environment | Confirm both load the same deployment URL and that Production and Preview both have the variable |
| Another desk's checkout hasn't appeared | Screens refresh every ~15s | Wait, or switch tabs away and back to force it |
| Timestamps look hours off | `NEXT_PUBLIC_DISPLAY_TIME_ZONE` set to the wrong zone | Unset it for Eastern, or set the correct zone |
| "Cart 14 isn't in the system" | Cart never added, or the number has a prefix/padding difference | Add it under Carts; check `007` vs `7` |
| A cart isn't in the check-out list | It's already out, retired, or not in the fleet | Check its row under Carts |
| A building is missing from the filter | No cart is tagged with it | Tag one under Carts — the list is derived from the fleet |
| The same hall appears twice | Two spellings ("Pritchard" vs "Pritchard Hall") | Retag one of them via **Assign carts to a building**; pick from the dropdown rather than typing |
| A cart is missing from a building's board | It's untagged, or was tagged after it went out | Past transactions keep the building they were recorded with — tag it and it's correct from the next check-out |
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
3. Next year: `npm run seed:clear -- --force` against the production database,
   then re-add the fleet.
