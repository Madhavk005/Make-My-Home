"use client";

import Link from "next/link";
import { UserRound } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { useLocale } from "./locale-provider";

export function AccountControls() {
  const { t } = useLocale();
  const { data: session, isPending } = authClient.useSession();

  if (isPending) {
    return (
      <span
        aria-hidden="true"
        className="grid h-11 w-11 place-items-center rounded-md"
      >
        <span className="h-7 w-7 animate-pulse rounded-full bg-white/20" />
      </span>
    );
  }

  const signedIn = Boolean(session);
  const label = signedIn ? session?.user.name?.trim() || t("account") : t("signIn");
  const initial = (session?.user.name?.trim()?.[0] || session?.user.email?.trim()?.[0] || "·").toUpperCase();

  return (
    <Link
      href={signedIn ? "/account" : "/sign-in"}
      aria-label={label}
      title={label}
      className="inline-flex min-h-10 min-w-10 items-center justify-center gap-2 rounded-md px-1.5 text-sm font-semibold text-white/90 transition-colors hover:bg-white/10 hover:text-white sm:justify-start sm:gap-2.5 sm:px-2"
    >
      {signedIn ? (
        <span
          aria-hidden="true"
          className="grid h-7 w-7 shrink-0 place-items-center rounded-full bg-white text-[11px] font-extrabold uppercase leading-none text-primary-deep"
        >
          {initial}
        </span>
      ) : (
        <UserRound className="h-4 w-4 shrink-0" aria-hidden="true" />
      )}
      <span className="hidden max-w-28 truncate whitespace-nowrap md:inline">{label}</span>
    </Link>
  );
}
