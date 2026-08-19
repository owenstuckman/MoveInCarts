"use server";

import { and, eq, inArray, sql } from "drizzle-orm";
import { revalidatePath } from "next/cache";

import { getDb } from "@/db";
import { isUniqueViolation } from "@/db/errors";
import { carts, transactions } from "@/db/schema";
import {
  formatPhone,
  isValidPhone,
  normalizeBuilding,
  normalizeCartNumber,
  normalizeStudentId,
  parseCartSpec,
} from "@/lib/parse";
import {
  findOpenCheckoutsForStudent,
  lastKnownStudent,
  type OpenCheckout,
} from "@/lib/queries";

function refresh() {
  revalidatePath("/");
  revalidatePath("/carts");
  revalidatePath("/transactions");
}

export type ScanResult =
  | { status: "empty" }
  | {
      // The student has carts out — this scan is a return.
      status: "return";
      studentId: string;
      openCheckouts: OpenCheckout[];
    }
  | {
      // Nothing out under this ID — start a checkout, prefilled if we know them.
      status: "checkout";
      studentId: string;
      known: { studentName: string; phone: string } | null;
    };

/**
 * The single entry point for the scan box. A badge scan is intentionally not
 * told whether it means "out" or "return": the ledger already knows, so the
 * student just scans and the desk sees the right next step.
 */
export async function resolveScan(rawStudentId: string): Promise<ScanResult> {
  const studentId = normalizeStudentId(rawStudentId);
  if (!studentId) return { status: "empty" };

  const openCheckouts = await findOpenCheckoutsForStudent(studentId);
  if (openCheckouts.length > 0) {
    return { status: "return", studentId, openCheckouts };
  }

  return {
    status: "checkout",
    studentId,
    known: await lastKnownStudent(studentId),
  };
}

export type ActionResult<T = undefined> =
  | { ok: true; data: T }
  | { ok: false; error: string };

export type CheckoutInput = {
  cartNumber: string;
  studentId: string;
  studentName: string;
  phone: string;
  /**
   * Set when staff explicitly chose "add this cart" at the desk. Creation is
   * never implicit: a cart number is short and typed under pressure, and a
   * typo that silently joins the fleet is only ever found in the CSV.
   * `building` is the hall the desk is filtered to, or null when it isn't.
   * See `docs/DECISIONS.md#new-cart-at-checkout`.
   */
  newCart?: { building: string | null };
};

/** Writes the OUT row that puts a cart in a student's hands. */
export async function checkoutCart(
  input: CheckoutInput,
): Promise<
  ActionResult<{
    cartNumber: string;
    transactionId: number;
    /** True when this call added the cart to the fleet on the way through. */
    created: boolean;
    building: string | null;
  }>
> {
  const cartNumber = normalizeCartNumber(input.cartNumber);
  const studentId = normalizeStudentId(input.studentId);
  const studentName = input.studentName.trim();
  const phone = formatPhone(input.phone);

  if (!cartNumber) return { ok: false, error: "Cart number is required." };
  if (!studentId) return { ok: false, error: "Student ID is required." };
  if (!studentName) return { ok: false, error: "Name is required." };
  if (!isValidPhone(phone)) {
    return { ok: false, error: "Enter a 10-digit phone number." };
  }

  const db = await getDb();
  const find = async () =>
    (
      await db
        .select()
        .from(carts)
        .where(sql`lower(${carts.number}) = ${cartNumber.toLowerCase()}`)
        .limit(1)
    )[0];

  let cart = await find();
  let created = false;

  if (!cart && input.newCart) {
    try {
      [cart] = await db
        .insert(carts)
        .values({
          number: cartNumber,
          building: normalizeBuilding(input.newCart.building),
        })
        .returning();
      created = true;
    } catch (error) {
      // Another desk created the same number a moment ago. Not a failure —
      // read theirs and check it out, exactly as if it had always been there.
      if (!isUniqueViolation(error)) throw error;
      cart = await find();
    }
  }

  if (!cart) {
    return {
      ok: false,
      error: `Cart "${cartNumber}" isn't in the system. Add it under Carts first.`,
    };
  }
  // A retired cart was retired for a reason, so finding one here ends the
  // check-out rather than quietly bringing it back into service.
  if (!cart.active) {
    return { ok: false, error: `Cart ${cart.number} is retired.` };
  }

  try {
    const [row] = await db
      .insert(transactions)
      .values({
        cartId: cart.id,
        kind: "OUT",
        studentId,
        studentName,
        phone,
        // Snapshot the cart's building: reassigning the cart later must not
        // rewrite where this trip happened.
        building: cart.building,
      })
      .returning({ id: transactions.id });

    refresh();
    return {
      ok: true,
      data: {
        cartNumber: cart.number,
        transactionId: row.id,
        created,
        building: cart.building,
      },
    };
  } catch (error) {
    // The partial unique index rejected a second open checkout for this cart.
    if (isUniqueViolation(error)) {
      return { ok: false, error: `Cart ${cart.number} is already checked out.` };
    }
    throw error;
  }
}

/** Closes an open checkout and writes the matching RETURN row. */
export async function returnCart(
  outTransactionId: number,
): Promise<ActionResult<{ cartNumber: string }>> {
  const db = await getDb();

  // Compare-and-swap first: whoever flips `closed` owns the return, so a
  // double-scan can't produce two RETURN rows without a real transaction.
  const [claimed] = await db
    .update(transactions)
    .set({ closed: true })
    .where(
      and(
        eq(transactions.id, outTransactionId),
        eq(transactions.kind, "OUT"),
        eq(transactions.closed, false),
      ),
    )
    .returning();

  if (!claimed) {
    return { ok: false, error: "That cart was already returned." };
  }

  await db.insert(transactions).values({
    cartId: claimed.cartId,
    kind: "RETURN",
    studentId: claimed.studentId,
    studentName: claimed.studentName,
    phone: claimed.phone,
    // Carried from the OUT row, not re-read from the cart, so the pair always
    // reports the same building even if the cart was reassigned mid-trip.
    building: claimed.building,
    linkedOutId: claimed.id,
    closed: true,
  });

  const [cart] = await db
    .select({ number: carts.number })
    .from(carts)
    .where(eq(carts.id, claimed.cartId))
    .limit(1);

  refresh();
  return { ok: true, data: { cartNumber: cart?.number ?? "?" } };
}

/**
 * Reverses the last thing that happened to a cart. Mis-scans at a move-in desk
 * are common enough that correcting one shouldn't require a database console.
 */
export async function undoTransaction(
  transactionId: number,
): Promise<ActionResult<null>> {
  const db = await getDb();
  const [tx] = await db
    .select()
    .from(transactions)
    .where(eq(transactions.id, transactionId))
    .limit(1);

  if (!tx) return { ok: false, error: "Transaction not found." };

  if (tx.kind === "RETURN") {
    await db.delete(transactions).where(eq(transactions.id, tx.id));
    if (tx.linkedOutId !== null) {
      await db
        .update(transactions)
        .set({ closed: false })
        .where(eq(transactions.id, tx.linkedOutId));
    }
    refresh();
    return { ok: true, data: null };
  }

  if (tx.closed) {
    return {
      ok: false,
      error: "This checkout was already returned — undo the return first.",
    };
  }

  await db.delete(transactions).where(eq(transactions.id, tx.id));
  refresh();
  return { ok: true, data: null };
}

export async function addCart(
  number: string,
  notes?: string,
  building?: string,
): Promise<ActionResult<{ number: string }>> {
  const cartNumber = normalizeCartNumber(number);
  if (!cartNumber) return { ok: false, error: "Cart number is required." };

  try {
    const db = await getDb();
    await db.insert(carts).values({
      number: cartNumber,
      notes: notes?.trim() || null,
      building: normalizeBuilding(building),
    });
    refresh();
    return { ok: true, data: { number: cartNumber } };
  } catch (error) {
    if (isUniqueViolation(error)) {
      return { ok: false, error: `Cart ${cartNumber} already exists.` };
    }
    throw error;
  }
}

export type BatchResult = {
  added: string[];
  skipped: string[];
  errors: string[];
};

/** Bulk cart intake — see `parseCartSpec` for the accepted syntax. */
export async function addCartsBatch(
  spec: string,
  prefix = "",
  building?: string,
): Promise<ActionResult<BatchResult>> {
  const { numbers, errors } = parseCartSpec(spec, prefix);
  if (numbers.length === 0) {
    return { ok: false, error: errors[0] ?? "Nothing to add." };
  }

  const hall = normalizeBuilding(building);
  const db = await getDb();
  const inserted = await db
    .insert(carts)
    .values(numbers.map((number) => ({ number, building: hall })))
    .onConflictDoNothing({ target: carts.number })
    .returning({ number: carts.number });

  const added = new Set(inserted.map((r) => r.number));
  refresh();

  return {
    ok: true,
    data: {
      added: [...added],
      skipped: numbers.filter((n) => !added.has(n)),
      errors,
    },
  };
}

/**
 * Tags one cart with a building. Only affects future check-outs: transactions
 * already in the ledger keep the building they were written with.
 */
export async function setCartBuilding(
  cartId: number,
  building: string,
): Promise<ActionResult<{ building: string | null }>> {
  const hall = normalizeBuilding(building);
  const db = await getDb();
  const [updated] = await db
    .update(carts)
    .set({ building: hall })
    .where(eq(carts.id, cartId))
    .returning({ building: carts.building });

  if (!updated) return { ok: false, error: "That cart no longer exists." };

  refresh();
  return { ok: true, data: { building: updated.building } };
}

/**
 * Tags a whole range of carts at once, using the same syntax as batch add.
 * Retagging 60 carts one row at a time is how a fleet ends up half-labelled.
 */
export async function assignBuilding(
  spec: string,
  prefix = "",
  building = "",
): Promise<ActionResult<{ updated: string[]; missing: string[] }>> {
  const { numbers, errors } = parseCartSpec(spec, prefix);
  if (numbers.length === 0) {
    return { ok: false, error: errors[0] ?? "Enter which carts to tag." };
  }

  const hall = normalizeBuilding(building);
  const db = await getDb();

  const lowered = numbers.map((n) => n.toLowerCase());
  const updated = await db
    .update(carts)
    .set({ building: hall })
    .where(inArray(sql`lower(${carts.number})`, lowered))
    .returning({ number: carts.number });

  const found = new Set(updated.map((row) => row.number.toLowerCase()));
  refresh();

  return {
    ok: true,
    data: {
      updated: updated.map((row) => row.number),
      missing: numbers.filter((n) => !found.has(n.toLowerCase())),
    },
  };
}

/** Retire or un-retire a cart. Retired carts keep their ledger history. */
export async function setCartActive(
  cartId: number,
  active: boolean,
): Promise<ActionResult<null>> {
  const db = await getDb();

  if (!active) {
    const [open] = await db
      .select({ id: transactions.id })
      .from(transactions)
      .where(
        and(
          eq(transactions.cartId, cartId),
          eq(transactions.kind, "OUT"),
          eq(transactions.closed, false),
        ),
      )
      .limit(1);

    if (open) {
      return { ok: false, error: "Can't retire a cart that's currently out." };
    }
  }

  await db.update(carts).set({ active }).where(eq(carts.id, cartId));
  refresh();
  return { ok: true, data: null };
}

/**
 * Hard-deletes a cart. Refused once it has history, because deleting would
 * cascade the ledger rows away and the CSV is the record of the season.
 */
export async function deleteCart(cartId: number): Promise<ActionResult<null>> {
  const db = await getDb();
  const [used] = await db
    .select({ id: transactions.id })
    .from(transactions)
    .where(eq(transactions.cartId, cartId))
    .limit(1);

  if (used) {
    return {
      ok: false,
      error: "This cart has transaction history — retire it instead.",
    };
  }

  await db.delete(carts).where(eq(carts.id, cartId));
  refresh();
  return { ok: true, data: null };
}
