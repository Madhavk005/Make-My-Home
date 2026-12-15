"use client";

import Link from "next/link";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { authClient } from "@/lib/auth-client";
import type { AccountOverview } from "@/lib/account-types";
import { AccountDashboard } from "@/components/account-dashboard";

export function AccountPanel({
  allowPublicSignUp,
  overview,
}: {
  allowPublicSignUp: boolean;
  overview?: AccountOverview | null;
}) {
  const router = useRouter();
  const { data: session, isPending } = authClient.useSession();
  const [profileName, setProfileName] = useState<string | null>(null);
  const [savingProfile, setSavingProfile] = useState(false);
  const [profileMessage, setProfileMessage] = useState("");
  const [profileError, setProfileError] = useState("");
  const [signingOut, setSigningOut] = useState(false);
  const [signOutError, setSignOutError] = useState("");

  if (isPending) {
    return <p className="text-sm text-ink-soft">Loading your account...</p>;
  }

  if (!session) {
    return (
      <section className="rounded-xl border border-line bg-white p-6 shadow-sm sm:p-8">
        <h2 className="text-xl font-bold text-ink">Sign in to your account</h2>
        <p className="mt-2 text-base leading-relaxed text-ink-soft">
          Signing in is optional. You can still browse products and contact us on WhatsApp.
        </p>
        <div className="mt-5 flex flex-wrap gap-3">
          <Link href="/sign-in" className="btn-primary inline-flex min-h-12 items-center">
            Sign in
          </Link>
          {allowPublicSignUp ? (
            <Link href="/sign-up" className="btn-secondary inline-flex min-h-12 items-center">
              Create account
            </Link>
          ) : null}
          <Link href="/enquiry" className="btn-secondary inline-flex min-h-12 items-center">
            View enquiry list
          </Link>
        </div>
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
      setProfileError("Name must be between 2 and 120 characters.");
      return;
    }

    setSavingProfile(true);
    setProfileError("");
    setProfileMessage("");
    try {
      const result = await authClient.updateUser({ name });
      if (result.error) throw new Error(result.error.message || "Could not update your profile.");
      setProfileName(name);
      setProfileMessage("Profile updated.");
      router.refresh();
    } catch (caught) {
      setProfileError(caught instanceof Error ? caught.message : "Could not update your profile.");
    } finally {
      setSavingProfile(false);
    }
  }

  return (
    <>
    <section className="rounded-xl border border-line bg-white p-6 shadow-sm sm:p-8">
      <h2 className="text-xl font-bold text-ink">Your account</h2>
      <form onSubmit={saveProfile} className="mt-5 space-y-4">
        <div>
          <label htmlFor="account-profile-name" className="mb-1 block text-sm font-semibold text-ink">Name</label>
          <input
            id="account-profile-name"
            name="name"
            autoComplete="name"
            required
            minLength={2}
            maxLength={120}
            value={profileName ?? session.user.name ?? ""}
            onChange={(event) => setProfileName(event.target.value)}
            className="min-h-11 w-full rounded-lg border border-line px-3 text-sm text-ink"
          />
        </div>
        <div>
          <p className="text-sm text-ink-soft">
            {session.user.emailVerified ? "Verified account email" : "Email verification pending"}
          </p>
          <p className="font-semibold text-ink">{session.user.email}</p>
        </div>
        {profileError ? <p role="alert" className="text-sm text-danger">{profileError}</p> : null}
        {profileMessage ? <p role="status" className="text-sm text-success">{profileMessage}</p> : null}
        <button type="submit" disabled={savingProfile} className="btn-primary inline-flex min-h-11 items-center disabled:opacity-60">
          {savingProfile ? "Saving…" : "Save profile"}
        </button>
      </form>
      {signOutError ? (
        <p role="alert" className="mt-4 text-sm text-danger">{signOutError}</p>
      ) : null}
      <button
        type="button"
        onClick={handleSignOut}
        disabled={signingOut}
        className="btn-secondary mt-6 inline-flex min-h-12 items-center disabled:opacity-60"
      >
        {signingOut ? "Signing out…" : "Sign out"}
      </button>
    </section>
    <AccountDashboard overview={overview ?? null} />
    </>
  );
}