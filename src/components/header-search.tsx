"use client";

import { Search, X } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import { SearchBox } from "./search-box";
import { useLocale } from "./locale-provider";

/**
 * Navbar search: a compact icon that opens the full search field with live
 * suggestions. Keeps the header uncluttered on small screens while making the
 * catalogue searchable from every page.
 */
export function HeaderSearch() {
  const { t } = useLocale();
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;

    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") setOpen(false);
    };
    const onPointer = (event: PointerEvent) => {
      if (root.current && !root.current.contains(event.target as Node)) {
        setOpen(false);
      }
    };

    document.addEventListener("keydown", onKey);
    document.addEventListener("pointerdown", onPointer);
    const frame = requestAnimationFrame(() => focusSearchInput(root.current));

    return () => {
      cancelAnimationFrame(frame);
      document.removeEventListener("keydown", onKey);
      document.removeEventListener("pointerdown", onPointer);
    };
  }, [open]);

  return (
    <div ref={root} className="relative hidden sm:block">
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        aria-controls="header-search-panel"
        aria-label={open ? t("closeMenu") : t("searchLabel")}
        className="inline-flex min-h-11 min-w-11 items-center justify-center rounded-md text-white/90 transition-colors hover:bg-white/10 hover:text-white"
      >
        {open ? (
          <X className="h-5 w-5" aria-hidden="true" />
        ) : (
          <Search className="h-5 w-5" aria-hidden="true" />
        )}
      </button>

      {open ? (
        <div
          id="header-search-panel"
          className="absolute right-0 top-[calc(100%+0.65rem)] z-[60] w-[min(88vw,28rem)] rounded-lg border border-line bg-surface p-3 shadow-[var(--shadow-lift)]"
        >
          <SearchBox variant="header" />
        </div>
      ) : null}
    </div>
  );
}

function focusSearchInput(root: HTMLElement | null) {
  root?.querySelector<HTMLInputElement>('input[type="search"]')?.focus();
}
