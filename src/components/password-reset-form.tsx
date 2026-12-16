"use client";

import Link from "next/link";
import { useState, type FormEvent } from "react";
import { CheckCircle2, CircleAlert, Eye, EyeOff, KeyRound, MailCheck } from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { useLocale } from "./locale-provider";

function PasswordInput({
  id,
  label,
  value,
  onChange,
  show,
  onToggle,
  hi,
}: {
  id: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  show: boolean;
  onToggle: () => void;
  hi: boolean;
}) {
  return (
    <div>
      <label htmlFor={id} className="label">
        {label}
      </label>
      <div className="relative">
        <input
          id={id}
          type={show ? "text" : "password"}
          autoComplete="new-password"
          minLength={8}
          required
          value={value}
          onChange={(event) => onChange(event.target.value)}
          className="input pr-12"
        />
        <button
          type="button"
          onClick={onToggle}
          aria-label={
            show ? (hi ? "पासवर्ड छिपाएँ" : "Hide password") : hi ? "पासवर्ड दिखाएँ" : "Show password"
          }
          aria-pressed={show}
          className="absolute inset-y-0 right-0 grid w-11 place-items-center text-ink-soft transition-colors hover:text-ink"
        >
          {show ? (
            <EyeOff className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Eye className="h-4 w-4" aria-hidden="true" />
          )}
        </button>
      </div>
    </div>
  );
}

export function ForgotPasswordForm({ emailAvailable }: { emailAvailable: boolean }) {
  const { locale } = useLocale();
  const hi = locale === "hi";
  const [email, setEmail] = useState("");
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setBusy(true);
    setError("");
    try {
      const result = await authClient.requestPasswordReset({
        email: email.trim(),
        redirectTo: `${window.location.origin}/reset-password`,
      });
      if (result.error) throw new Error(result.error.message);
      setSent(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not request a password reset.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="w-full">
      <span className="grid h-12 w-12 place-items-center rounded-full bg-primary-soft text-primary-deep">
        <KeyRound className="h-6 w-6" aria-hidden="true" />
      </span>
      <h1 className="type-h2 mt-4 text-ink">
        {hi ? "पासवर्ड रीसेट करें" : "Reset your password"}
      </h1>
      <p className="mt-2 text-sm leading-relaxed text-ink-soft">
        {hi
          ? "अपने खाते से जुड़ा ईमेल दर्ज करें, हम रीसेट लिंक भेज देंगे।"
          : "Enter the email linked to your account and we will send a reset link."}
      </p>

      {sent ? (
        <div className="mt-5 flex items-start gap-2 rounded-md border border-whatsapp/30 bg-moss-soft p-3 text-sm text-whatsapp-dark">
          <MailCheck className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          <p role="status">
            {hi
              ? "अगर इस पते का खाता है, तो रीसेट लिंक भेज दिया गया है।"
              : "If an account exists for this address, a reset link has been sent."}
          </p>
        </div>
      ) : emailAvailable ? (
        <form onSubmit={submit} className="mt-6 space-y-4">
          <div>
            <label htmlFor="reset-email" className="label">
              {hi ? "ईमेल पता" : "Email address"}
            </label>
            <input
              id="reset-email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(event) => setEmail(event.target.value)}
              className="input"
            />
          </div>
          {error ? (
            <p
              role="alert"
              className="flex items-start gap-2 rounded-md border border-danger/20 bg-danger-soft p-3 text-sm text-danger"
            >
              <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
              {error}
            </p>
          ) : null}
          <button type="submit" disabled={busy} className="btn btn-primary w-full">
            {busy ? (hi ? "भेजा जा रहा है…" : "Sending…") : hi ? "रीसेट लिंक भेजें" : "Send reset link"}
          </button>
        </form>
      ) : (
        <p className="mt-4 rounded-md border border-line bg-canvas p-3 text-sm leading-relaxed text-ink-soft">
          {hi
            ? "पासवर्ड रीसेट ईमेल सेट नहीं है। मदद के लिए कृपया दुकान से संपर्क करें।"
            : "Password reset email is not configured. Please contact the shop for help."}
        </p>
      )}

      <p className="mt-6 border-t border-line pt-4 text-sm text-ink-soft">
        <Link href="/sign-in" className="font-semibold text-link underline underline-offset-4">
          {hi ? "साइन इन पर वापस जाएँ" : "Back to sign in"}
        </Link>
      </p>
    </div>
  );
}

export function ResetPasswordForm({ token, invalid }: { token: string | null; invalid: boolean }) {
  const { locale } = useLocale();
  const hi = locale === "hi";
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [showConfirm, setShowConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [complete, setComplete] = useState(false);
  const invalidMessage = hi
    ? "यह रीसेट लिंक अमान्य या समाप्त हो चुका है। नया लिंक मँगाएँ।"
    : "This reset link is invalid or expired. Request a new one.";
  const [error, setError] = useState(invalid || !token ? invalidMessage : "");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    if (!token) {
      setError(invalidMessage);
      return;
    }
    if (password !== confirmPassword) {
      setError(hi ? "पासवर्ड मेल नहीं खाते।" : "Passwords do not match.");
      return;
    }
    setBusy(true);
    try {
      const result = await authClient.resetPassword({ newPassword: password, token });
      if (result.error) throw new Error(result.error.message);
      setComplete(true);
    } catch (caught) {
      setError(caught instanceof Error ? caught.message : "Could not reset password.");
    } finally {
      setBusy(false);
    }
  }

  if (complete) {
    return (
      <div className="w-full">
        <span className="grid h-12 w-12 place-items-center rounded-full bg-moss-soft text-whatsapp-dark">
          <CheckCircle2 className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 className="type-h2 mt-4 text-ink">{hi ? "पासवर्ड बदल गया" : "Password updated"}</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-soft">
          {hi ? "आगे बढ़ने के लिए नए पासवर्ड से साइन इन करें।" : "Sign in with your new password to continue."}
        </p>
        <Link href="/sign-in" className="btn btn-primary mt-5 w-full">
          {hi ? "साइन इन" : "Sign in"}
        </Link>
      </div>
    );
  }

  return (
    <div className="w-full">
      <span className="grid h-12 w-12 place-items-center rounded-full bg-primary-soft text-primary-deep">
        <KeyRound className="h-6 w-6" aria-hidden="true" />
      </span>
      <h1 className="type-h2 mt-4 text-ink">{hi ? "नया पासवर्ड चुनें" : "Choose a new password"}</h1>
      <p className="mt-2 text-sm leading-relaxed text-ink-soft">
        {hi
          ? "कम से कम 8 अक्षर रखें। दूसरे डिवाइस से आप साइन आउट हो जाएँगे।"
          : "Use at least 8 characters. You will be signed out on other devices."}
      </p>

      {error ? (
        <p
          role="alert"
          className="mt-4 flex items-start gap-2 rounded-md border border-danger/20 bg-danger-soft p-3 text-sm text-danger"
        >
          <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
          {error}
        </p>
      ) : null}

      <form onSubmit={submit} className="mt-6 space-y-4">
        <PasswordInput
          id="new-password"
          label={hi ? "नया पासवर्ड" : "New password"}
          value={password}
          onChange={setPassword}
          show={showPassword}
          onToggle={() => setShowPassword((value) => !value)}
          hi={hi}
        />
        <PasswordInput
          id="confirm-password"
          label={hi ? "नया पासवर्ड दोबारा" : "Confirm new password"}
          value={confirmPassword}
          onChange={setConfirmPassword}
          show={showConfirm}
          onToggle={() => setShowConfirm((value) => !value)}
          hi={hi}
        />
        <button type="submit" disabled={busy || !token} className="btn btn-primary w-full">
          {busy ? (hi ? "अपडेट हो रहा है…" : "Updating…") : hi ? "पासवर्ड अपडेट करें" : "Update password"}
        </button>
      </form>

      <p className="mt-6 border-t border-line pt-4 text-sm text-ink-soft">
        <Link href="/forgot-password" className="font-semibold text-link underline underline-offset-4">
          {hi ? "नया रीसेट लिंक मँगाएँ" : "Request a new reset link"}
        </Link>
      </p>
    </div>
  );
}
