"use client";

import { useRouter } from "next/navigation";
import { useEffect } from "react";

/**
 * Keeps server-rendered admin pages (dashboard, reports and summary cards)
 * up to date without a full page reload.
 */
export function AdminLiveRefresh({ intervalMs = 15_000 }: { intervalMs?: number }) {
  const router = useRouter();

  useEffect(() => {
    let inFlight = false;
    let disposed = false;
    let timer: number | null = null;

    function refresh() {
      if (inFlight || disposed || document.visibilityState !== "visible") return;
      inFlight = true;
      try {
        router.refresh();
      } finally {
        window.setTimeout(() => {
          inFlight = false;
        }, 500);
      }
    }

    function schedule() {
      if (timer !== null) window.clearInterval(timer);
      timer = window.setInterval(refresh, intervalMs);
    }

    const onFocus = () => refresh();
    const onVisibility = () => {
      if (document.visibilityState === "visible") refresh();
    };

    schedule();
    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      disposed = true;
      if (timer !== null) window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [intervalMs, router]);

  return null;
}
