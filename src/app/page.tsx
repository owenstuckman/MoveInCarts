import Link from "next/link";

import { LiveRefresh } from "@/components/LiveRefresh";
import { OutCartsBoard } from "@/components/OutCartsBoard";
import { ScanConsole } from "@/components/ScanConsole";
import { StatCards } from "@/components/StatCards";
import { getStats, listOpenCheckouts } from "@/lib/queries";
import { minutesSince, severityFor } from "@/lib/time";

export const dynamic = "force-dynamic";

export default async function DashboardPage() {
  const [checkouts, stats] = await Promise.all([
    listOpenCheckouts(),
    getStats(),
  ]);

  const overdue = checkouts.filter(
    (c) => severityFor(minutesSince(c.checkedOutAt)) !== "ok",
  ).length;

  return (
    <div className="space-y-6">
      <LiveRefresh />
      <StatCards stats={stats} overdue={overdue} />

      <ScanConsole />

      <OutCartsBoard checkouts={checkouts} />

      {stats.total === 0 && (
        <p className="rounded-lg border border-dashed border-stone-300 bg-white p-6 text-center text-sm text-stone-600">
          No carts in the system yet.{" "}
          <Link href="/carts" className="font-semibold text-maroon-500 underline">
            Add your fleet
          </Link>{" "}
          to start checking carts out.
        </p>
      )}
    </div>
  );
}
