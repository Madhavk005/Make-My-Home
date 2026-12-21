"use client";

import { useLocale } from "./locale-provider";

export function LanguageSwitch({
  className = "",
  tone = "light",
  compact = false,
}: {
  className?: string;
  tone?: "light" | "dark";
  /** Short “हिं / EN” toggle for the navbar. The drawer keeps the full labels. */
  compact?: boolean;
}) {
  const { locale, setLocale, t, pending } = useLocale();
  const dark = tone === "dark";
  const buttonClass = compact
    ? "min-h-8 rounded-full px-2.5 text-[11px] font-bold"
    : "min-h-8 rounded-full px-3 text-[11px] font-bold";

  return (
    <div
      role="group"
      aria-label={t("language")}
      className={`inline-flex items-center rounded-full border ${
        dark ? "border-surface/25 bg-surface/10" : "border-line bg-surface"
      } ${className}`}
    >
      <button
        type="button"
        onClick={() => setLocale("hi")}
        aria-pressed={locale === "hi"}
        aria-label="हिंदी"
        disabled={pending}
        className={`${buttonClass} transition-colors ${
          locale === "hi"
            ? dark
              ? "bg-surface text-primary-deep"
              : "bg-primary text-white"
            : dark
              ? "text-surface/70 hover:text-surface"
              : "text-ink-soft hover:text-ink"
        } disabled:opacity-70`}
      >
        {compact ? "हिं" : "हिंदी"}
      </button>
      <button
        type="button"
        onClick={() => setLocale("en")}
        aria-pressed={locale === "en"}
        aria-label="English"
        disabled={pending}
        className={`${buttonClass} transition-colors ${
          locale === "en"
            ? dark
              ? "bg-surface text-primary-deep"
              : "bg-primary text-white"
            : dark
              ? "text-surface/70 hover:text-surface"
              : "text-ink-soft hover:text-ink"
        } disabled:opacity-70`}
      >
        EN
      </button>
    </div>
  );
}
