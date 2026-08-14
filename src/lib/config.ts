/** Minutes a cart may be out before the dashboard flags it as overdue. */
export const OVERDUE_MINUTES = Number(
  process.env.NEXT_PUBLIC_OVERDUE_MINUTES ?? 90,
);

/** Twice the overdue threshold turns the row critical (red). */
export const CRITICAL_MINUTES = OVERDUE_MINUTES * 2;
