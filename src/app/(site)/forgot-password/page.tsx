import type { Metadata } from "next";
import { AuthShell } from "@/components/auth-shell";
import { ForgotPasswordForm } from "@/components/password-reset-form";
import { translate } from "@/lib/i18n";
import { getLocale } from "@/lib/locale";
import { isEmailDeliveryConfigured } from "@/lib/email";

export const dynamic = "force-dynamic";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: translate(locale, "forgotPasswordTitle"),
    robots: { index: false, follow: false },
  };
}

export default function ForgotPasswordPage() {
  return (
    <AuthShell>
      <ForgotPasswordForm emailAvailable={isEmailDeliveryConfigured()} />
    </AuthShell>
  );
}
