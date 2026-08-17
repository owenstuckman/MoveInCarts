/**
 * SAMPLE DATA — DEVELOPMENT ONLY. DELETE BEFORE PRODUCTION USE.
 *
 *   npm run seed:sample   populate a demo fleet, live checkouts and history
 *   npm run seed:clear    wipe every cart and transaction
 *
 * The names, IDs and numbers below are invented. Nothing here should ever run
 * against a database holding real student records — `seed:clear` truncates.
 */
import { eq, sql } from "drizzle-orm";

import { getDb } from "../src/db";
import { carts, transactions } from "../src/db/schema";

const CART_COUNT = 40;

/**
 * Carts 1-15 are staged at the first hall, 16-30 at the second, 31-38 at the
 * third; 39-40 are left untagged on purpose so the "no building" filter and the
 * untagged warning have something to show.
 */
const BUILDINGS = [
  "Pritchard Hall",
  "Lee Hall",
  "O'Shaughnessy Hall",
] as const;

function buildingFor(cartNumber: number): string | null {
  if (cartNumber <= 15) return BUILDINGS[0];
  if (cartNumber <= 30) return BUILDINGS[1];
  if (cartNumber <= 38) return BUILDINGS[2];
  return null;
}

const PEOPLE = [
  ["906123456", "Avery Chen", "(540) 555-0142"],
  ["906234567", "Jordan Whitfield", "(703) 555-0198"],
  ["906345678", "Priya Raman", "(571) 555-0110"],
  ["906456789", "Marcus Ellison", "(276) 555-0163"],
  ["906567890", "Sofia Delgado", "(804) 555-0127"],
  ["906678901", "Ethan Nakamura", "(540) 555-0175"],
  ["906789012", "Nia Brooks", "(757) 555-0139"],
  ["906890123", "Liam O'Sullivan", "(434) 555-0154"],
  ["906901234", "Hannah Kim", "(540) 555-0188"],
  ["907012345", "Diego Fuentes", "(703) 555-0121"],
  ["907123456", "Zoe Abrams", "(540) 555-0167"],
  ["907234567", "Tobias Werner", "(571) 555-0193"],
] as const;

const minutesAgo = (minutes: number) =>
  new Date(Date.now() - minutes * 60_000);

/**
 * Both entry points here destroy data, and `DATABASE_URL` being set means the
 * target is a real deployment's database rather than a laptop's scratch store.
 * Require an explicit --force there so a muscle-memory `npm run seed:sample`
 * can't wipe a move-in day's records.
 */
function guardRemoteTarget(command: string) {
  const url = process.env.DATABASE_URL;
  if (!url || process.argv.includes("--force")) return;

  const host = (() => {
    try {
      return new URL(url).host;
    } catch {
      return "the configured database";
    }
  })();

  console.error(
    `Refusing to ${command} ${host}: DATABASE_URL points at a real database ` +
      `and this deletes every cart and transaction.\n` +
      `If that is genuinely what you want, re-run with --force.`,
  );
  process.exit(1);
}

async function clear() {
  const db = await getDb();
  await db.execute(sql`DELETE FROM transactions`);
  await db.execute(sql`DELETE FROM carts`);
  console.log("Cleared all carts and transactions.");
}

async function seed() {
  const db = await getDb();
  await clear();

  const cartRows = await db
    .insert(carts)
    .values(
      Array.from({ length: CART_COUNT }, (_, i) => ({
        number: String(i + 1),
        building: buildingFor(i + 1),
        notes: i === 12 ? "Sticky front-left wheel" : null,
      })),
    )
    .returning({ id: carts.id, number: carts.number });

  const cartByNumber = new Map(cartRows.map((c) => [c.number, c.id]));
  const cartId = (n: number) => cartByNumber.get(String(n))!;

  // --- Live checkouts, spread across the overdue thresholds (90m / 180m) ---
  const openCheckouts: Array<[number, number, number]> = [
    // [cart number, person index, minutes ago]
    [3, 0, 12],
    [7, 1, 38],
    [11, 2, 64],
    [14, 3, 96], // overdue
    [18, 4, 121], // overdue
    [22, 5, 187], // very overdue
    [26, 6, 245], // very overdue
    [31, 7, 20],
  ];

  for (const [cart, personIndex, ago] of openCheckouts) {
    const [studentId, name, phone] = PEOPLE[personIndex];
    await db.insert(transactions).values({
      cartId: cartId(cart),
      kind: "OUT",
      studentId,
      studentName: name,
      phone,
      building: buildingFor(cart),
      closed: false,
      createdAt: minutesAgo(ago),
    });
  }

  // One student with two carts out, to exercise the multi-cart return chooser.
  const [multiId, multiName, multiPhone] = PEOPLE[8];
  for (const [cart, ago] of [
    [35, 55],
    [36, 55],
  ] as const) {
    await db.insert(transactions).values({
      cartId: cartId(cart),
      kind: "OUT",
      studentId: multiId,
      studentName: multiName,
      phone: multiPhone,
      building: buildingFor(cart),
      closed: false,
      createdAt: minutesAgo(ago),
    });
  }

  // --- Completed history, so the ledger and CSV have something to show ---
  const history: Array<[number, number, number, number]> = [
    // [cart number, person index, out minutes ago, duration minutes]
    [1, 9, 600, 45],
    [2, 10, 560, 72],
    [4, 11, 540, 30],
    [5, 0, 500, 110],
    [6, 1, 470, 25],
    [8, 2, 430, 95],
    [9, 3, 400, 60],
    [10, 4, 360, 140],
    [12, 5, 330, 38],
    [15, 6, 300, 51],
    [16, 7, 260, 88],
    [19, 9, 220, 42],
    [20, 10, 180, 66],
    [24, 11, 150, 33],
  ];

  for (const [cart, personIndex, outAgo, duration] of history) {
    const [studentId, name, phone] = PEOPLE[personIndex];
    const [out] = await db
      .insert(transactions)
      .values({
        cartId: cartId(cart),
        kind: "OUT",
        studentId,
        studentName: name,
        phone,
        building: buildingFor(cart),
        closed: true,
        createdAt: minutesAgo(outAgo),
      })
      .returning({ id: transactions.id });

    await db.insert(transactions).values({
      cartId: cartId(cart),
      kind: "RETURN",
      studentId,
      studentName: name,
      phone,
      building: buildingFor(cart),
      linkedOutId: out.id,
      closed: true,
      createdAt: minutesAgo(outAgo - duration),
    });
  }

  // A retired cart, so the fleet view shows all three states.
  await db.update(carts).set({ active: false }).where(eq(carts.number, "40"));

  console.log(
    `Seeded ${CART_COUNT} carts across ${BUILDINGS.length} buildings ` +
      `(2 left untagged), ${openCheckouts.length + 2} live checkouts, ` +
      `${history.length} completed trips.`,
  );
  console.log("Remove this data before production: npm run seed:clear");
}

const clearing = process.argv.includes("--clear");
guardRemoteTarget(clearing ? "clear" : "reseed");

const run = clearing ? clear : seed;

run().then(
  () => process.exit(0),
  (error) => {
    console.error(error);
    process.exit(1);
  },
);
