"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  ClipboardList,
  Loader2,
  LogOut,
  MailCheck,
  MailWarning,
  Save,
  ShieldCheck,
  UserRound,
} from "lucide-react";
import { authClient } from "@/lib/auth-client";
import type { AccountOverview } from "@/lib/account-types";
import { AccountDashboard } from "@/components/account-dashboard";
import { useLocale } from "./locale-provider";

export function AccountPanel({
  allowPublicSignUp,
  overview,
}: {
  allowPublicSignUp: boolean;
  overview?: AccountOverview | null;
}) {
  const router = useRouter();
  const { t, locale } = useLocale();
  const hi = locale === "hi";
  const { data: session, isPending } = authClient.useSession();
  const [profileName, setProfileName] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMessage, setProfileMessage] = useState("");
  const [profileError, setProfileError] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");

  if (isPending) {
    return (
      <div className="flex items-center justify-center gap-2 rounded-lg border border-line bg-surface px-6 py-12 text-sm text-ink-soft">
        <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
        {hi ? "खाता लोड हो रहा है…" : "Loading your account…"}
      </div>
    );
  }

  if (!session) {
    return (
      <section className="surface mx-auto max-w-xl p-6 text-center sm:p-8">
        <span className="mx-auto grid h-14 w-14 place-items-center rounded-full bg-primary-soft text-primary-deep">
          <UserRound className="h-7 w-7" aria-hidden="true" />
        </span>
        <h2 className="type-h2 mt-4 text-ink">
          {hi ? "अपने खाते में साइन इन करें" : "Sign in to your account"}
        </h2>
        <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-ink-soft">
          {hi
            ? "साइन इन करना ज़रूरी नहीं है — आप सामान देख सकते हैं और WhatsApp पर पूछ सकते हैं। खाते से अपनी पूछताछ, कोटेशन और भुगतान एक जगह देखें।"
            : "Signing in is optional. You can still browse products and enquire on WhatsApp. An account keeps your enquiries, quotations and payments in one place."}
        </p>
        <div className="mt-6 flex flex-col justify-center gap-3 sm:flex-row">
          <Link href="/sign-in" className="btn btn-primary">
            {t("signIn")}
          </Link>
          {allowPublicSignUp ? (
            <Link href="/sign-up" className="btn btn-secondary">
              {hi ? "खाता बनाएँ" : "Create account"}
            </Link>
          ) : null}
          <Link href="/enquiry" className="btn btn-ghost">
            <ClipboardList className="h-4 w-4" aria-hidden="true" />
            {hi ? "सामान सूची देखें" : "View enquiry list"}
          </Link>
        </div>
        <p className="mt-5 inline-flex items-center gap-1.5 text-xs text-ink-soft">
          <ShieldCheck className="h-4 w-4 text-whatsapp" aria-hidden="true" />
          {hi
            ? "आपकी जानकारी सुरक्षित रहती है और कभी सार्वजनिक नहीं होती।"
            : "Your details stay private and are never shown publicly."}
        </p>
      </section>
    );
  }

  async function handleSignOut() {
    setSigningOut(true);
    setSignOutError("");
    try {
      const result = await authClient.signOut();
      if (result.error) {
        setSignOutError(result.error.message || "Could not sign out. Please try again.");
        return;
      }
      router.replace("/");
      router.refresh();
    } catch {
      setSignOutError("Could not sign out. Please try again.");
    } finally {
      setSigningOut(false);
    }
  }

  async function saveProfile(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const name = (profileName ?? session?.user.name ?? "").trim();
    if (name.length < 2 || name.length > 120) {
      setProfileError(hi ? "नाम 2 से 120 अक्षरों के बीच होना चाहिए।" : "Name must be between 2 and 120 characters.");
      return;
    }

    setSavingProfile(true);
    setProfileError("");
    setProfileMessage("");
    try {
      const result = await authClient.updateUser({ name });
      if (result.error) throw new Error(result.error.message || "Could not update your profile.");
      setProfileName(name);
      setProfileMessage(hi ? "प्रोफ़ाइल अपडेट हो गई।" : "Profile updated.");
      router.refresh();
    } catch (caught) {
      setProfileError(caught instanceof Error ? caught.message : "Could not update your profile.");
    } finally {
      setSavingProfile(false);
    }
  }

  const displayName = (profileName ?? session.user.name ?? "").trim() || session.user.email;
  const initial = (displayName.trim()[0] || "·").toUpperCase();
  const verified = Boolean(session.user.emailVerified);

  return (
    <>
      <section className="surface overflow-hidden">
        <div className="flex flex-wrap items-center gap-4 border-b border-line bg-canvas px-5 py-5 sm:px-6">
          <span
            aria-hidden="true"
            className="grid h-12 w-12 shrink-0 place-items-center rounded-full bg-primary text-lg font-extrabold uppercase text-white"
          >
            {initial}
          </span>
          <div className="min-w-0 flex-1">
            <h2 className="type-h3 truncate text-ink">{displayName}</h2>
            <p className="truncate text-sm text-ink-soft">{session.user.email}</p>
          </div>
          <span className={`badge ${verified ? "badge-whatsapp" : "badge-accent"}`}>
            {verified ? (
              <MailCheck className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <MailWarning className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {verified
              ? hi
                ? "सत्यापित"
                : "Verified"
              : hi
                ? "सत्यापन बाकी"
                : "Verification pending"}
          </span>
        </div>

        <div className="p-5 sm:p-6">
          <form onSubmit={saveProfile} className="grid gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
            <div>
              <label htmlFor="account-profile-name" className="label">
                {hi ? "आपका नाम" : "Your name"}
              </label>
              <input
                id="account-profile-name"
                name="name"
                autoComplete="name"
                required
                minLength={2}
                maxLength={120}
                value={profileName ?? session.user.name ?? ""}
                onChange={(event) => setProfileName(event.target.value)}
                className="input"
              />
            </div>
            <button
              type="submit"
              disabled={savingProfile}
              className="btn btn-primary w-full sm:w-auto"
            >
              <Save className="h-4 w-4" aria-hidden="true" />
              {savingProfile ? (hi ? "सहेजा जा रहा है…" : "Saving…") : hi ? "प्रोफ़ाइल सहेजें" : "Save profile"}
            </button>
          </form>

          {profileError ? (
            <p role="alert" className="mt-3 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
              {profileError}
            </p>
          ) : null}
          {profileMessage ? (
            <p role="status" className="mt-3 rounded-md bg-moss-soft px-3 py-2 text-sm text-whatsapp-dark">
              {profileMessage}
            </p>
          ) : null}
          {signOutError ? (
            <p role="alert" className="mt-3 rounded-md bg-danger-soft px-3 py-2 text-sm text-danger">
              {signOutError}
            </p>
          ) : null}

          <div className="mt-6 flex flex-wrap items-center justify-between gap-3 border-t border-line pt-4">
            <p className="text-xs leading-relaxed text-ink-soft">
              {hi
                ? "ईमेल बदलना है या मदद चाहिए? संपर्क पेज से हमसे बात करें।"
                : "Need to change your email or need help? Reach us from the contact page."}
            </p>
            <button
              type="button"
              onClick={handleSignOut}
              disabled={signingOut}
              className="btn btn-secondary btn-sm"
            >
              <LogOut className="h-4 w-4" aria-hidden="true" />
              {signingOut ? (hi ? "साइन आउट हो रहा है…" : "Signing out…") : hi ? "साइन आउट" : "Sign out"}
            </button>
          </div>
        </div>
      </section>

      <AccountDashboard overview={overview ?? null} />
    </>
  );
}
