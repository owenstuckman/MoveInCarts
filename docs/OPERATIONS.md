# Operations

Deploying, configuring, and running the desk. For *why* things work this way,
see [DECISIONS.md](DECISIONS.md).

- [Deploying to Vercel](#deploying-to-vercel)
- [Environment variables](#environment-variables)
- [Before the first real shift](#before-the-first-real-shift)
- [Setting up the fleet](#setting-up-the-fleet)
- [Tagging buildings](#tagging-buildings)
- [Running the desk](#running-the-desk)
- [Multiple desks](#multiple-desks)
- [Exporting](#exporting)
- [Troubleshooting](#troubleshooting)
- [Ending the season](#ending-the-season)

---

## Pre-deploy check

```bash
npm run test:smoke && npm run build
```

The smoke test exercises the real desk logic against a scratch database —
including the two-desks-at-once collisions and the timezone boundaries — and
cleans up after itself. The build type-checks. Both should be clean before you
push.

## Deploying to Vercel

1. **Create a database.** Vercel dashboard → Storage → Create → Postgres (this
   provisions Neon). A standalone Neon project works identically.
2. **Set `DATABASE_URL`** to the **pooled** connection string — the one whose
   host contains `-pooler`. Set it for Production *and* Preview.
3. **Deploy.** Import the repo. Framework preset is Next.js and every default is
   correct: no build command, no output directory, Node 20+.
4. **Verify.** Open `/carts`. If it loads, the schema created itself on first
   request. `npm run db:setup` with `DATABASE_URL` exported does it ahead of
   time.

The build never touches the database — every page is dynamic — so a missing
`DATABASE_URL` surfaces at runtime, not as a build failure.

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
> different copy per instance, everything lost between invocations. Rather than
> appear to work, a deployed build throws on startup with a message saying
> exactly this. If a deploy 500s immediately after going live, check that
> variable first.

> **`.env.local` overrides your local database.** Next.js loads it
> automatically, so a file written by `vercel env pull` silently points
> `npm run dev` at production. Keep the pulled file under another name
> (`.env.vercel`) unless you specifically want that. The `seed:*` and
> `test:smoke` scripts don't read `.env` files and refuse a set `DATABASE_URL`
> anyway — this affects `next dev` and `next start` only.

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
2. Enter the range in **Batch add** — `1-120`, or `001-120` if the stickers are
   zero-padded, or use the prefix field for `AJ-1`-style numbering.
3. Optionally set **Building**; everything in the batch is tagged with it.
4. Check the preview line — it shows the first twelve and the total.
5. Add. Re-running later with a wider range is safe: existing carts are skipped,
   not duplicated, and the result says how many of each.

Carts that show up mid-shift go in through **Add one cart**.

### Tagging buildings

Three ways, all on the **Carts** page:

| Where | Use it for |
| --- | --- |
| **Batch add** form | Tagging a whole batch as it's created |
| **Assign carts to a building** | Retagging carts that already exist — `1-40`, pick the hall, Assign |
| **Inline on any row** | One-off fixes. Click the cell, type, Enter. Empty untags. |

Building names autocomplete from those already in use, so pick rather than
retype: "Pritchard" and "Pritchard Hall" are two different buildings as far as
the filter is concerned. Case and extra spaces don't matter.

A banner counts carts with no building yet. Untagged is legitimate — those carts
simply don't appear under any building filter.

**Retagging never rewrites history.** Past transactions keep the building they
were recorded with, which is what makes the CSV trustworthy. Only future
check-outs use the new tag.

## Running the desk

- Leave the browser on `/`. The scan box holds focus by itself.
- **Check out:** student scans → form opens → pick the cart, type name and phone
  → Enter. Returning students have name and phone prefilled.
  - The cart field offers only carts that are actually free. Type the number and
    press Enter, or open the menu. A cart that's out, retired, or unknown won't
    be offered and won't be accepted.
  - With a building selected, that hall's carts sort to the top.
  - **A cart that isn't in the fleet:** type its number and pick the
    **Add cart 41 to Pritchard Hall** row at the bottom of the menu. It's added
    and checked out in one step — no trip to the Carts page.
- **Return:** student scans → done. The banner confirms which cart and how long
  it was out.
- **Two carts out:** the scan shows both — tap the one coming back.
- **Mis-scan:** hit **Undo** in the banner, available about nine seconds.
- **Badge won't read:** type the ID into the same box and press Enter.
- **Returning a cart without the student:** find it on the Out now board and
  press **Return** on that row.
- **Stuck:** `Esc` always returns to the scan box.

The Out now board sorts longest-out first — orange past 90 minutes, red past
180. Phone numbers are tap-to-call on a phone or tablet.

### Working one building

Once any cart is tagged, a building selector appears above the counts. Picking a
hall narrows the counts, the Out now board, and the Transactions page. The choice
is in the URL, so **bookmark it** — `/?building=Pritchard%20Hall` opens that
desk's view directly and survives reloads and the 15-second refresh.

**Returns are never filtered.** A badge scan searches every building, so a
student who took a cart from one hall can hand it back at another desk and it
still closes correctly.

**The filter also decides where new carts land.** A cart added from the
check-out form is tagged with the hall the desk is filtered to. On the
unfiltered view it's added with no building — fine, and fixable later under
Carts. This is the main reason to work from a bookmarked building URL.

## Multiple desks

Any number of laptops, tablets, or phones can run against the same deployment.
They all talk to the one Postgres database — no per-device state, nothing to
pair. Open the URL and start scanning.

**How current each screen is.** Every desk re-reads the server every 15 seconds,
so another desk's work shows up within about that long. A screen also refreshes
the instant it's brought to the foreground, and immediately after its own
actions. The refresh is skipped while someone is typing into the name or phone
field, so a half-finished checkout is never disturbed.

**When two desks collide.** Correctness doesn't depend on the refresh — the
database enforces that a cart can only be out once:

- Two desks check out cart 14 at the same moment → one succeeds, the other is
  told "Cart 14 is already checked out." No double-issue, ever.
- Two desks return the same cart → one records it, the other is told "That cart
  was already returned." Exactly one RETURN row lands in the CSV.
- A desk presses **Return** on a row another desk already cleared → same
  message, and the board corrects itself on refresh.

A slightly stale board produces a harmless error message, never a wrong record.

**Times agree across devices.** All timestamps render in campus time regardless
of each device's clock or locale.

> **This can't be rehearsed locally.** The embedded development database is
> single-process: two `npm run dev` instances against the same `./.pgdata` will
> not error, but they will silently not see each other's writes. To rehearse a
> multi-desk setup, point both at a real `DATABASE_URL` — a free Neon database
> is enough.

## Exporting

**Transactions → Download CSV.** Filters apply to the export, so set the date
range and building first. No filters exports everything.

Columns are listed in the [README](../README.md#csv-export). Two worth knowing:

- `duration_minutes` is populated on `RETURN` rows, so a pivot on it gives
  turnaround times with no preparation.
- `building` is the hall the cart went out from *at the time*, so comparing
  durations by building stays fair even if carts were reallocated mid-week.

Export at the end of each day rather than only at the end of the week — it costs
nothing and it's a backup.

## Troubleshooting

### Deployment

| Symptom | Cause | Fix |
| --- | --- | --- |
| Every page 500s, logs say "DATABASE_URL is not set" | The guard doing its job | Set `DATABASE_URL` in Vercel, redeploy |
| Two devices show different carts | Not the same database — one is local, or the variable differs per environment | Confirm both load the same deployment URL and that Production and Preview both have it |
| Local dev is writing to production | `.env.local` holds a real `DATABASE_URL` | Rename it to `.env.vercel` |
| Timestamps look hours off | `NEXT_PUBLIC_DISPLAY_TIME_ZONE` set wrong | Unset it for Eastern, or set the correct zone |

### At the desk

| Symptom | Cause | Fix |
| --- | --- | --- |
| Scans do nothing | Scanner isn't sending Enter, or focus is elsewhere | Add a CR suffix; click the scan box |
| "Cart 14 isn't in the system" | Never added, or a prefix/padding difference | Add it under Carts; check `007` vs `7` |
| A cart isn't in the check-out list | Already out, retired, or not in the fleet | Check its row under Carts, or use the **Add cart** row to add it on the spot |
| Pressing Enter says "isn't on the available list" | The number matches nothing, and adding it hasn't been confirmed | Pick the **Add cart …** row from the menu if it's a real cart, otherwise fix the number |
| A cart added at the desk has no building | The desk was on the unfiltered view | Tag it under Carts; past trips keep the building they were recorded with |
| A cart appeared in the fleet that nobody recognises | Someone confirmed **Add cart** on a mis-typed number | Retire it under Carts — delete only works if it has no history |
| "Cart 14 is already checked out" | It's genuinely out, possibly from another desk | Return it from the Out now board first |
| "That cart was already returned" | Double scan, or another desk got there first | Nothing to do — it's returned |
| A cart is on the rack but shows as out | Taken back without a scan | Press **Return** on its row |
| Another desk's checkout hasn't appeared | Screens refresh every ~15s | Wait, or switch tabs away and back |
| Board shows stale durations | Durations tick every 30s; the row set is from last load | Reload the page |

### Buildings

| Symptom | Cause | Fix |
| --- | --- | --- |
| A building is missing from the filter | No cart is tagged with it | Tag one under Carts — the list is derived from the fleet |
| The same hall appears twice | Two spellings ("Pritchard" vs "Pritchard Hall") | Retag one via **Assign carts to a building**; pick from the dropdown rather than typing |
| A cart is missing from a building's board | Untagged, or tagged after it went out | Past transactions keep the building they were recorded with; tag it and it's correct from the next check-out |

### Fleet management

| Symptom | Cause | Fix |
| --- | --- | --- |
| Can't retire a cart | It's currently out | Return it first |
| Can't delete a cart | It has transaction history | Retire it instead — deleting would erase its ledger rows |

## Ending the season

1. Export the full CSV with no filters and store it wherever Housing keeps
   records.
2. Leave the database as-is until that export is confirmed good.
3. Next year: `npm run seed:clear -- --force` against production, then re-add
   the fleet.
