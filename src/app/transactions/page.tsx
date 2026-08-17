import Link from "next/link";

import { filtersFromParams } from "@/lib/csv";
import {
  getOutTimestamps,
  listBuildings,
  listTransactions,
} from "@/lib/queries";
import { formatDateTime, formatDuration } from "@/lib/time";

export const dynamic = "force-dynamic";

const PAGE_LIMIT = 500;

type SearchParams = Record<string, string | string[] | undefined>;

function toParams(search: SearchParams): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(search)) {
    if (typeof value === "string") params.set(key, value);
  }
  return params;
}

export default async function TransactionsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const search = await searchParams;
  const params = toParams(search);
  const filters = filtersFromParams(params);

  const [rows, buildings] = await Promise.all([
    listTransactions({ ...filters, limit: PAGE_LIMIT }),
    listBuildings(),
  ]);
  const outTimes = await getOutTimestamps(
    rows
      .filter((row) => row.kind === "RETURN" && row.linkedOutId !== null)
      .map((row) => row.linkedOutId!),
  );

  const exportHref = `/api/export${params.size ? `?${params}` : ""}`;

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <h1 className="text-2xl font-bold text-stone-900">Transactions</h1>
          <p className="text-sm text-stone-500">
            Every check-out and return, newest first.
          </p>
        </div>
        <a
          href={exportHref}
          className="rounded-md bg-orange-vt px-4 py-2 text-sm font-bold text-white shadow-sm transition hover:bg-orange-dark no-print"
        >
          Download CSV
        </a>
      </div>

      <form
        method="get"
        className="flex flex-wrap items-end gap-3 rounded-xl border border-stone-200 bg-white p-4 shadow-sm no-print"
      >
        <Labeled label="From">
          <input
            type="date"
            name="from"
            defaultValue={params.get("from") ?? ""}
            className="rounded-md border border-stone-300 px-3 py-1.5 text-sm"
          />
        </Labeled>
        <Labeled label="To">
          <input
            type="date"
            name="to"
            defaultValue={params.get("to") ?? ""}
            className="rounded-md border border-stone-300 px-3 py-1.5 text-sm"
          />
        </Labeled>
        <Labeled label="Type">
          <select
            name="kind"
            defaultValue={params.get("kind") ?? ""}
            className="rounded-md border border-stone-300 px-3 py-1.5 text-sm"
          >
            <option value="">All</option>
            <option value="OUT">Check-out</option>
            <option value="RETURN">Return</option>
          </select>
        </Labeled>
        {buildings.length > 0 && (
          <Labeled label="Building">
            <select
              name="building"
              defaultValue={params.get("building") ?? ""}
              className="rounded-md border border-stone-300 px-3 py-1.5 text-sm"
            >
              <option value="">All</option>
              {buildings.map((building) => (
                <option key={building} value={building}>
                  {building}
                </option>
              ))}
            </select>
          </Labeled>
        )}
        <Labeled label="Search">
          <input
            name="q"
            defaultValue={params.get("q") ?? ""}
            placeholder="Cart, ID, name, phone"
            className="w-56 rounded-md border border-stone-300 px-3 py-1.5 text-sm"
          />
        </Labeled>

        <button
          type="submit"
          className="rounded-md bg-maroon-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-maroon-600"
        >
          Apply
        </button>
        {params.size > 0 && (
          <Link
            href="/transactions"
            className="text-sm text-stone-500 underline"
          >
            Clear
          </Link>
        )}
      </form>

      <div className="overflow-x-auto rounded-xl border border-stone-200 bg-white shadow-sm">
        <table className="w-full min-w-[46rem] text-sm">
          <thead className="bg-stone-100 text-left text-xs uppercase tracking-wide text-stone-500">
            <tr>
              <th className="px-4 py-2.5">Type</th>
              <th className="px-4 py-2.5">Cart</th>
              <th className="px-4 py-2.5">Building</th>
              <th className="px-4 py-2.5">Student ID</th>
              <th className="px-4 py-2.5">Name</th>
              <th className="px-4 py-2.5">Phone</th>
              <th className="px-4 py-2.5">When</th>
              <th className="px-4 py-2.5">Duration</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-stone-100">
            {rows.length === 0 && (
              <tr>
                <td
                  colSpan={8}
                  className="px-4 py-10 text-center text-stone-500"
                >
                  No transactions match these filters.
                </td>
              </tr>
            )}
            {rows.map((row) => {
              const outAt = row.linkedOutId
                ? outTimes.get(row.linkedOutId)
                : undefined;
              const minutes = outAt
                ? Math.round(
                    (row.createdAt.getTime() - outAt.getTime()) / 60000,
                  )
                : null;

              return (
                <tr key={row.id} className="hover:bg-stone-50">
                  <td className="px-4 py-2.5">
                    <span
                      className={`rounded px-2 py-0.5 text-xs font-bold ${
                        row.kind === "OUT"
                          ? "bg-orange-100 text-orange-dark"
                          : "bg-green-100 text-green-700"
                      }`}
                    >
                      {row.kind === "OUT" ? "OUT" : "RETURN"}
                    </span>
                  </td>
                  <td className="px-4 py-2.5 font-bold tabular-nums text-maroon-500">
                    {row.cartNumber}
                  </td>
                  <td className="px-4 py-2.5 text-stone-600">
                    {row.building ?? "—"}
                  </td>
                  <td className="px-4 py-2.5 font-mono tabular-nums">
                    {row.studentId}
                  </td>
                  <td className="px-4 py-2.5">{row.studentName}</td>
                  <td className="px-4 py-2.5 tabular-nums text-stone-600">
                    {row.phone}
                  </td>
                  <td className="px-4 py-2.5 text-stone-600">
                    {formatDateTime(row.createdAt)}
                  </td>
                  <td className="px-4 py-2.5 tabular-nums text-stone-600">
                    {minutes === null ? "—" : formatDuration(minutes)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {rows.length === PAGE_LIMIT && (
        <p className="text-xs text-stone-500">
          Showing the most recent {PAGE_LIMIT} transactions. Narrow the date
          range to see more, or download the CSV for the full set.
        </p>
      )}
    </div>
  );
}

function Labeled({
  label,
  children,
}: {
  label: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-semibold uppercase text-stone-500">
        {label}
      </span>
      {children}
    </label>
  );
}
