import { sql } from "drizzle-orm";
import {
  boolean,
  index,
  integer,
  pgTable,
  serial,
  text,
  timestamp,
  uniqueIndex,
} from "drizzle-orm/pg-core";

/**
 * A physical cart. `number` is what is painted/labelled on the cart and is what
 * staff type or scan at checkout.
 */
export const carts = pgTable(
  "carts",
  {
    id: serial("id").primaryKey(),
    number: text("number").notNull().unique(),
    // Retired carts stay in the ledger but are no longer offered for checkout.
    active: boolean("active").notNull().default(true),
    notes: text("notes"),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [index("carts_active_idx").on(t.active)],
);

/**
 * Append-only ledger. Every checkout writes an OUT row; every return writes a
 * RETURN row pointing back at the OUT row it closes. A cart is "out" when its
 * most recent transaction is an unclosed OUT.
 */
export const transactions = pgTable(
  "transactions",
  {
    id: serial("id").primaryKey(),
    cartId: integer("cart_id")
      .notNull()
      .references(() => carts.id, { onDelete: "cascade" }),
    // 'OUT' | 'RETURN'
    kind: text("kind").notNull(),
    studentId: text("student_id").notNull(),
    studentName: text("student_name").notNull(),
    phone: text("phone").notNull(),
    // Set on RETURN rows: the OUT row being closed.
    linkedOutId: integer("linked_out_id"),
    // On an OUT row: false while the cart is still out, true once returned.
    // Always true on RETURN rows. Backs the "one open checkout per cart"
    // unique index and makes "what's out right now" a single indexed scan.
    closed: boolean("closed").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true })
      .notNull()
      .defaultNow(),
  },
  (t) => [
    index("transactions_cart_idx").on(t.cartId),
    index("transactions_student_idx").on(t.studentId),
    index("transactions_linked_idx").on(t.linkedOutId),
    uniqueIndex("transactions_one_open_per_cart")
      .on(t.cartId)
      .where(sql`${t.kind} = 'OUT' AND ${t.closed} = false`),
  ],
);

export type Cart = typeof carts.$inferSelect;
export type Transaction = typeof transactions.$inferSelect;
export type TransactionKind = "OUT" | "RETURN";
