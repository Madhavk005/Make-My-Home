import type { Metadata } from "next";
import { AuthForm } from "@/components/auth-form";
import { AuthShell } from "@/components/auth-shell";
import { translate } from "@/lib/i18n";
import { getLocale } from "@/lib/locale";
import { isPublicSignUpEnabled } from "@/lib/platform-settings";
import { isEmailDeliveryConfigured } from "@/lib/email";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: translate(locale, "signIn"),
    robots: { index: false, follow: false },
  };
}

export default async function SignInPage() {
  const [allowPublicSignUp, emailDeliveryAvailable] = await Promise.all([
    isPublicSignUpEnabled(),
    Promise.resolve(isEmailDeliveryConfigured()),
  ]);
  return (
    <AuthShell>
      <AuthForm
        mode="sign-in"
        allowPublicSignUp={allowPublicSignUp}
        emailDeliveryAvailable={emailDeliveryAvailable}
      />
    </AuthShell>
  );
}
