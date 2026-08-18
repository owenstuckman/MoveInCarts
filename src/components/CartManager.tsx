"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import {
  addCart,
  addCartsBatch,
  assignBuilding,
  deleteCart,
  setCartActive,
  setCartBuilding,
} from "@/lib/actions";
import { parseCartSpec } from "@/lib/parse";
import type { CartRow } from "@/lib/queries";
import { formatDuration, minutesSince } from "@/lib/time";

import { Combobox } from "./Combobox";

/** Every building input on this page offers the same set of known halls. */
function buildingOptions(buildings: string[]) {
  return buildings.map((building) => ({ value: building }));
}

type Notice = { tone: "ok" | "error"; text: string } | null;

export function CartManager({
  carts,
  buildings,
}: {
  carts: CartRow[];
  buildings: string[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [notice, setNotice] = useState<Notice>(null);
  const [filter, setFilter] = useState("");
  const [buildingFilter, setBuildingFilter] = useState("");

  const visible = useMemo(() => {
    const needle = filter.trim().toLowerCase();
    return carts.filter((cart) => {
      if (buildingFilter) {
        const hall = cart.building ?? "";
        const matches =
          buildingFilter === "__none"
            ? hall === ""
            : hall.toLowerCase() === buildingFilter.toLowerCase();
        if (!matches) return false;
      }
      if (!needle) return true;
      return (
        cart.number.toLowerCase().includes(needle) ||
        (cart.building ?? "").toLowerCase().includes(needle) ||
        (cart.outTo ?? "").toLowerCase().includes(needle)
      );
    });
  }, [carts, filter, buildingFilter]);

  const untagged = carts.filter((cart) => !cart.building).length;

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
        <BatchAdd pending={pending} onRun={run} buildings={buildings} />
        <div className="space-y-4">
          <SingleAdd pending={pending} onRun={run} buildings={buildings} />
          <AssignBuilding pending={pending} onRun={run} buildings={buildings} />
        </div>
      </div>

      {untagged > 0 && buildings.length > 0 && (
        <p className="rounded-lg border border-orange-200 bg-orange-50 px-4 py-2.5 text-sm text-orange-dark">
          {untagged} cart{untagged === 1 ? " has" : "s have"} no building yet —
          {untagged === 1 ? " it" : " they"} won&apos;t appear under any
          building filter on the desk.
        </p>
      )}

      <section className="rounded-xl border border-stone-200 bg-white shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-stone-200 px-5 py-3">
          <h2 className="text-base font-bold">
            Fleet
            <span className="ml-2 text-sm font-normal text-stone-500">
              {visible.length === carts.length
                ? `${carts.length} carts`
                : `${visible.length} of ${carts.length} carts`}
            </span>
          </h2>
          <div className="flex flex-wrap items-center gap-2">
            {(buildings.length > 0 || untagged > 0) && (
              <select
                value={buildingFilter}
                onChange={(event) => setBuildingFilter(event.target.value)}
                aria-label="Filter by building"
                className="rounded-md border border-stone-300 px-3 py-1.5 text-sm focus:border-maroon-500 focus:outline-none"
              >
                <option value="">All buildings</option>
                {buildings.map((building) => (
                  <option key={building} value={building}>
                    {building}
                  </option>
                ))}
                {untagged > 0 && <option value="__none">No building</option>}
              </select>
            )}
            <input
              value={filter}
              onChange={(event) => setFilter(event.target.value)}
              placeholder="Filter by cart, building, name"
              className="w-56 rounded-md border border-stone-300 px-3 py-1.5 text-sm focus:border-maroon-500 focus:outline-none"
            />
          </div>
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

                  <BuildingCell
                    cart={cart}
                    pending={pending}
                    onRun={run}
                    buildings={buildings}
                  />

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

/**
 * Inline building editor for one cart. A combobox rather than a select so an
 * unlisted hall can be typed straight in — the first cart tagged to a new
 * building is what creates that building.
 */
function BuildingCell({
  cart,
  pending,
  onRun,
  buildings,
}: {
  cart: CartRow;
  pending: boolean;
  onRun: (work: () => Promise<Notice>) => void;
  buildings: string[];
}) {
  const [value, setValue] = useState(cart.building ?? "");
  const [editing, setEditing] = useState(false);
  // Picking from the menu commits, and so does the blur that follows it. The
  // server value hasn't come back yet at that point, so remember what we sent
  // rather than comparing against stale props.
  const sent = useRef(cart.building ?? "");

  // The fleet list re-renders on the 15s poll; adopt server state unless this
  // row is the one being edited.
  useEffect(() => {
    if (!editing) {
      setValue(cart.building ?? "");
      sent.current = cart.building ?? "";
    }
  }, [cart.building, editing]);

  function commit(raw: string) {
    setEditing(false);
    const next = raw.trim();
    if (next === sent.current) return;
    sent.current = next;

    onRun(async () => {
      const result = await setCartBuilding(cart.id, next);
      return result.ok
        ? {
            tone: "ok",
            text: result.data.building
              ? `Cart ${cart.number} tagged ${result.data.building}.`
              : `Cart ${cart.number} untagged.`,
          }
        : { tone: "error", text: result.error };
    });
  }

  return (
    <div className="w-36">
      <Combobox
        value={value}
        onValueChange={(next) => {
          setEditing(true);
          setValue(next);
        }}
        onCommit={commit}
        onEscape={() => {
          setValue(sent.current);
          setEditing(false);
          return true;
        }}
        options={buildingOptions(buildings)}
        emptyText="Press Tab to use this as a new building"
        disabled={pending}
        ariaLabel={`Building for cart ${cart.number}`}
        placeholder="—"
        className="w-full rounded border border-transparent py-1 pl-2 pr-7 text-sm text-stone-600 hover:border-stone-300 focus:border-maroon-500 focus:bg-white focus:outline-none disabled:opacity-50"
      />
    </div>
  );
}

/** Bulk-tag an existing range of carts, using the batch-add range syntax. */
function AssignBuilding({
  pending,
  onRun,
  buildings,
}: {
  pending: boolean;
  onRun: (work: () => Promise<Notice>) => void;
  buildings: string[];
}) {
  const [spec, setSpec] = useState("");
  const [building, setBuilding] = useState("");

  return (
    <section className="rounded-xl border border-stone-200 bg-white p-5 shadow-sm">
      <h2 className="text-base font-bold">Assign carts to a building</h2>
      <p className="mt-1 text-sm text-stone-500">
        Retags carts that already exist. Same range syntax as batch add.
      </p>

      <div className="mt-3 flex flex-wrap items-end gap-3">
        <label className="block flex-1">
          <span className="mb-1 block text-xs font-semibold uppercase text-stone-500">
            Carts
          </span>
          <input
            value={spec}
            onChange={(event) => setSpec(event.target.value)}
            placeholder="1-40"
            className="w-full min-w-32 rounded-md border border-stone-300 px-3 py-1.5 font-mono text-sm focus:border-maroon-500 focus:outline-none"
          />
        </label>
        <label className="block flex-1">
          <span className="mb-1 block text-xs font-semibold uppercase text-stone-500">
            Building
          </span>
          <Combobox
            value={building}
            onValueChange={setBuilding}
            options={buildingOptions(buildings)}
            emptyText="New building — it's created on assign"
            placeholder="Pritchard Hall"
            className="w-full min-w-32 rounded-md border border-stone-300 py-1.5 pl-3 pr-8 text-sm focus:border-maroon-500 focus:outline-none"
          />
        </label>
        <button
          type="button"
          disabled={pending || !spec.trim()}
          onClick={() =>
            onRun(async () => {
              const result = await assignBuilding(spec, "", building);
              if (!result.ok) return { tone: "error", text: result.error };
              setSpec("");
              const { updated, missing } = result.data;
              return {
                tone: updated.length > 0 ? "ok" : "error",
                text:
                  updated.length === 0
                    ? `No carts matched — ${missing.slice(0, 5).join(", ")} aren't in the fleet.`
                    : `Tagged ${updated.length} cart${
                        updated.length === 1 ? "" : "s"
                      }${building.trim() ? ` as ${building.trim()}` : " as unassigned"}${
                        missing.length ? `, ${missing.length} not found` : ""
                      }.`,
              };
            })
          }
          className="rounded-md bg-maroon-500 px-4 py-2 text-sm font-semibold text-white transition hover:bg-maroon-600 disabled:opacity-40"
        >
          Assign
        </button>
      </div>

      {buildings.length > 0 && (
        <p className="mt-3 text-xs text-stone-500">
          In use: {buildings.join(" · ")}
        </p>
      )}
    </section>
  );
}

function BatchAdd({
  pending,
  onRun,
  buildings,
}: {
  pending: boolean;
  onRun: (work: () => Promise<Notice>) => void;
  buildings: string[];
}) {
  const [spec, setSpec] = useState("");
  const [prefix, setPrefix] = useState("");
  const [building, setBuilding] = useState("");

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

        <label className="block">
          <span className="mb-1 block text-xs font-semibold uppercase text-stone-500">
            Building (optional)
          </span>
          <div className="w-44">
            <Combobox
              value={building}
              onValueChange={setBuilding}
              options={buildingOptions(buildings)}
              emptyText="New building — it's created with the carts"
              placeholder="Pritchard Hall"
              className="w-full rounded-md border border-stone-300 py-1.5 pl-3 pr-8 text-sm focus:border-maroon-500 focus:outline-none"
            />
          </div>
        </label>

        <button
          type="button"
          disabled={pending || preview.numbers.length === 0}
          onClick={() =>
            onRun(async () => {
              const result = await addCartsBatch(spec, prefix, building);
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
  buildings,
}: {
  pending: boolean;
  onRun: (work: () => Promise<Notice>) => void;
  buildings: string[];
}) {
  // One hall in the fleet means every new cart almost certainly belongs to it.
  const [building, setBuilding] = useState(
    buildings.length === 1 ? buildings[0] : "",
  );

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
              String(form.get("building") ?? ""),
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
        <Combobox
          name="building"
          value={building}
          onValueChange={setBuilding}
          options={buildingOptions(buildings)}
          emptyText="New building — it's created with the cart"
          placeholder="Building (optional)"
          className="w-full rounded-md border border-stone-300 py-2 pl-3 pr-8 text-sm focus:border-maroon-500 focus:outline-none"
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
