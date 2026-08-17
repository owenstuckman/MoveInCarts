import {
  and,
  asc,
  desc,
  eq,
  gte,
  inArray,
  isNotNull,
  isNull,
  lte,
  sql,
} from "drizzle-orm";

import { getDb } from "@/db";
import { carts, transactions } from "@/db/schema";

export type OpenCheckout = {
  transactionId: number;
  cartId: number;
  cartNumber: string;
  studentId: string;
  studentName: string;
  phone: string;
  building: string | null;
  checkedOutAt: Date;
};

/**
 * Every cart currently in a student's hands, longest-out first.
 *
 * `building` is the one recorded on the transaction, not the cart's current
 * one, so a board filtered to a hall shows what actually went out from there.
 */
export async function listOpenCheckouts(
  building?: string,
): Promise<OpenCheckout[]> {
  const db = await getDb();
  const conditions = [
    eq(transactions.kind, "OUT"),
    eq(transactions.closed, false),
  ];
  if (building) {
    conditions.push(sql`lower(${transactions.building}) = ${building.toLowerCase()}`);
  }

  const rows = await db
    .select({
      transactionId: transactions.id,
      cartId: carts.id,
      cartNumber: carts.number,
      studentId: transactions.studentId,
      studentName: transactions.studentName,
      phone: transactions.phone,
      building: transactions.building,
      checkedOutAt: transactions.createdAt,
    })
    .from(transactions)
    .innerJoin(carts, eq(carts.id, transactions.cartId))
    .where(and(...conditions))
    .orderBy(asc(transactions.createdAt));

  return rows;
}

/**
 * Open checkouts belonging to one student — the return path for a badge scan.
 * Deliberately not scoped by building: a student can hand a cart back at any
 * desk, and a scan that finds nothing because of a filter would be a cart the
 * ledger never sees again.
 */
export async function findOpenCheckoutsForStudent(
  studentId: string,
): Promise<OpenCheckout[]> {
  const all = await listOpenCheckouts();
  return all.filter((row) => row.studentId === studentId);
}

/**
 * Most recent contact details we have on file for a student, used to prefill
 * the checkout form on a repeat visit so staff only confirm rather than retype.
 */
export async function lastKnownStudent(
  studentId: string,
): Promise<{ studentName: string; phone: string } | null> {
  const db = await getDb();
  const [row] = await db
    .select({
      studentName: transactions.studentName,
      phone: transactions.phone,
    })
    .from(transactions)
    .where(eq(transactions.studentId, studentId))
    .orderBy(desc(transactions.createdAt))
    .limit(1);

  return row ?? null;
}

export type CartRow = {
  id: number;
  number: string;
  active: boolean;
  building: string | null;
  notes: string | null;
  createdAt: Date;
  openTransactionId: number | null;
  outSince: Date | null;
  outTo: string | null;
};

/** All carts with their current status folded in. */
export async function listCarts(): Promise<CartRow[]> {
  const db = await getDb();
  const rows = await db
    .select({
      id: carts.id,
      number: carts.number,
      active: carts.active,
      building: carts.building,
      notes: carts.notes,
      createdAt: carts.createdAt,
      openTransactionId: transactions.id,
      outSince: transactions.createdAt,
      outTo: transactions.studentName,
    })
    .from(carts)
    .leftJoin(
      transactions,
      and(
        eq(transactions.cartId, carts.id),
        eq(transactions.kind, "OUT"),
        eq(transactions.closed, false),
      ),
    )
    .orderBy(asc(sql`length(${carts.number})`), asc(carts.number));

  return rows;
}

export type AvailableCart = {
  id: number;
  number: string;
  building: string | null;
};

/**
 * Carts that can be handed out right now: active, and not already open.
 *
 * This backs the check-out picker. Offering only what's actually available is
 * what removes the "cart 14 is already checked out" error from the common path
 * — but it is a convenience, not the guarantee. The partial unique index still
 * decides, because this list is a snapshot and another desk may be mid-scan.
 */
export async function listAvailableCarts(): Promise<AvailableCart[]> {
  const db = await getDb();
  const rows = await db
    .select({
      id: carts.id,
      number: carts.number,
      building: carts.building,
    })
    .from(carts)
    .leftJoin(
      transactions,
      and(
        eq(transactions.cartId, carts.id),
        eq(transactions.kind, "OUT"),
        eq(transactions.closed, false),
      ),
    )
    .where(and(eq(carts.active, true), isNull(transactions.id)))
    .orderBy(asc(sql`length(${carts.number})`), asc(carts.number));

  return rows;
}

/**
 * Every building currently in use, for the filter menus. Derived from the
 * carts table rather than a separate list, so a building exists exactly as long
 * as something is tagged with it.
 */
export async function listBuildings(): Promise<string[]> {
  const db = await getDb();
  const rows = await db
    .selectDistinct({ building: carts.building })
    .from(carts)
    .where(isNotNull(carts.building))
    .orderBy(asc(carts.building));

  return rows.map((row) => row.building!).filter(Boolean);
}

export type Stats = {
  total: number;
  out: number;
  available: number;
  retired: number;
};

/** Fleet counts, optionally narrowed to one building's carts. */
export async function getStats(building?: string): Promise<Stats> {
  const everything = await listCarts();
  const all = building
    ? everything.filter(
        (c) => (c.building ?? "").toLowerCase() === building.toLowerCase(),
      )
    : everything;

  const retired = all.filter((c) => !c.active).length;
  const out = all.filter((c) => c.openTransactionId !== null).length;
  return {
    total: all.length,
    out,
    retired,
    available: all.filter((c) => c.active && c.openTransactionId === null)
      .length,
  };
}

export type LedgerRow = {
  id: number;
  kind: string;
  cartNumber: string;
  studentId: string;
  studentName: string;
  phone: string;
  building: string | null;
  createdAt: Date;
  linkedOutId: number | null;
};

export type LedgerFilters = {
  from?: Date;
  to?: Date;
  kind?: "OUT" | "RETURN";
  building?: string;
  search?: string;
  limit?: number;
};

/** The transaction ledger, newest first. Also backs the CSV export. */
export async function listTransactions(
  filters: LedgerFilters = {},
): Promise<LedgerRow[]> {
  const db = await getDb();
  const conditions = [];

  if (filters.from) conditions.push(gte(transactions.createdAt, filters.from));
  if (filters.to) conditions.push(lte(transactions.createdAt, filters.to));
  if (filters.kind) conditions.push(eq(transactions.kind, filters.kind));
  if (filters.building) {
    conditions.push(
      sql`lower(${transactions.building}) = ${filters.building.toLowerCase()}`,
    );
  }

  if (filters.search) {
    const needle = `%${filters.search.toLowerCase()}%`;
    conditions.push(
      sql`(lower(${transactions.studentId}) LIKE ${needle}
        OR lower(${transactions.studentName}) LIKE ${needle}
        OR lower(${carts.number}) LIKE ${needle}
        OR lower(${transactions.phone}) LIKE ${needle}
        OR lower(${transactions.building}) LIKE ${needle})`,
    );
  }

  const query = db
    .select({
      id: transactions.id,
      kind: transactions.kind,
      cartNumber: carts.number,
      studentId: transactions.studentId,
      studentName: transactions.studentName,
      phone: transactions.phone,
      building: transactions.building,
      createdAt: transactions.createdAt,
      linkedOutId: transactions.linkedOutId,
    })
    .from(transactions)
    .innerJoin(carts, eq(carts.id, transactions.cartId))
    .where(conditions.length ? and(...conditions) : undefined)
    .orderBy(desc(transactions.createdAt), desc(transactions.id));

  return filters.limit ? await query.limit(filters.limit) : await query;
}

/**
 * Checkout timestamps for RETURN rows, so the CSV can carry a duration column
 * without the consumer having to pair rows up themselves.
 */
export async function getOutTimestamps(
  outIds: number[],
): Promise<Map<number, Date>> {
  if (outIds.length === 0) return new Map();
  const db = await getDb();
  const rows = await db
    .select({ id: transactions.id, createdAt: transactions.createdAt })
    .from(transactions)
    .where(inArray(transactions.id, outIds));

  return new Map(rows.map((r) => [r.id, r.createdAt]));
}
