import type { Metadata } from "next";
import { headers } from "next/headers";
import { UserRound } from "lucide-react";
import { AccountPanel } from "@/components/account-panel";
import { Breadcrumbs } from "@/components/breadcrumbs";
import { loadAccountOverview } from "@/lib/account";
import { auth } from "@/lib/auth";
import { translate } from "@/lib/i18n";
import { getLocale } from "@/lib/locale";
import { isPublicSignUpEnabled } from "@/lib/platform-settings";
import { isEmailDeliveryConfigured, isEmailVerificationRequired } from "@/lib/email";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: translate(locale, "accountTitle"),
    description: translate(locale, "accountIntro"),
    robots: { index: false, follow: false },
  };
}

export default async function AccountPage() {
  const [locale, allowPublicSignUp, session] = await Promise.all([
    getLocale(),
    isPublicSignUpEnabled(),
    auth.api
      .getSession({ headers: await headers() })
      .catch(() => null),
  ]);

  const overview =
    session?.user?.emailVerified && session.user.email
      ? await loadAccountOverview({
          userId: session.user.id,
          email: session.user.email,
        }).catch(() => null)
      : null;

  return (
    <div>
      <section className="border-b border-line bg-sand/40">
        <div className="container">
          <Breadcrumbs items={[{ label: translate(locale, "account") }]} className="pt-2" />
          <div className="flex flex-wrap items-end justify-between gap-6 pb-9 pt-5 sm:pb-12 sm:pt-7">
            <div>
              <p className="type-eyebrow">{translate(locale, "account")}</p>
              <h1 className="type-h1 mt-3 max-w-[20ch] text-balance text-ink">
                {translate(locale, "accountTitle")}
              </h1>
              <p className="type-lead mt-3 max-w-xl text-pretty">
                {translate(locale, "accountIntro")}
              </p>
            </div>
            <span
              aria-hidden="true"
              className="hidden h-16 w-16 shrink-0 place-items-center rounded-full border border-line bg-surface text-primary-deep shadow-card sm:grid"
            >
              <UserRound className="h-8 w-8" />
            </span>
          </div>
        </div>
      </section>

      <div className="container section-sm">
        <AccountPanel
          allowPublicSignUp={
            allowPublicSignUp && (!isEmailVerificationRequired() || isEmailDeliveryConfigured())
          }
          overview={overview}
        />
      </div>
    </div>
  );
}
