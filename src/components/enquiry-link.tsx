"use client";

import Link from "next/link";
import { ClipboardList } from "lucide-react";
import { useEnquiry } from "./enquiry-provider";
import { useLocale } from "./locale-provider";

export function EnquiryLink({ className = "" }: { className?: string }) {
  const { totalQuantity, hydrated } = useEnquiry();
  const { t } = useLocale();

  return (
    <Link
      href="/enquiry"
      className={`inline-flex min-h-11 items-center gap-2 rounded-sm border border-white/30 bg-white/10 px-3 text-sm font-bold text-white transition-colors hover:border-white/30 hover:bg-white/15 hover:text-white ${className}`}
    >
      <ClipboardList className="h-4 w-4 text-white" aria-hidden="true" />
      <span className="hidden whitespace-nowrap md:inline">{t("enquiryList")}</span>
      {hydrated && totalQuantity > 0 ? (
        <span className="inline-flex min-w-5 items-center justify-center rounded-full bg-accent px-1.5 py-0.5 text-[11px] font-bold leading-none text-charcoal">
          {totalQuantity > 99 ? "99+" : totalQuantity}
        </span>
      ) : null}
    </Link>
  );
}
