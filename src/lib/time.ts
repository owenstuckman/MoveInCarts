import {
  CRITICAL_MINUTES,
  DISPLAY_TIME_ZONE,
  OVERDUE_MINUTES,
} from "@/lib/config";

export type Severity = "ok" | "warn" | "critical";

export function minutesSince(date: Date, now: number = Date.now()): number {
  return Math.max(0, Math.floor((now - date.getTime()) / 60000));
}

export function severityFor(minutes: number): Severity {
  if (minutes >= CRITICAL_MINUTES) return "critical";
  if (minutes >= OVERDUE_MINUTES) return "warn";
  return "ok";
}

/** "8m", "1h 24m", "2d 3h" — compact enough for a table cell. */
export function formatDuration(minutes: number): string {
  if (minutes < 60) return `${minutes}m`;

  const hours = Math.floor(minutes / 60);
  const mins = minutes % 60;
  if (hours < 24) return mins ? `${hours}h ${mins}m` : `${hours}h`;

  const days = Math.floor(hours / 24);
  const remHours = hours % 24;
  return remHours ? `${days}d ${remHours}h` : `${days}d`;
}

/**
 * Campus wall-clock time, e.g. "2:41 PM". Pinned to DISPLAY_TIME_ZONE so a
 * server render (UTC on Vercel) and a client render agree, and so two desks
 * show the same number regardless of how their laptops are set.
 */
export function formatClock(date: Date): string {
  return date.toLocaleTimeString("en-US", {
    timeZone: DISPLAY_TIME_ZONE,
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatDateTime(date: Date): string {
  return date.toLocaleString("en-US", {
    timeZone: DISPLAY_TIME_ZONE,
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/**
 * Resolves a calendar date in DISPLAY_TIME_ZONE to a real instant. Used for
 * ledger date filters: "from 2026-08-16" has to mean midnight in Blacksburg,
 * not midnight UTC, or a filtered export silently loses the evening's returns.
 */
export function zonedInstant(
  isoDate: string,
  timeOfDay: string,
  timeZone: string = DISPLAY_TIME_ZONE,
): Date | null {
  const naive = new Date(`${isoDate}T${timeOfDay}Z`);
  if (Number.isNaN(naive.getTime())) return null;

  // Two-pass: read what that instant looks like in the target zone, then shift
  // by the difference to land on the intended wall-clock time. Intl only
  // resolves to whole seconds, so the offset is measured on a second-aligned
  // instant and applied to the full-precision one — otherwise "23:59:59.999"
  // comes back a second late and the filter swallows the next day.
  const alignedMs = Math.floor(naive.getTime() / 1000) * 1000;
  const aligned = new Date(alignedMs);

  const parts = Object.fromEntries(
    new Intl.DateTimeFormat("en-US", {
      timeZone,
      hour12: false,
      year: "numeric",
      month: "2-digit",
      day: "2-digit",
      hour: "2-digit",
      minute: "2-digit",
      second: "2-digit",
    })
      .formatToParts(aligned)
      .map((part) => [part.type, part.value]),
  ) as Record<string, string>;

  const asUtc = Date.UTC(
    Number(parts.year),
    Number(parts.month) - 1,
    Number(parts.day),
    Number(parts.hour) % 24,
    Number(parts.minute),
    Number(parts.second),
  );

  const offset = asUtc - alignedMs;
  return new Date(naive.getTime() - offset);
}

/** Fraction of the overdue budget used, clamped for use as a bar width. */
export function overdueFraction(minutes: number): number {
  return Math.min(1, minutes / CRITICAL_MINUTES);
}

export { CRITICAL_MINUTES, OVERDUE_MINUTES };
