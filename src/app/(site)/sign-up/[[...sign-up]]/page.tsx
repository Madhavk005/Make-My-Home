import type { Metadata } from "next";
import Link from "next/link";
import { CircleAlert, LogIn } from "lucide-react";
import { AuthForm } from "@/components/auth-form";
import { AuthShell } from "@/components/auth-shell";
import { translate } from "@/lib/i18n";
import { getLocale } from "@/lib/locale";
import { isPublicSignUpEnabled } from "@/lib/platform-settings";
import { isEmailDeliveryConfigured, isEmailVerificationRequired } from "@/lib/email";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: translate(locale, "createAccount"),
    robots: { index: false, follow: false },
  };
}

export default async function SignUpPage() {
  const [allowPublicSignUp, emailDeliveryAvailable, locale] = await Promise.all([
    isPublicSignUpEnabled(),
    Promise.resolve(isEmailDeliveryConfigured()),
    getLocale(),
  ]);
  const hi = locale === "hi";

  if (!allowPublicSignUp) {
    return (
      <AuthShell>
        <span className="grid h-12 w-12 place-items-center rounded-full bg-accent-soft text-accent-dark">
          <CircleAlert className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 className="type-h2 mt-4 text-ink">
          {hi ? "पंजीकरण उपलब्ध नहीं" : "Registration unavailable"}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-soft">
          {hi
            ? "सेल्फ़-रजिस्ट्रेशन अभी बंद है। कृपया मौजूदा खाते से साइन इन करें।"
            : "Self-registration is currently disabled. Please sign in with an existing account."}
        </p>
        <Link href="/sign-in" className="btn btn-primary mt-6">
          <LogIn className="h-4 w-4" aria-hidden="true" />
          {hi ? "साइन इन" : "Sign in"}
        </Link>
      </AuthShell>
    );
  }

  if (isEmailVerificationRequired() && !emailDeliveryAvailable) {
    return (
      <AuthShell>
        <span className="grid h-12 w-12 place-items-center rounded-full bg-accent-soft text-accent-dark">
          <CircleAlert className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 className="type-h2 mt-4 text-ink">
          {hi ? "पंजीकरण उपलब्ध नहीं" : "Registration unavailable"}
        </h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-soft">
          {hi
            ? "ईमेल सत्यापन सेट नहीं है, इसलिए सेल्फ़-रजिस्ट्रेशन अभी उपलब्ध नहीं है। कृपया बाद में फिर कोशिश करें।"
            : "Account email verification is not configured, so self-registration is unavailable right now. Please try again later."}
        </p>
        <Link href="/sign-in" className="btn btn-primary mt-6">
          <LogIn className="h-4 w-4" aria-hidden="true" />
          {hi ? "साइन इन" : "Sign in"}
        </Link>
      </AuthShell>
    );
  }

  return (
    <AuthShell>
      <AuthForm
        mode="sign-up"
        allowPublicSignUp={allowPublicSignUp}
        emailDeliveryAvailable={emailDeliveryAvailable}
      />
    </AuthShell>
  );
}
