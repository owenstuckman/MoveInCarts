import { CRITICAL_MINUTES, OVERDUE_MINUTES } from "@/lib/config";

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

/** Local wall-clock time, e.g. "2:41 PM". */
export function formatClock(date: Date): string {
  return date.toLocaleTimeString("en-US", {
    hour: "numeric",
    minute: "2-digit",
  });
}

export function formatDateTime(date: Date): string {
  return date.toLocaleString("en-US", {
    month: "short",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });
}

/** Fraction of the overdue budget used, clamped for use as a bar width. */
export function overdueFraction(minutes: number): number {
  return Math.min(1, minutes / CRITICAL_MINUTES);
}

export { CRITICAL_MINUTES, OVERDUE_MINUTES };
