"use client";

import { useEffect, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import { returnCart } from "@/lib/actions";
import type { OpenCheckout } from "@/lib/queries";
import {
  CRITICAL_MINUTES,
  OVERDUE_MINUTES,
  formatClock,
  formatDuration,
  minutesSince,
  overdueFraction,
  severityFor,
} from "@/lib/time";

const TONE = {
  ok: {
    bar: "bg-maroon-500",
    row: "",
    chip: "bg-stone-100 text-stone-600",
    label: "On time",
  },
  warn: {
    bar: "bg-orange-vt",
    row: "bg-orange-50/60",
    chip: "bg-orange-100 text-orange-dark",
    label: "Overdue",
  },
  critical: {
    bar: "bg-red-600",
    row: "bg-red-50",
    chip: "bg-red-100 text-red-700",
    label: "Very overdue",
  },
} as const;

/**
 * Live board of everything that's out. Durations tick client-side so the board
 * stays honest between server renders — a stale "12m" on a cart that's been
 * gone two hours is worse than no number at all.
 */
export function OutCartsBoard({
  checkouts,
  building,
}: {
  checkouts: OpenCheckout[];
  building?: string;
}) {
  const router = useRouter();
  const [now, setNow] = useState(() => Date.now());
  const [notice, setNotice] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(id);
  }, []);

  const rows = checkouts
    .map((checkout) => {
      const minutes = minutesSince(checkout.checkedOutAt, now);
      return { checkout, minutes, severity: severityFor(minutes) };
    })
    .sort((a, b) => b.minutes - a.minutes);

  const buckets = {
    ok: rows.filter((r) => r.severity === "ok").length,
    warn: rows.filter((r) => r.severity === "warn").length,
    critical: rows.filter((r) => r.severity === "critical").length,
  };

  if (rows.length === 0) {
    return (
      <section className="rounded-xl border border-stone-200 bg-white p-8 text-center shadow-sm">
        <p className="text-lg font-semibold text-stone-700">
          {building
            ? `Every ${building} cart is on the rack.`
            : "Every cart is on the rack."}
        </p>
        <p className="mt-1 text-sm text-stone-500">
          Carts appear here the moment they&apos;re checked out.
        </p>
      </section>
    );
  }

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 px-5 py-3">
        <h2 className="text-base font-bold text-stone-900">
          Out now
          <span className="ml-2 text-sm font-normal text-stone-500">
            {rows.length} {rows.length === 1 ? "cart" : "carts"}
            {building && ` · ${building}`}
          </span>
        </h2>

        {/* Aging at a glance, before anyone reads a single row. */}
        <div className="flex items-center gap-3 text-xs">
          <div className="flex h-2.5 w-40 overflow-hidden rounded-full bg-stone-100">
            {(["ok", "warn", "critical"] as const).map((key) =>
              buckets[key] ? (
                <div
                  key={key}
                  className={TONE[key].bar}
                  style={{ width: `${(buckets[key] / rows.length) * 100}%` }}
                  title={`${buckets[key]} ${TONE[key].label.toLowerCase()}`}
                />
              ) : null,
            )}
          </div>
          <span className="text-stone-500">
            {buckets.warn + buckets.critical} past {formatDuration(OVERDUE_MINUTES)}
          </span>
        </div>
      </div>

      {notice && (
        <p
          role="status"
          className="flash-in border-b border-red-200 bg-red-50 px-5 py-2 text-sm text-red-700"
        >
          {notice}
        </p>
      )}

      <ul className="divide-y divide-stone-100">
        {rows.map(({ checkout, minutes, severity }) => {
          const tone = TONE[severity];
          return (
            <li
              key={checkout.transactionId}
              className={`flex flex-wrap items-center gap-4 px-5 py-3 ${tone.row}`}
            >
              <div className="w-24 shrink-0">
                <div className="text-2xl font-black tabular-nums text-maroon-500">
                  {checkout.cartNumber}
                </div>
                <div className="text-[11px] uppercase tracking-wide text-stone-400">
                  {/* Redundant once the board is already scoped to a hall. */}
                  {building ? "Cart" : (checkout.building ?? "Cart")}
                </div>
              </div>

              <div className="min-w-48 flex-1">
                <div className="font-semibold text-stone-900">
                  {checkout.studentName}
                </div>
                <div className="text-sm text-stone-500">
                  <span className="font-mono tabular-nums">
                    {checkout.studentId}
                  </span>
                  <span className="mx-2 text-stone-300">·</span>
                  <a
                    href={`tel:${checkout.phone.replace(/\D/g, "")}`}
                    className="tabular-nums underline decoration-stone-300 underline-offset-2"
                  >
                    {checkout.phone}
                  </a>
                </div>
              </div>

              <div className="w-52 shrink-0">
                <div className="flex items-baseline justify-between">
                  <span className="text-sm font-bold tabular-nums text-stone-800">
                    {formatDuration(minutes)}
                  </span>
                  <span className="text-xs text-stone-400">
                    since {formatClock(checkout.checkedOutAt)}
                  </span>
                </div>
                <div
                  className="mt-1 h-2 overflow-hidden rounded-full bg-stone-200"
                  role="img"
                  aria-label={`${formatDuration(minutes)} out of a ${formatDuration(
                    CRITICAL_MINUTES,
                  )} scale`}
                >
                  <div
                    className={`h-full rounded-full transition-all ${tone.bar}`}
                    style={{ width: `${overdueFraction(minutes) * 100}%` }}
                  />
                </div>
              </div>

              <span
                className={`shrink-0 rounded px-2 py-1 text-xs font-semibold ${tone.chip}`}
              >
                {tone.label}
              </span>

              <button
                type="button"
                disabled={pending}
                onClick={() =>
                  startTransition(async () => {
                    const result = await returnCart(checkout.transactionId);
                    // Another desk may have returned this cart since this
                    // board was rendered; say so rather than failing silently.
                    setNotice(result.ok ? null : result.error);
                    router.refresh();
                  })
                }
                className="shrink-0 rounded-md border border-maroon-500 px-3 py-1.5 text-sm font-semibold text-maroon-500 transition hover:bg-maroon-500 hover:text-white disabled:opacity-50 no-print"
              >
                Return
              </button>
            </li>
          );
        })}
      </ul>
    </section>
  );
}
