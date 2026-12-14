import type { Metadata } from "next";
import { AuthForm } from "@/components/auth-form";
import { translate } from "@/lib/i18n";
import { getLocale } from "@/lib/locale";
import { isPublicSignUpEnabled } from "@/lib/platform-settings";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: translate(locale, "signIn"),
    robots: { index: false, follow: false },
  };
}

export default async function SignInPage() {
  const allowPublicSignUp = await isPublicSignUpEnabled();
  return (
    <div className="flex justify-center px-4 py-12">
      <AuthForm mode="sign-in" allowPublicSignUp={allowPublicSignUp} />
    </div>
  );
}
