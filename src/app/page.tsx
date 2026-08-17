import Link from "next/link";

import { BuildingFilter } from "@/components/BuildingFilter";
import { LiveRefresh } from "@/components/LiveRefresh";
import { OutCartsBoard } from "@/components/OutCartsBoard";
import { ScanConsole } from "@/components/ScanConsole";
import { StatCards } from "@/components/StatCards";
import {
  getStats,
  listAvailableCarts,
  listBuildings,
  listOpenCheckouts,
} from "@/lib/queries";
import { minutesSince, severityFor } from "@/lib/time";

export const dynamic = "force-dynamic";

export default async function DashboardPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const params = await searchParams;
  const raw = params.building;
  const building = typeof raw === "string" && raw.trim() ? raw.trim() : undefined;

  const [checkouts, stats, buildings, availableCarts] = await Promise.all([
    listOpenCheckouts(building),
    getStats(building),
    listBuildings(),
    listAvailableCarts(),
  ]);

  const overdue = checkouts.filter(
    (c) => severityFor(minutesSince(c.checkedOutAt)) !== "ok",
  ).length;

  return (
    <div className="space-y-6">
      <LiveRefresh />

      <BuildingFilter
        buildings={buildings}
        active={building}
        basePath="/"
      />

      <StatCards stats={stats} overdue={overdue} />

      <ScanConsole availableCarts={availableCarts} building={building} />

      <OutCartsBoard checkouts={checkouts} building={building} />

      {stats.total === 0 && (
        <p className="rounded-lg border border-dashed border-stone-300 bg-white p-6 text-center text-sm text-stone-600">
          {building ? (
            <>
              No carts are tagged{" "}
              <span className="font-semibold">{building}</span> yet.{" "}
              <Link
                href="/carts"
                className="font-semibold text-maroon-500 underline"
              >
                Tag some carts
              </Link>{" "}
              to see them here.
            </>
          ) : (
            <>
              No carts in the system yet.{" "}
              <Link
                href="/carts"
                className="font-semibold text-maroon-500 underline"
              >
                Add your fleet
              </Link>{" "}
              to start checking carts out.
            </>
          )}
        </p>
      )}
    </div>
  );
}
