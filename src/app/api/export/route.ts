import type { NextRequest } from "next/server";

import { buildTransactionsCsv, filtersFromParams } from "@/lib/csv";

export const dynamic = "force-dynamic";

/**
 * GET /api/export
 *   ?from=YYYY-MM-DD&to=YYYY-MM-DD&kind=OUT|RETURN&building=Name&q=search
 * Streams the (filtered) ledger as a CSV download.
 */
export async function GET(request: NextRequest) {
  const filters = filtersFromParams(request.nextUrl.searchParams);
  const csv = await buildTransactionsCsv(filters);

  const stamp = new Date().toISOString().slice(0, 10);

  return new Response(csv, {
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="cart-transactions-${stamp}.csv"`,
      "Cache-Control": "no-store",
    },
  });
}
