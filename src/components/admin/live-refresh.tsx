"use client";

import { useEffect, useRef } from "react";

/**
 * Periodically refreshes admin data while the tab is visible, and immediately
 * when the tab regains focus. Callers should pass a "silent" reload callback so
 * live updates do not flash loading placeholders or clear form state.
 */
export function useLiveRefresh(
  refresh: () => void | Promise<void>,
  intervalMs = 15_000,
) {
  const refreshRef = useRef(refresh);

  useEffect(() => {
    refreshRef.current = refresh;
  }, [refresh]);

  useEffect(() => {
    let inFlight = false;
    let disposed = false;

    async function run() {
      if (inFlight || disposed || document.visibilityState !== "visible") return;
      inFlight = true;
      try {
        await refreshRef.current();
      } catch {
        // The caller renders its own load errors.
      } finally {
        inFlight = false;
      }
    }

    const timer = window.setInterval(() => {
      void run();
    }, intervalMs);
    const onFocus = () => {
      void run();
    };
    const onVisibility = () => {
      if (document.visibilityState === "visible") void run();
    };

    window.addEventListener("focus", onFocus);
    document.addEventListener("visibilitychange", onVisibility);
    return () => {
      disposed = true;
      window.clearInterval(timer);
      window.removeEventListener("focus", onFocus);
      document.removeEventListener("visibilitychange", onVisibility);
    };
  }, [intervalMs]);
}
