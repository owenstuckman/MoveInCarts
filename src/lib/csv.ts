import { DISPLAY_TIME_ZONE } from "@/lib/config";
import {
  getOutTimestamps,
  listTransactions,
  type LedgerFilters,
} from "@/lib/queries";
import { zonedInstant } from "@/lib/time";

const HEADERS = [
  "transaction_id",
  "type",
  "cart_number",
  "building",
  "student_id",
  "student_name",
  "phone",
  "timestamp_iso",
  "timestamp_local",
  "linked_checkout_id",
  "duration_minutes",
] as const;

/** RFC 4180 quoting. Excel also needs a leading quote guard against formulas. */
function cell(value: string | number | null | undefined): string {
  if (value === null || value === undefined) return "";
  const text = String(value);
  const guarded = /^[=+\-@]/.test(text) ? `'${text}` : text;
  return /[",\n\r]/.test(guarded) ? `"${guarded.replace(/"/g, '""')}"` : guarded;
}

/**
 * Flattens the ledger to CSV. Each row is one transaction — the same shape the
 * desk sees — with `duration_minutes` filled in on RETURN rows so a
 * spreadsheet can chart turnaround time without pairing rows up first.
 */
export async function buildTransactionsCsv(
  filters: LedgerFilters = {},
): Promise<string> {
  const rows = await listTransactions(filters);

  const outIds = rows
    .filter((row) => row.kind === "RETURN" && row.linkedOutId !== null)
    .map((row) => row.linkedOutId!);
  const outTimes = await getOutTimestamps(outIds);

  const lines = [HEADERS.join(",")];

  for (const row of rows) {
    const outAt = row.linkedOutId ? outTimes.get(row.linkedOutId) : undefined;
    const duration = outAt
      ? Math.round((row.createdAt.getTime() - outAt.getTime()) / 60000)
      : "";

    lines.push(
      [
        cell(row.id),
        cell(row.kind),
        cell(row.cartNumber),
        cell(row.building),
        cell(row.studentId),
        cell(row.studentName),
        cell(row.phone),
        cell(row.createdAt.toISOString()),
        cell(
          row.createdAt.toLocaleString("en-US", {
            timeZone: DISPLAY_TIME_ZONE,
          }),
        ),
        cell(row.linkedOutId),
        cell(duration),
      ].join(","),
    );
  }

  return lines.join("\r\n");
}

/** Reads ledger filters off a URL, shared by the page and the export route. */
export function filtersFromParams(params: URLSearchParams): LedgerFilters {
  const filters: LedgerFilters = {};

  const from = params.get("from");
  const to = params.get("to");
  const kind = params.get("kind");
  const building = params.get("building");
  const search = params.get("q");

  // Day boundaries are campus-local, not server-local — see `zonedInstant`.
  if (from) {
    const date = zonedInstant(from, "00:00:00");
    if (date) filters.from = date;
  }
  if (to) {
    const date = zonedInstant(to, "23:59:59.999");
    if (date) filters.to = date;
  }
  if (kind === "OUT" || kind === "RETURN") filters.kind = kind;
  if (building?.trim()) filters.building = building.trim();
  if (search?.trim()) filters.search = search.trim();

  return filters;
}
