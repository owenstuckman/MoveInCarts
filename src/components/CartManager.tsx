"use client";

import { useMemo, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import {
  addCart,
  addCartsBatch,
  deleteCart,
  setCartActive,
} from "@/lib/actions";
import { parseCartSpec } from "@/lib/parse";
import type { CartRow } from "@/lib/queries";
import { formatDuration, minutesSince } from "@/lib/time";

type Notice = { tone: "ok" | "error"; text: string } | null;

export function CartManager({ carts }: { carts: CartRow[] }) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<Notice>(null);
  const [filter, setFilter] = useState("");

  const visible = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    if (!needle) return carts;
    return carts.filter(
      (cart) =>
        cart.number.toLowerCase().includes(needle) ||
        (cart.outTo ?? "").toLowerCase().includes(needle),
    );
  }, [carts, filter]);

  function run(work: () => Promise<Notice>) {
    startTransition(async () => {
      setNotice(await work());
      router.refresh();
    });
  }

  return (
    <div className="space-y-6">
      {notice && (
        <div
          role="status"
          className={`flash-in rounded-lg border-l-4 px-4 py-3 text-sm ${
            notice.tone === "ok"
              ? "border-green-500 bg-green-50 text-green-800"
              : "border-red-500 bg-red-50 text-red-800"
          }`}
        >
          {notice.text}
        </div>
      )}

      <div className="grid gap-4 lg:grid-cols-2">
        <BatchAdd pending={pending} onRun={run} />
        <SingleAdd pending={pending} onRun={run} />
      </div>

      <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 px-5 py-3">
          <h2 className="text-base font-bold">
            Fleet
            <span className="ml-2 text-sm font-normal text-stone-500">
              {carts.length} carts
            </span>
          </h2>
          <input
            value={filter}
            onChange={(event) => setFilter(event.target.value)}
            placeholder="Filter by cart or name"
            className="w-56 rounded-md border border-stone-300 px-3 py-1.5 text-sm focus:border-maroon-500 focus:outline-none"
          />
        </div>

        {visible.length === 0 ? (
          <p className="px-5 py-8 text-center text-sm text-stone-500">
            {carts.length === 0
              ? "No carts yet — add them above."
              : "No carts match that filter."}
          </p>
        ) : (
          <ul className="divide-y divide-stone-100">
            {visible.map((cart) => {
              const isOut = cart.openTransactionId !== null;
              return (
                <li
                  key={cart.id}
                  className="flex flex-wrap items-center gap-3 px-5 py-2.5"
                >
                  <span className="w-20 text-lg font-bold tabular-nums text-maroon-500">
                    {cart.number}
                  </span>

                  <span className="flex-1 text-sm">
                    {!cart.active ? (
                      <span className="rounded bg-stone-200 px-2 py-0.5 text-xs font-semibold text-stone-600">
                        Retired
                      </span>
                    ) : isOut ? (
                      <span className="text-stone-600">
                        <span className="rounded bg-orange-100 px-2 py-0.5 text-xs font-semibold text-orange-dark">
                          Out
                        </span>
                        <span className="ml-2">
                          {cart.outTo} ·{" "}
                          {formatDuration(minutesSince(cart.outSince!))}
                        </span>
                      </span>
                    ) : (
                      <span className="rounded bg-green-100 px-2 py-0.5 text-xs font-semibold text-green-700">
                        Available
                      </span>
                    )}
                  </span>

                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      run(async () => {
                        const result = await setCartActive(cart.id, !cart.active);
                        return result.ok
                          ? {
                              tone: "ok",
                              text: `Cart ${cart.number} ${
                                cart.active ? "retired" : "returned to service"
                              }.`,
                            }
                          : { tone: "error", text: result.error };
                      })
                    }
                    className="rounded border border-stone-300 px-2.5 py-1 text-xs font-semibold text-stone-600 transition hover:border-stone-500 disabled:opacity-50"
                  >
                    {cart.active ? "Retire" : "Restore"}
                  </button>

                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      run(async () => {
                        const result = await deleteCart(cart.id);
                        return result.ok
                          ? { tone: "ok", text: `Cart ${cart.number} deleted.` }
                          : { tone: "error", text: result.error };
                      })
                    }
                    className="rounded border border-red-200 px-2.5 py-1 text-xs font-semibold text-red-600 transition hover:border-red-500 disabled:opacity-50"
                  >
                    Delete
                  </button>
                </li>
              );
            })}
          </ul>
        )}
      </section>
    </div>
  );
}

function BatchAdd({
  pending,
  onRun,
}: {
  pending: boolean;
  onRun: (work: () => Promise<Notice>) => void;
}) {
  const [spec, setSpec] = useState("");
  const [prefix, setPrefix] = useState("");

  // Live preview so nobody discovers a typo'd range after inserting 400 carts.
  const preview = useMemo(() => parseCartSpec(spec, prefix), [spec, prefix]);

  return (
    <section className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
      <h2 className="text-base font-bold">Batch add carts</h2>
      <p className="mt-1 text-sm text-stone-500">
        Ranges and lists, comma- or line-separated. <code>1-50, 60, 62</code> or{" "}
        <code>A1-A24</code> or <code>001-010</code>.
      </p>

      <textarea
        value={spec}
        onChange={(event) => setSpec(event.target.value)}
        rows={4}
        placeholder="1-50, 60, 62"
        className="mt-3 w-full rounded-md border border-stone-300 px-3 py-2 font-mono text-sm focus:border-maroon-500 focus:outline-none"
      />

      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="block">
          <span className="mb-1 block text-xs font-semibold uppercase text-stone-500">
            Prefix (optional)
          </span>
          <input
            value={prefix}
            onChange={(event) => setPrefix(event.target.value)}
            placeholder="AJ-"
            className="w-32 rounded-md border border-stone-300 px-3 py-1.5 text-sm focus:border-maroon-500 focus:outline-none"
          />
        </label>

        <button
          type="button"
          disabled={pending || preview.numbers.length === 0}
          onClick={() =>
            onRun(async () => {
              const result = await addCartsBatch(spec, prefix);
              if (!result.ok) return { tone: "error", text: result.error };
              setSpec("");
              const { added, skipped } = result.data;
              return {
                tone: "ok",
                text: `Added ${added.length} cart${added.length === 1 ? "" : "s"}${
                  skipped.length ? `, skipped ${skipped.length} already on file` : ""
                }.`,
              };
            })
          }
          className="rounded-md bg-maroon-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-maroon-600 disabled:opacity-40"
        >
          Add {preview.numbers.length || ""} cart
          {preview.numbers.length === 1 ? "" : "s"}
        </button>
      </div>

      {preview.errors.length > 0 && (
        <ul className="mt-3 space-y-1 text-xs text-red-600">
          {preview.errors.map((error) => (
            <li key={error}>{error}</li>
          ))}
        </ul>
      )}

      {preview.numbers.length > 0 && (
        <p className="mt-3 truncate text-xs text-stone-500">
          Preview: {preview.numbers.slice(0, 12).join(", ")}
          {preview.numbers.length > 12 &&
            ` … +${preview.numbers.length - 12} more`}
        </p>
      )}
    </section>
  );
}

function SingleAdd({
  pending,
  onRun,
}: {
  pending: boolean;
  onRun: (work: () => Promise<Notice>) => void;
}) {
  return (
    <section className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
      <h2 className="text-base font-bold">Add one cart</h2>
      <p className="mt-1 text-sm text-stone-500">
        For a cart that shows up mid-shift.
      </p>

      <form
        className="mt-3 space-y-3"
        action={(form: FormData) =>
          onRun(async () => {
            const result = await addCart(
              String(form.get("number") ?? ""),
              String(form.get("notes") ?? ""),
            );
            return result.ok
              ? { tone: "ok", text: `Cart ${result.data.number} added.` }
              : { tone: "error", text: result.error };
          })
        }
      >
        <input
          name="number"
          required
          autoComplete="off"
          placeholder="Cart number"
          className="w-full rounded-md border border-stone-300 px-3 py-2 focus:border-maroon-500 focus:outline-none"
        />
        <input
          name="notes"
          autoComplete="off"
          placeholder="Notes (optional) — e.g. sticky wheel"
          className="w-full rounded-md border border-stone-300 px-3 py-2 text-sm focus:border-maroon-500 focus:outline-none"
        />
        <button
          type="submit"
          disabled={pending}
          className="rounded-md bg-maroon-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-maroon-600 disabled:opacity-50"
        >
          Add cart
        </button>
      </form>
    </section>
  );
}
