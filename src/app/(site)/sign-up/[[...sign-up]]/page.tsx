import type { Metadata } from "next";
import Link from "next/link";
import { AuthForm } from "@/components/auth-form";
import { translate } from "@/lib/i18n";
import { getLocale } from "@/lib/locale";
import { isPublicSignUpEnabled } from "@/lib/platform-settings";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: translate(locale, "createAccount"),
    robots: { index: false, follow: false },
  };
}

export default async function SignUpPage() {
  const allowPublicSignUp = await isPublicSignUpEnabled();

  if (!allowPublicSignUp) {
    return (
      <div className="flex justify-center px-4 py-12">
        <section className="w-full max-w-md rounded-xl border border-line bg-white p-6 shadow-sm sm:p-8">
          <h1 className="text-2xl font-bold tracking-tight text-ink">
            Registration unavailable
          </h1>
          <p className="mt-2 text-sm leading-relaxed text-ink-soft">
            Public self-registration is currently disabled. Please sign in with an existing
            account or contact Make My Home for access.
          </p>
          <div className="mt-6 flex flex-wrap gap-3">
            <Link href="/sign-in" className="btn-primary inline-flex min-h-11 items-center">
              Sign in
            </Link>
            <Link href="/contact" className="btn-secondary inline-flex min-h-11 items-center">
              Contact us
            </Link>
          </div>
        </section>
      </div>
    );
  }

  return (
    <div className="flex justify-center px-4 py-12">
      <AuthForm mode="sign-up" allowPublicSignUp={allowPublicSignUp} />
    </div>
  );
}
