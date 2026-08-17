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
    checkoutCart,
    deleteCart,
    resolveScan,
    returnCart,
    setCartActive,
    undoTransaction,
  } = await import("../src/lib/actions");
  const { getStats, listCarts, listOpenCheckouts } = await import(
    "../src/lib/queries"
  );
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
    new URLSearchParams("from=2026-08-16&to=2026-08-16&kind=RETURN&q=avery"),
  );
  check(
    "url filters parse into campus-local bounds",
    parsed.from?.toISOString() === "2026-08-16T04:00:00.000Z" &&
      parsed.to?.toISOString() === "2026-08-17T03:59:59.999Z" &&
      parsed.kind === "RETURN" &&
      parsed.search === "avery",
    parsed,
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
