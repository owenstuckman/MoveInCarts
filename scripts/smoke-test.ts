/**
 * End-to-end smoke test: drives the real Server Actions and queries against a
 * throwaway database, then deletes it.
 *
 *   npm run test:smoke
 *
 * This is deliberately not a unit-test suite. It walks the paths a desk
 * actually takes — scan, check out, scan again, return, undo, export — plus the
 * ones that only show up with two people working at once. Run it before a
 * deploy and after any change to `actions.ts`, `queries.ts`, or the schema.
 *
 * It refuses to run against DATABASE_URL: it writes and deletes rows.
 */
import { rmSync } from "node:fs";
import { createRequire } from "node:module";

if (process.env.DATABASE_URL) {
  console.error(
    "Refusing to run: DATABASE_URL is set and this test writes and deletes " +
      "rows. Unset it — the test provisions its own scratch database.",
  );
  process.exit(1);
}

const SCRATCH_DIR = "./.pgdata-smoke";
process.env.PGLITE_DATA_DIR = SCRATCH_DIR;
rmSync(SCRATCH_DIR, { recursive: true, force: true });

// Server Actions call revalidatePath, which requires a live request context.
// Stub the module so the real action code can run in a plain Node process.
const nodeRequire = createRequire(import.meta.url);
const Module = nodeRequire("module") as {
  _load: (request: string, ...rest: unknown[]) => unknown;
};
const originalLoad = Module._load;
Module._load = function (request: string, ...rest: unknown[]) {
  if (request === "next/cache") {
    return { revalidatePath: () => {}, revalidateTag: () => {} };
  }
  return originalLoad.call(this, request, ...rest);
};

let failures = 0;
function check(name: string, condition: boolean, detail?: unknown) {
  console.log(
    `${condition ? "  ok  " : " FAIL "} ${name}`,
    condition ? "" : `-> ${JSON.stringify(detail)}`,
  );
  if (!condition) failures++;
}

async function main() {
  // Imported after the stub is installed.
  const {
    addCartsBatch,
    assignBuilding,
    checkoutCart,
    deleteCart,
    resolveScan,
    returnCart,
    setCartActive,
    setCartBuilding,
    undoTransaction,
  } = await import("../src/lib/actions");
  const {
    getStats,
    listAvailableCarts,
    listBuildings,
    listCarts,
    listOpenCheckouts,
  } = await import("../src/lib/queries");
  const { buildTransactionsCsv, filtersFromParams } = await import(
    "../src/lib/csv"
  );
  const { zonedInstant, formatClock } = await import("../src/lib/time");

  console.log("\nFleet intake");
  const batch = await addCartsBatch("1-20, 30, A1-A3", "");
  check("batch add succeeds", batch.ok, batch);
  check(
    "range + list + alpha prefix expand to 24 carts",
    batch.ok && batch.data.added.length === 24,
    batch.ok && batch.data.added.length,
  );
  const rerun = await addCartsBatch("1-20", "");
  check(
    "re-running a batch skips duplicates instead of erroring",
    rerun.ok && rerun.data.added.length === 0 && rerun.data.skipped.length === 20,
    rerun,
  );

  console.log("\nBuildings");
  const tagged = await assignBuilding("1-10", "", "  Pritchard   Hall ");
  check(
    "bulk assign tags a range and collapses whitespace",
    tagged.ok && tagged.data.updated.length === 10,
    tagged,
  );
  const nothing = await assignBuilding("500-502", "", "Lee Hall");
  check(
    "assigning to carts that don't exist changes nothing",
    nothing.ok && nothing.data.updated.length === 0,
    nothing,
  );
  const missing = await assignBuilding("11-12, 900", "", "Lee Hall");
  check(
    "a partially matching range tags what exists and names the rest",
    missing.ok &&
      missing.data.updated.length === 2 &&
      missing.data.missing.join() === "900",
    missing,
  );
  check(
    "building list is derived from the carts actually tagged",
    (await listBuildings()).join("|") === "Lee Hall|Pritchard Hall",
    await listBuildings(),
  );

  console.log("\nCart picker");
  const availableBefore = await listAvailableCarts();
  check(
    "every active, un-checked-out cart is offered",
    availableBefore.length === 24,
    availableBefore.length,
  );
  check(
    "the picker carries each cart's building",
    availableBefore.find((c) => c.number === "5")?.building === "Pritchard Hall",
    availableBefore.find((c) => c.number === "5"),
  );

  console.log("\nScan routing");
  const firstScan = await resolveScan("\t906123456\r\n");
  check(
    "scanner control characters are stripped",
    firstScan.status === "checkout" && firstScan.studentId === "906123456",
    firstScan,
  );
  check(
    "unknown badge routes to check-out with no prefill",
    firstScan.status === "checkout" && firstScan.known === null,
    firstScan,
  );

  console.log("\nCheck-out validation");
  const shortPhone = await checkoutCart({
    cartNumber: "5",
    studentId: "906123456",
    studentName: "Avery Chen",
    phone: "12",
  });
  check(
    "short phone is refused with a staff-readable message",
    !shortPhone.ok && /10-digit/.test(shortPhone.error),
    shortPhone,
  );

  const missingCart = await checkoutCart({
    cartNumber: "999",
    studentId: "906123456",
    studentName: "Avery Chen",
    phone: "5405550142",
  });
  check(
    "unknown cart is refused with an instruction",
    !missingCart.ok && /Add it under Carts first/.test(missingCart.error),
    missingCart,
  );

  const checkout = await checkoutCart({
    cartNumber: "5",
    studentId: "906123456",
    studentName: "Avery Chen",
    phone: "5405550142",
  });
  check("check-out succeeds", checkout.ok, checkout);
  const open = await listOpenCheckouts();
  check(
    "phone is normalised on the way in",
    open[0]?.phone === "(540) 555-0142",
    open[0]?.phone,
  );
  check(
    "the cart's building is recorded on the check-out",
    open[0]?.building === "Pritchard Hall",
    open[0]?.building,
  );
  check(
    "a checked-out cart drops off the picker",
    (await listAvailableCarts()).every((c) => c.number !== "5"),
  );
  check(
    "the board can be filtered to one building",
    (await listOpenCheckouts("Pritchard Hall")).length === 1 &&
      (await listOpenCheckouts("Lee Hall")).length === 0,
  );
  check(
    "the building filter is case-insensitive",
    (await listOpenCheckouts("pritchard hall")).length === 1,
  );
  check(
    "stats can be scoped to a building",
    (await getStats("Pritchard Hall")).total === 10 &&
      (await getStats("Pritchard Hall")).out === 1 &&
      (await getStats()).total === 24,
    await getStats("Pritchard Hall"),
  );

  // Reassigning the cart must not rewrite where this trip happened — the
  // ledger records what was true at the time, like the name and phone do.
  await setCartBuilding(
    (await listCarts()).find((c) => c.number === "5")!.id,
    "Lee Hall",
  );
  check(
    "moving a cart mid-trip leaves the open check-out where it was",
    (await listOpenCheckouts())[0]?.building === "Pritchard Hall",
    (await listOpenCheckouts())[0]?.building,
  );

  console.log("\nTwo desks at once");
  // Regression: Drizzle wraps driver errors, so the SQLSTATE is on `.cause`.
  // If that isn't unwrapped this throws instead of returning an error result,
  // and the second desk sees a crashed page instead of a one-line message.
  const doubleIssue = await checkoutCart({
    cartNumber: "5",
    studentId: "907000000",
    studentName: "Someone Else",
    phone: "5405550001",
  });
  check(
    "double check-out returns a clear message (not a thrown error)",
    !doubleIssue.ok && /already checked out/.test(doubleIssue.error),
    doubleIssue,
  );

  console.log("\nReturn");
  const returnScan = await resolveScan("906123456");
  check(
    "badge with a cart out routes to RETURN",
    returnScan.status === "return" && returnScan.openCheckouts.length === 1,
    returnScan,
  );

  const returned = checkout.ok ? await returnCart(checkout.data.transactionId) : null;
  check(
    "return succeeds and names the cart",
    !!returned?.ok && returned.data.cartNumber === "5",
    returned,
  );

  check(
    "the cart is offered again once it's back",
    (await listAvailableCarts()).some((c) => c.number === "5"),
  );

  const doubleReturn = checkout.ok
    ? await returnCart(checkout.data.transactionId)
    : null;
  check(
    "returning twice is refused",
    !!doubleReturn && !doubleReturn.ok,
    doubleReturn,
  );

  const repeatScan = await resolveScan("906123456");
  check(
    "a returning student is offered a prefilled check-out",
    repeatScan.status === "checkout" &&
      repeatScan.known?.studentName === "Avery Chen" &&
      repeatScan.known?.phone === "(540) 555-0142",
    repeatScan,
  );

  console.log("\nCorrections and fleet rules");
  const stats = await getStats();
  check(
    "stats agree with the ledger",
    stats.total === 24 && stats.out === 0 && stats.available === 24,
    stats,
  );

  const misScan = await checkoutCart({
    cartNumber: "7",
    studentId: "906999999",
    studentName: "Mis Scan",
    phone: "5405550199",
  });
  const undone = misScan.ok
    ? await undoTransaction(misScan.data.transactionId)
    : null;
  check("undo removes a mis-scanned check-out", !!undone?.ok, undone);
  check("the cart is free again afterwards", (await getStats()).out === 0);

  const carts = await listCarts();
  const idle = carts.find((cart) => cart.number === "30")!;
  check("an idle cart can be retired", (await setCartActive(idle.id, false)).ok);

  const used = carts.find((cart) => cart.number === "5")!;
  check(
    "a cart with history cannot be deleted",
    !(await deleteCart(used.id)).ok,
  );

  const unused = carts.find((cart) => cart.number === "A3")!;
  check("an unused cart can be deleted", (await deleteCart(unused.id)).ok);

  console.log("\nExport");
  const csv = await buildTransactionsCsv({});
  const lines = csv.split("\r\n");
  check("csv has a header and one row per transaction", lines.length === 3, lines.length);
  check(
    "csv carries a building column",
    lines[0].split(",")[3] === "building",
    lines[0],
  );
  check(
    "the RETURN row reports the building the trip started from",
    lines.slice(1).every((line) => line.includes("Pritchard Hall")),
    lines,
  );
  check(
    "csv respects the building filter",
    (await buildTransactionsCsv({ building: "Pritchard Hall" })).split("\r\n")
      .length === 3 &&
      (await buildTransactionsCsv({ building: "Lee Hall" })).split("\r\n")
        .length === 1,
  );
  check(
    "the return row carries a duration",
    /,\d+$/.test(lines[1]) || /,\d+$/.test(lines[2]),
    lines,
  );
  check(
    "csv respects the kind filter",
    (await buildTransactionsCsv({ kind: "RETURN" })).split("\r\n").length === 2,
  );

  console.log("\nTime zone (must not depend on the host's zone)");
  check(
    "a calendar day starts at campus midnight, not UTC midnight",
    zonedInstant("2026-08-16", "00:00:00")?.toISOString() ===
      "2026-08-16T04:00:00.000Z",
    zonedInstant("2026-08-16", "00:00:00")?.toISOString(),
  );
  check(
    "a calendar day ends at campus midnight, to the millisecond",
    zonedInstant("2026-08-16", "23:59:59.999")?.toISOString() ===
      "2026-08-17T03:59:59.999Z",
    zonedInstant("2026-08-16", "23:59:59.999")?.toISOString(),
  );
  check(
    "standard time is handled as well as daylight time",
    zonedInstant("2026-12-05", "00:00:00")?.toISOString() ===
      "2026-12-05T05:00:00.000Z",
    zonedInstant("2026-12-05", "00:00:00")?.toISOString(),
  );
  check(
    "timestamps render in campus time, not the host's",
    formatClock(new Date("2026-08-13T21:33:32Z")) === "5:33 PM",
    formatClock(new Date("2026-08-13T21:33:32Z")),
  );
  const parsed = filtersFromParams(
    new URLSearchParams(
      "from=2026-08-16&to=2026-08-16&kind=RETURN&building=Lee+Hall&q=avery",
    ),
  );
  check(
    "url filters parse into campus-local bounds",
    parsed.from?.toISOString() === "2026-08-16T04:00:00.000Z" &&
      parsed.to?.toISOString() === "2026-08-17T03:59:59.999Z" &&
      parsed.kind === "RETURN" &&
      parsed.building === "Lee Hall" &&
      parsed.search === "avery",
    parsed,
  );

  // Last, because it adds carts and transactions that the counts above pin.
  console.log("\nAdding a cart from the desk");
  const notOffered = await checkoutCart({
    cartNumber: "701",
    studentId: "906700001",
    studentName: "Unlisted Cart",
    phone: "5405550701",
  });
  check(
    "an unknown cart is still refused without an explicit newCart",
    !notOffered.ok && /Add it under Carts first/.test(notOffered.error),
    notOffered,
  );

  const bornAtDesk = await checkoutCart({
    cartNumber: "701",
    studentId: "906700001",
    studentName: "Unlisted Cart",
    phone: "5405550701",
    newCart: { building: "Lee Hall" },
  });
  check(
    "confirming adds the cart and checks it out in one call",
    bornAtDesk.ok && bornAtDesk.data.created && bornAtDesk.data.cartNumber === "701",
    bornAtDesk,
  );
  check(
    "the new cart is tagged with the desk's building filter",
    (await listCarts()).find((c) => c.number === "701")?.building === "Lee Hall",
    (await listCarts()).find((c) => c.number === "701"),
  );
  check(
    "the check-out records that building too",
    (await listOpenCheckouts()).find((c) => c.cartNumber === "701")?.building ===
      "Lee Hall",
    (await listOpenCheckouts()).find((c) => c.cartNumber === "701"),
  );

  const unfiltered = await checkoutCart({
    cartNumber: "702",
    studentId: "906700002",
    studentName: "No Filter",
    phone: "5405550702",
    newCart: { building: null },
  });
  check(
    "the unfiltered desk leaves the new cart untagged",
    unfiltered.ok &&
      unfiltered.data.building === null &&
      (await listCarts()).find((c) => c.number === "702")?.building === null,
    unfiltered,
  );

  // Two desks confirming the same new number: the second insert loses the
  // unique index and must fall through to the ordinary collision message.
  const raced = await checkoutCart({
    cartNumber: "701",
    studentId: "906700003",
    studentName: "Second Desk",
    phone: "5405550703",
    newCart: { building: "Pritchard Hall" },
  });
  check(
    "creating a number that already exists reports the collision, not a crash",
    !raced.ok && /already checked out/.test(raced.error),
    raced,
  );
  check(
    "and it does not duplicate the cart",
    (await listCarts()).filter((c) => c.number === "701").length === 1,
  );

  const retiredCart = (await listCarts()).find((c) => c.number === "30")!;
  const revive = await checkoutCart({
    cartNumber: "30",
    studentId: "906700004",
    studentName: "Retired Cart",
    phone: "5405550704",
    newCart: { building: "Lee Hall" },
  });
  check(
    "confirming never resurrects a retired cart",
    !revive.ok && /retired/.test(revive.error),
    revive,
  );
  check(
    "and never retags it",
    (await listCarts()).find((c) => c.id === retiredCart.id)?.building ===
      retiredCart.building,
  );

  console.log(
    failures === 0
      ? "\nAll checks passed.\n"
      : `\n${failures} check(s) failed.\n`,
  );
}

main()
  .then(() => {
    rmSync(SCRATCH_DIR, { recursive: true, force: true });
    process.exit(failures === 0 ? 0 : 1);
  })
  .catch((error) => {
    console.error(error);
    rmSync(SCRATCH_DIR, { recursive: true, force: true });
    process.exit(1);
  });
