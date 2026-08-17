/** Minutes a cart may be out before the dashboard flags it as overdue. */
export const OVERDUE_MINUTES = Number(
  process.env.NEXT_PUBLIC_OVERDUE_MINUTES ?? 90,
);

/** Twice the overdue threshold turns the row critical (red). */
export const CRITICAL_MINUTES = OVERDUE_MINUTES * 2;

/**
 * Every displayed time is rendered in this zone, not in the viewer's or the
 * server's. Vercel runs its functions in UTC, so server-rendered timestamps
 * would otherwise be four hours off during move-in — and two devices in
 * different zones would disagree about when a cart went out.
 */
export const DISPLAY_TIME_ZONE =
  process.env.NEXT_PUBLIC_DISPLAY_TIME_ZONE ?? "America/New_York";

/** How often a screen re-reads the server so other desks' work shows up. */
export const LIVE_REFRESH_MS = Number(
  process.env.NEXT_PUBLIC_LIVE_REFRESH_MS ?? 15_000,
);
