"use client";

import { useEffect, useMemo, useRef, useState, useTransition } from "react";
import { useRouter } from "next/navigation";

import {
  checkoutCart,
  resolveScan,
  returnCart,
  undoTransaction,
} from "@/lib/actions";
import type { AvailableCart, OpenCheckout } from "@/lib/queries";
import { formatDuration, minutesSince } from "@/lib/time";

import { Combobox } from "./Combobox";

type Flash = {
  tone: "out" | "in" | "error";
  title: string;
  detail?: string;
  undoId?: number;
};

type Mode =
  | { kind: "scan" }
  | { kind: "choose"; studentId: string; options: OpenCheckout[] }
  | {
      kind: "checkout";
      studentId: string;
      name: string;
      phone: string;
      returning: boolean;
    };

const FLASH_MS = 9000;

/**
 * The desk's only required control. A badge scan lands here and the ledger
 * decides what it means — an open checkout makes it a return, anything else
 * opens a checkout form. Staff never pick a mode.
 *
 * `availableCarts` is a server-rendered snapshot, refreshed by `LiveRefresh`.
 * It drives the cart picker; it is not the guarantee that a cart is free — the
 * partial unique index is, and `checkoutCart` still reports the collision.
 */
export function ScanConsole({
  availableCarts,
  building,
}: {
  availableCarts: AvailableCart[];
  building?: string;
}) {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>({ kind: "scan" });
  const [flash, setFlash] = useState<Flash | null>(null);
  const [cartError, setCartError] = useState<string | null>(null);
  const [cartNumber, setCartNumber] = useState("");
  // The exact number staff confirmed adding to the fleet. Held as a value, not
  // a flag, so editing the field afterwards disarms it on its own.
  const [pendingNew, setPendingNew] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const scanRef = useRef<HTMLInputElement>(null);
  const cartRef = useRef<HTMLInputElement>(null);

  // Carts staged at the filtered building come first — that's what this desk
  // is handing out — but nothing is hidden, because a cart does wander.
  const pickable = useMemo(() => {
    if (!building) return availableCarts;
    const here = (cart: AvailableCart) =>
      (cart.building ?? "").toLowerCase() === building.toLowerCase();
    return [...availableCarts].sort(
      (a, b) => Number(here(b)) - Number(here(a)),
    );
  }, [availableCarts, building]);

  const cartOptions = useMemo(
    () => pickable.map((cart) => ({ value: cart.number, hint: cart.building })),
    [pickable],
  );

  // Keep the caret in the scan box: scanners type wherever focus happens to be,
  // and a scan that lands on the page body is a silently lost cart.
  useEffect(() => {
    setCartError(null);
    setCartNumber("");
    setPendingNew(null);
    if (mode.kind === "scan") scanRef.current?.focus();
    if (mode.kind === "checkout") cartRef.current?.focus();
  }, [mode]);

  useEffect(() => {
    const id = setInterval(() => {
      if (mode.kind !== "scan") return;
      if (document.activeElement === document.body) scanRef.current?.focus();
    }, 1200);
    return () => clearInterval(id);
  }, [mode]);

  useEffect(() => {
    if (!flash) return;
    const id = setTimeout(() => setFlash(null), FLASH_MS);
    return () => clearTimeout(id);
  }, [flash]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        setMode({ kind: "scan" });
        setFlash(null);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  function done(next: Flash) {
    setFlash(next);
    setMode({ kind: "scan" });
    router.refresh();
  }

  function handleScan(raw: string) {
    const value = raw.trim();
    if (!value) return;

    startTransition(async () => {
      const result = await resolveScan(value);

      if (result.status === "empty") return;

      if (result.status === "checkout") {
        setFlash(null);
        setMode({
          kind: "checkout",
          studentId: result.studentId,
          name: result.known?.studentName ?? "",
          phone: result.known?.phone ?? "",
          returning: result.known !== null,
        });
        return;
      }

      if (result.openCheckouts.length > 1) {
        setFlash(null);
        setMode({
          kind: "choose",
          studentId: result.studentId,
          options: result.openCheckouts,
        });
        return;
      }

      await processReturn(result.openCheckouts[0]);
    });
  }

  async function processReturn(checkout: OpenCheckout) {
    const result = await returnCart(checkout.transactionId);
    if (!result.ok) {
      done({ tone: "error", title: "Couldn't return", detail: result.error });
      return;
    }
    done({
      tone: "in",
      title: `Cart ${result.data.cartNumber} returned`,
      detail: `${checkout.studentName} · out for ${formatDuration(
        minutesSince(checkout.checkedOutAt),
      )}`,
      undoId: checkout.transactionId,
    });
  }

  function handleCheckout(form: FormData) {
    if (mode.kind !== "checkout") return;
    const studentId = mode.studentId;
    const cartNumber = String(form.get("cartNumber") ?? "").trim();

    // Catch a typo before the round trip. The server still validates — this
    // list is a snapshot and another desk may have taken the cart since.
    // Adding a cart to the fleet only happens when staff picked the "Add cart"
    // row for this exact number — never as a side effect of a typo.
    const creating = pendingNew !== null && pendingNew === cartNumber;

    const match = pickable.find(
      (cart) => cart.number.toLowerCase() === cartNumber.toLowerCase(),
    );
    if (!match && !creating) {
      setCartError(
        `Cart "${cartNumber}" isn't on the available list — pick one from the menu, or choose "Add cart ${cartNumber}" to put it in the fleet.`,
      );
      cartRef.current?.focus();
      return;
    }
    setCartError(null);

    startTransition(async () => {
      const result = await checkoutCart({
        cartNumber,
        studentId,
        studentName: String(form.get("studentName") ?? ""),
        phone: String(form.get("phone") ?? ""),
        // The desk's current building filter is the answer to "which hall is
        // this cart at" — see docs/DECISIONS.md#new-cart-at-checkout.
        newCart: creating ? { building: building ?? null } : undefined,
      });

      if (!result.ok) {
        setFlash({ tone: "error", title: "Checkout failed", detail: result.error });
        return;
      }

      done({
        tone: "out",
        title: result.data.created
          ? `Cart ${result.data.cartNumber} added and checked out`
          : `Cart ${result.data.cartNumber} checked out`,
        detail: result.data.created
          ? `${form.get("studentName")} · ${studentId} · new cart, ${
              result.data.building
                ? `tagged ${result.data.building}`
                : "no building"
            }`
          : `${form.get("studentName")} · ${studentId}`,
        undoId: result.data.transactionId,
      });
    });
  }

  function handleUndo(transactionId: number) {
    startTransition(async () => {
      const result = await undoTransaction(transactionId);
      setFlash(
        result.ok
          ? { tone: "in", title: "Undone" }
          : { tone: "error", title: "Couldn't undo", detail: result.error },
      );
      router.refresh();
    });
  }

  return (
    <section className="rounded-xl border border-stone-200 bg-white shadow-sm no-print">
      <div className="border-b border-stone-200 bg-maroon-500 px-5 py-3 text-white">
        <h2 className="text-base font-bold">
          {mode.kind === "checkout"
            ? "New check-out"
            : mode.kind === "choose"
              ? "Which cart is coming back?"
              : "Scan a Hokie Passport"}
        </h2>
        <p className="text-xs text-maroon-100">
          {mode.kind === "scan"
            ? "Out or back — the scan figures it out. Press Esc to reset."
            : "Press Esc to cancel."}
        </p>
      </div>

      <div className="p-5">
        {flash && <FlashBanner flash={flash} onUndo={handleUndo} />}

        {mode.kind === "scan" && (
          <form
            onSubmit={(event) => {
              event.preventDefault();
              const input = scanRef.current;
              if (!input) return;
              const value = input.value;
              input.value = "";
              handleScan(value);
            }}
          >
            <label
              htmlFor="scan"
              className="block text-sm font-semibold text-stone-700"
            >
              Student ID
            </label>
            <input
              id="scan"
              ref={scanRef}
              name="scan"
              autoComplete="off"
              autoFocus
              disabled={pending}
              placeholder="Scan badge or type ID, then Enter"
              className="scan-input mt-2 w-full rounded-lg border-2 border-stone-300 px-4 py-4 text-2xl font-semibold tracking-wider tabular-nums placeholder:text-base placeholder:font-normal placeholder:tracking-normal placeholder:text-stone-400 focus:border-maroon-500"
            />
            {pending && (
              <p className="mt-2 text-sm text-stone-500">Looking up…</p>
            )}
          </form>
        )}

        {mode.kind === "choose" && (
          <div className="space-y-2">
            <p className="text-sm text-stone-600">
              {mode.studentId} has {mode.options.length} carts out.
            </p>
            {mode.options.map((option) => (
              <button
                key={option.transactionId}
                type="button"
                disabled={pending}
                onClick={() => startTransition(() => processReturn(option))}
                className="flex w-full items-center justify-between rounded-lg border border-stone-300 px-4 py-3 text-left transition hover:border-maroon-500 hover:bg-maroon-50 disabled:opacity-50"
              >
                <span className="text-lg font-bold text-maroon-500">
                  Cart {option.cartNumber}
                </span>
                <span className="text-sm text-stone-500">
                  out {formatDuration(minutesSince(option.checkedOutAt))}
                </span>
              </button>
            ))}
            <button
              type="button"
              onClick={() => setMode({ kind: "scan" })}
              className="mt-1 text-sm text-stone-500 underline"
            >
              Cancel
            </button>
          </div>
        )}

        {mode.kind === "checkout" && (
          <form action={handleCheckout} className="space-y-4">
            <div className="flex flex-wrap items-center gap-2 rounded-lg bg-stone-100 px-3 py-2">
              <span className="text-xs font-semibold uppercase text-stone-500">
                Student ID
              </span>
              <span className="font-mono text-lg font-bold tabular-nums">
                {mode.studentId}
              </span>
              {mode.returning && (
                <span className="rounded bg-maroon-100 px-2 py-0.5 text-xs font-semibold text-maroon-700">
                  Returning customer — details prefilled
                </span>
              )}
            </div>

            <div className="grid gap-4 sm:grid-cols-3">
              <Field
                label="Cart number"
                hint={`${pickable.length} available`}
              >
                {/* A combobox, not a select: the dropdown is there to be
                    seen and tapped, but "type 37, Enter" still works because
                    Enter only picks a row once someone has arrowed onto one. */}
                <Combobox
                  inputRef={cartRef}
                  name="cartNumber"
                  value={cartNumber}
                  onValueChange={(next) => {
                    setCartNumber(next);
                    if (cartError) setCartError(null);
                  }}
                  options={cartOptions}
                  layout="grid"
                  emptyText="No available cart matches that"
                  onCreate={(next) => {
                    setCartNumber(next);
                    setPendingNew(next);
                    setCartError(null);
                  }}
                  createLabel={(next) =>
                    building
                      ? `Add cart ${next} to ${building}`
                      : `Add cart ${next} — no building`
                  }
                  required
                  placeholder="Pick or type"
                  ariaInvalid={cartError !== null}
                  ariaDescribedBy={cartError ? "cart-error" : undefined}
                  className={`w-full rounded-md border py-2 pl-3 pr-8 text-lg font-semibold tabular-nums focus:outline-none focus:ring-2 ${
                    cartError
                      ? "border-red-500 focus:border-red-500 focus:ring-red-300"
                      : "border-stone-300 focus:border-maroon-500 focus:ring-maroon-300"
                  }`}
                />
                {cartError && (
                  <p id="cart-error" className="mt-1 text-xs font-medium text-red-600">
                    {cartError}
                  </p>
                )}
                {!cartError && pendingNew === cartNumber && cartNumber && (
                  <p className="mt-1 text-xs font-medium text-orange-dark">
                    New cart — will be added to the fleet
                    {building ? ` as ${building}` : " with no building"}.
                  </p>
                )}
              </Field>
              <Field label="Full name">
                <input
                  name="studentName"
                  required
                  defaultValue={mode.name}
                  autoComplete="off"
                  className="w-full rounded-md border border-stone-300 px-3 py-2 focus:border-maroon-500 focus:outline-none focus:ring-2 focus:ring-maroon-300"
                />
              </Field>
              <Field label="Phone" hint="10 digits">
                <input
                  name="phone"
                  required
                  inputMode="tel"
                  defaultValue={mode.phone}
                  autoComplete="off"
                  className="w-full rounded-md border border-stone-300 px-3 py-2 tabular-nums focus:border-maroon-500 focus:outline-none focus:ring-2 focus:ring-maroon-300"
                />
              </Field>
            </div>

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={pending}
                className="rounded-md bg-maroon-500 px-5 py-2.5 font-semibold text-white transition hover:bg-maroon-600 disabled:opacity-50"
              >
                {pending ? "Checking out…" : "Check out cart"}
              </button>
              <button
                type="button"
                onClick={() => setMode({ kind: "scan" })}
                className="text-sm text-stone-500 underline"
              >
                Cancel
              </button>
            </div>
          </form>
        )}
      </div>
    </section>
  );
}

function Field({
  label,
  hint,
  children,
}: {
  label: string;
  hint?: string;
  children: React.ReactNode;
}) {
  return (
    <label className="block">
      <span className="mb-1 flex items-baseline gap-2 text-sm font-semibold text-stone-700">
        {label}
        {hint && <span className="text-xs font-normal text-stone-400">{hint}</span>}
      </span>
      {children}
    </label>
  );
}

function FlashBanner({
  flash,
  onUndo,
}: {
  flash: Flash;
  onUndo: (id: number) => void;
}) {
  const tone = {
    out: "border-orange-vt bg-orange-50 text-orange-dark",
    in: "border-green-500 bg-green-50 text-green-800",
    error: "border-red-500 bg-red-50 text-red-800",
  }[flash.tone];

  return (
    <div
      role="status"
      className={`flash-in mb-4 flex flex-wrap items-center justify-between gap-3 rounded-lg border-l-4 px-4 py-3 ${tone}`}
    >
      <div>
        <div className="text-lg font-bold">{flash.title}</div>
        {flash.detail && <div className="text-sm opacity-80">{flash.detail}</div>}
      </div>
      {flash.undoId !== undefined && (
        <button
          type="button"
          onClick={() => onUndo(flash.undoId!)}
          className="rounded border border-current px-3 py-1 text-sm font-semibold"
        >
          Undo
        </button>
      )}
    </div>
  );
}
