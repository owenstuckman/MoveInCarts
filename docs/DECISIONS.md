# Design decisions

Why the code looks the way it does. Each entry states the decision, the reason,
and what it costs — the cost matters most, because that's what a future change
has to weigh.

**Data model**

- [The ledger is the source of truth](#the-ledger-is-the-source-of-truth)
- [No `status` column on carts](#no-status-column-on-carts)
- [The `closed` flag exists to make a constraint possible](#the-closed-flag-exists-to-make-a-constraint-possible)
- [No students table](#no-students-table)
- [Buildings are a tag on the cart, stamped onto the transaction](#buildings)

**Desk workflow**

- [One scan box, no mode switch](#one-scan-box-no-mode-switch)
- [The cart number is picked, the badge is scanned](#cart-picker)
- [A missing cart can be created from the check-out form](#new-cart-at-checkout)
- [Focus is managed aggressively](#focus-is-managed-aggressively)
- [Undo, not an admin edit screen](#undo-not-an-admin-edit-screen)
- [Batch entry parses ranges, with a live preview](#batch-entry-parses-ranges-with-a-live-preview)
- [Deletion is refused once a cart has history](#deletion-is-refused-once-a-cart-has-history)

**Data access and writes**

- [No interactive transactions](#no-interactive-transactions)
- [Server Actions instead of an API](#server-actions-instead-of-an-api)
- [Actions return results, they don't throw](#actions-return-results-they-dont-throw)

**Infrastructure**

- [Postgres both places, two drivers](#postgres-both-places-two-drivers)
- [A deployment without `DATABASE_URL` fails loudly](#fail-fast-on-missing-database-url)
- [No migration tool](#no-migration-tool)
- [Polling, not realtime](#polling-not-realtime)

**Presentation**

- [Displayed times are pinned to one timezone](#pinned-display-timezone)
- [Virginia Tech palette as design tokens](#virginia-tech-palette-as-design-tokens)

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

**And one sharp edge worth knowing:** PGlite is a single-process database. Two
Node processes can open the same `./.pgdata` directory without error, and they
will not see each other's writes — verified, not theorised. So *multi-device
behaviour cannot be tested against the local fallback*; it needs a real
`DATABASE_URL`. This is also why the missing-`DATABASE_URL` guard exists: on
serverless, "multiple processes on one data directory" is the default state.

---

## A deployment without `DATABASE_URL` fails loudly {#fail-fast-on-missing-database-url}

**Decision.** `getDb()` throws on startup if `DATABASE_URL` is unset and the
process looks deployed (`VERCEL=1`, or `NODE_ENV=production` without an explicit
`ALLOW_LOCAL_DB=1` opt-out).

**Why.** The embedded fallback is the right default locally and catastrophic in
production, and the failure is invisible: the app *works*. Carts check out,
returns record, the board updates. But each serverless instance has its own
copy on its own ephemeral disk, so data vanishes between invocations and two
devices see two different databases. That is the exact failure a move-in desk
cannot detect until the CSV comes back empty.

A crash on boot with an actionable message is strictly better than an app that
appears to work and loses a day of records.

**Cost.** `npm run start` against a production build locally now needs
`ALLOW_LOCAL_DB=1`. The build itself is unaffected — all pages are dynamic, so
nothing connects to the database at build time.

---

## Polling, not realtime {#polling-not-realtime}

**Decision.** Each open screen calls `router.refresh()` every 15 seconds
(`LiveRefresh`) rather than subscribing to database changes over a WebSocket or
SSE.

**Why.** Multiple desks have to see each other's work, or two staff issue the
same cart and the board lies about what's on the rack. But the freshness
requirement is loose — a checkout appearing within fifteen seconds is
indistinguishable from instant, at a desk where the transaction itself takes a
minute. Meanwhile the *correctness* requirement is already met somewhere better:
the database rejects a double-issue outright, so a stale board causes a clear
error message, never a wrong record.

Given that, realtime buys very little and costs a lot on Vercel — serverless
functions don't hold long-lived connections, so it means a third-party realtime
service or Neon's logical replication, plus reconnect handling, for a
five-week-a-year application.

Polling is skipped while the tab is hidden and while someone is typing in a
form field other than the scan box, and fires immediately when a backgrounded
tab is brought forward.

**Cost.** Up to 15 seconds of staleness, and a request per screen per interval
(negligible: a handful of desks). The refresh interval is
`NEXT_PUBLIC_LIVE_REFRESH_MS` if that trade needs adjusting.

---

## Displayed times are pinned to one timezone {#pinned-display-timezone}

**Decision.** Every rendered timestamp uses `DISPLAY_TIME_ZONE`
(`America/New_York` by default), never the server's or the viewer's local zone.
Ledger date filters resolve their day boundaries in that zone too.

**Why.** Vercel runs functions in UTC. Server-rendered times would have read
four hours ahead during move-in — "cart went out at 9:33 PM" for a 5:33 PM
checkout. Worse, times rendered on the client (the Out now board) would have
used the device's zone, so a laptop set to Pacific and one set to Eastern would
disagree about the same cart, and a server-rendered page and a client-rendered
one would disagree *on the same screen*.

Date filters have the same problem one level down: "from 2026-08-16" parsed as
UTC midnight starts the day at 8pm the previous evening in Blacksburg, so a
day's export quietly includes the evening before and drops its own last hours.

**Cost.** A deployment somewhere other than Eastern time must set
`NEXT_PUBLIC_DISPLAY_TIME_ZONE`. That's the correct knob — the alternative,
per-viewer local time, is what produces two devices that disagree.

Note that `zonedInstant` measures the UTC offset on a second-aligned instant
before applying it, because `Intl` only resolves to whole seconds; skipping that
pushed `23:59:59.999` a full second into the next day.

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
sync by hand. Adding a column means editing both — and, because databases from
an earlier release already exist, adding it *twice* in `bootstrap.ts`: once in
the `CREATE TABLE` and once as an `ALTER TABLE ... ADD COLUMN IF NOT EXISTS`.
If this ever outgrows two tables, adopt drizzle-kit and generate the initial
migration from `schema.ts`.

**The trap the `building` columns exposed.** The cold-start probe originally
asked only whether the `transactions` table existed. An already-deployed
database therefore passed it, skipped the DDL loop entirely, and never received
the `ALTER`s — while the code queried columns that weren't there. `SCHEMA_PROBE`
now checks for the *most recently added column* instead. Repoint it whenever a
column is added; that one line is the entire migration mechanism.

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

## The cart number is picked, the badge is scanned {#cart-picker}

**Decision.** Student ID comes from the scanner. Cart number comes from a
picker over the carts that are actually available — `Combobox`, a text input
with its own dropdown, not a `<select>`.

**Why.** Only one of these two fields is on a barcode. Treating the cart number
as free text meant staff could type a cart that was retired, already out, or
simply not in the fleet, and only find out after a round trip. Offering just
what's available removes the three most common errors from the common path.

A `<select>` was rejected because it takes the keyboard away. With 120 carts,
"type 37, press Enter" is the fast path and a dropdown that must be opened and
scrolled is slower than what it replaced. The combobox keeps the input a real
text field — type to filter, or open the menu — and tiles the carts as labelled
squares with their building underneath.

**Why not `<datalist>`.** That was the first implementation, and it failed the
"can staff see the list" test. Browsers render a datalist as an autocomplete
suggestion popup, not as part of the page: Chrome shows a thin unstyleable
menu, Safari's is close to invisible, and none of it can be made to match a
touch target on a tablet. `Combobox` costs ~250 lines of keyboard handling and
in exchange the choices are visible, tappable, and theme-consistent. The one
rule it inherits is the important one: nothing is highlighted until an arrow
key says so, so a bare Enter still submits the form.

**The list is a convenience, not the guarantee.** It's a server-rendered
snapshot refreshed every 15 seconds, so another desk may take a cart between
render and submit. The partial unique index is still what decides, and
`checkoutCart` still returns "Cart 14 is already checked out." The client-side
check exists to catch typos without a round trip, not to enforce anything.

**Cost.** The whole available list ships with the page and is filtered on the
client, so a fleet in the thousands would want server-side search. At a few
hundred carts it's nothing.

---

## Buildings are a tag on the cart, stamped onto the transaction {#buildings}

**Decision.** `carts.building` is free text, nullable. At check-out its value is
copied to `transactions.building`, and the RETURN row carries the same value
forward from the OUT row it closes.

**Why free text and not a `buildings` table.** The list is short, changes every
year, and has no attributes of its own. `listBuildings()` derives the filter
menu from the carts that exist, so a building comes into being when the first
cart is tagged with it and disappears when the last one stops being — which is
exactly the desired lifecycle. A lookup table would add a management screen for
a list that is edited twice a season.

**Why it's also on the transaction.** Same argument as
[no students table](#no-students-table): the ledger records what was true when
the cart went out. Carts get moved between halls mid-season, and a join to
`carts.building` at export time would silently rewrite last week's history to
match today's staging. Housing's CSV has to say where the cart actually went
out from.

**Returns ignore the filter.** `findOpenCheckoutsForStudent` never scopes by
building. Students return carts wherever they end up, and a scan that found
nothing because a filter was set would be a cart the ledger never closes. Only
the board, the counts, and the ledger view narrow.

**Cost.** Two spellings of the same hall are two buildings. `normalizeBuilding`
collapses whitespace and comparison is case-insensitive, but "Pritchard" and
"Pritchard Hall" will not merge themselves. The combobox of existing names is
the mitigation: staff pick rather than retype.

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

## A missing cart can be created from the check-out form {#new-cart-at-checkout}

**Decision.** When the number typed into the check-out form matches no
available cart, the dropdown offers one extra row — *Add cart 41 to Pritchard
Hall*. Choosing it creates the cart and checks it out in a single
`checkoutCart` call. The new cart is tagged with the **building currently being
filtered on**, or left untagged in the unfiltered view.

**Why.** Carts turn up mid-shift that aren't in the fleet — a hall finds three
more in a stairwell, or a sticker is unreadable and the cart gets renumbered on
the spot. The old answer was "open `/carts`, add it, come back", which means
leaving a student standing at the desk while someone navigates away from the
scan box. The cart is already in the student's hands; refusing to record that
doesn't stop it happening, it just stops the ledger knowing.

Taking the building from the active filter rather than asking is the whole
point. A desk working Pritchard has `?building=Pritchard%20Hall` in its URL all
shift; that is already the answer to "which hall is this cart at", and asking
again is a field nobody would read. The unfiltered view has no answer to give,
so it leaves the cart untagged — a normal state, and fixable later on `/carts`.

**Creation is opt-in, and that's deliberate.** A bare Enter on an unmatched
number still fails with "isn't on the available list". Only picking the create
row — by click or by arrowing onto it — arms the creation. Cart numbers are
short and typed under time pressure, so an implicit "create whatever was typed"
turns every typo into a permanent fleet member that nobody discovers until the
CSV is being read in September.

**One call, not two.** `checkoutCart` grew a `newCart` field rather than having
the client call `addCart` and then `checkoutCart`. Two calls can half-succeed:
the cart gets created, the checkout fails on a collision, and the desk is left
with a phantom cart and a queue. One action means the cart is only ever created
on the path that is about to use it.

**An existing cart always wins.** If the number turns out to exist after all —
retired, or checked out at another desk between the page rendering and the
submit — the server uses that cart and returns the ordinary message ("Cart 41
is retired", "Cart 41 is already checked out"). Creation fills a genuine gap; it
never overwrites, and it never resurrects a retired cart, because a retired cart
was retired for a reason.

**Two desks creating cart 41 at once** is a unique violation on `carts.number`,
which the insert catches and answers by re-reading the row and carrying on into
the normal checkout path. There is no interactive transaction to lean on (see
[No interactive transactions](#no-interactive-transactions)), so this is the
same catch-and-reconcile pattern `returnCart` uses.

**Cost.** The desk can now grow the fleet, so a mis-typed number that someone
confirms is a real cart in the database rather than an error message. Two
mitigations: the create row spells out the number and the hall it's about to
use, and `/carts` shows the whole fleet with the untagged count called out, so a
stray cart is visible rather than buried. The alternative — making staff leave
the desk — was worse.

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
