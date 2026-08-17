"use client";

import { useEffect } from "react";
import { useRouter } from "next/navigation";

import { LIVE_REFRESH_MS } from "@/lib/config";

/**
 * Re-reads the server on a timer so a desk sees what other desks have done.
 * Without this a checkout made on desk B stays invisible on desk A until
 * someone reloads — and a stale board is how a cart gets issued twice.
 *
 * `router.refresh()` is a soft refresh: server components re-render, client
 * state (the scan box's contents, the flash banner, the current mode) is kept.
 * It is skipped while the tab is hidden, and while someone is typing in a form
 * field other than the scan box, so a half-filled checkout is never disturbed.
 */
export function LiveRefresh({ intervalMs = LIVE_REFRESH_MS }: { intervalMs?: number }) {
  const router = useRouter();

  useEffect(() => {
    if (!Number.isFinite(intervalMs) || intervalMs <= 0) return;

    const shouldSkip = () => {
      if (document.visibilityState !== "visible") return true;

      const active = document.activeElement;
      if (!active) return false;
      // The scan box always holds focus by design, so it must not block a
      // refresh — every other field means someone is mid-entry.
      if (active.id === "scan") return false;
      return (
        active instanceof HTMLInputElement ||
        active instanceof HTMLTextAreaElement ||
        active instanceof HTMLSelectElement
      );
    };

    const id = setInterval(() => {
      if (!shouldSkip()) router.refresh();
    }, intervalMs);

    // Coming back to a backgrounded tab should show current state immediately.
    const onVisible = () => {
      if (document.visibilityState === "visible") router.refresh();
    };
    document.addEventListener("visibilitychange", onVisible);

    return () => {
      clearInterval(id);
      document.removeEventListener("visibilitychange", onVisible);
    };
  }, [router, intervalMs]);

  return null;
}
