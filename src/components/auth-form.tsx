"use client";

import { useState, type FormEvent } from "react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import {
  CheckCircle2,
  CircleAlert,
  Eye,
  EyeOff,
  LogIn,
  MailCheck,
  UserPlus,
} from "lucide-react";
import { authClient } from "@/lib/auth-client";
import { useLocale } from "./locale-provider";

type AuthFormProps = {
  mode: "sign-in" | "sign-up";
  allowPublicSignUp: boolean;
  emailDeliveryAvailable: boolean;
};

export function AuthForm({ mode, allowPublicSignUp, emailDeliveryAvailable }: AuthFormProps) {
  const router = useRouter();
  const { locale } = useLocale();
  const hi = locale === "hi";
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState("");
  const [loading, setLoading] = useState(false);
  const [verificationSent, setVerificationSent] = useState(false);
  const [verificationMessage, setVerificationMessage] = useState("");

  const isSignUp = mode === "sign-up";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    setError("");
    setLoading(true);

    try {
      const result = isSignUp
        ? await authClient.signUp.email({
            name: name.trim(),
            email: email.trim(),
            password,
            callbackURL: "/account",
          })
        : await authClient.signIn.email({
            email: email.trim(),
            password,
            callbackURL: "/account",
          });

      if (result.error) {
        setError(result.error.message || "Authentication failed. Please try again.");
        return;
      }

      if (isSignUp) {
        if (result.data?.token) {
          router.push("/account");
          router.refresh();
          return;
        }
        setVerificationSent(true);
        return;
      }
      router.push("/account");
      router.refresh();
    } catch {
      setError("Something went wrong. Please try again.");
    } finally {
      setLoading(false);
    }
  }

  async function resendVerification() {
    setVerificationMessage("");
    try {
      const result = await authClient.sendVerificationEmail({
        email: email.trim(),
        callbackURL: "/account",
      });
      if (result.error) throw new Error(result.error.message);
      setVerificationMessage(
        hi
          ? "अगर इस पते को सत्यापन चाहिए, तो नया लिंक भेज दिया गया है।"
          : "If this address needs verification, a new link has been sent.",
      );
    } catch (caught) {
      setVerificationMessage(
        caught instanceof Error ? caught.message : "Could not send verification email.",
      );
    }
  }

  if (verificationSent) {
    return (
      <div className="w-full">
        <span className="grid h-12 w-12 place-items-center rounded-full bg-moss-soft text-whatsapp-dark">
          <MailCheck className="h-6 w-6" aria-hidden="true" />
        </span>
        <h1 className="type-h2 mt-4 text-ink">{hi ? "अपना ईमेल देखें" : "Check your email"}</h1>
        <p className="mt-2 text-sm leading-relaxed text-ink-soft">
          {hi ? "अपना खाता सक्रिय करने के लिए " : "Follow the verification link sent to "}
          <span className="font-semibold text-ink">{email.trim()}</span>
          {hi ? " पर भेजा गया सत्यापन लिंक खोलें।" : " to activate your account."}
        </p>
        {verificationMessage ? (
          <p role="status" className="mt-4 rounded-md bg-canvas px-3 py-2 text-sm text-ink-soft">
            {verificationMessage}
          </p>
        ) : null}
        <button
          type="button"
          onClick={resendVerification}
          disabled={!emailDeliveryAvailable || loading}
          className="btn btn-secondary mt-5"
        >
          {hi ? "सत्यापन ईमेल फिर भेजें" : "Resend verification email"}
        </button>
        <p className="mt-5 text-sm text-ink-soft">
          <Link href="/sign-in" className="font-semibold text-link underline underline-offset-4">
            {hi ? "साइन इन पर वापस जाएँ" : "Return to sign in"}
          </Link>
        </p>
      </div>
    );
  }

  return (
    <div className="w-full">
      <div className="flex items-center gap-3">
        <span className="grid h-11 w-11 shrink-0 place-items-center rounded-md bg-primary-soft text-primary-deep">
          {isSignUp ? (
            <UserPlus className="h-5 w-5" aria-hidden="true" />
          ) : (
            <LogIn className="h-5 w-5" aria-hidden="true" />
          )}
        </span>
        <div>
          <p className="text-[11px] font-bold uppercase tracking-[0.12em] text-ink-soft">
            {hi ? "ग्राहक खाता" : "Customer account"}
          </p>
          <h1 className="type-h2 text-ink">
            {isSignUp ? (hi ? "अपना खाता बनाएँ" : "Create your account") : hi ? "वापसी पर स्वागत है" : "Welcome back"}
          </h1>
        </div>
      </div>
      <p className="mt-3 text-sm leading-relaxed text-ink-soft">
        {isSignUp
          ? hi
            ? "अपनी Make My Home पूछताछ, कोटेशन और भुगतान एक जगह संभालने के लिए खाता बनाएँ।"
            : "Create an account to manage your Make My Home enquiries, quotations and payments."
          : hi
            ? "अपनी पूछताछ, कोटेशन और भुगतान देखने के लिए साइन इन करें।"
            : "Sign in to view your enquiries, quotations and payments."}
      </p>

      <form onSubmit={handleSubmit} className="mt-6 space-y-4">
        {isSignUp && (
          <div>
            <label htmlFor="name" className="label">
              {hi ? "पूरा नाम" : "Full name"}
            </label>
            <input
              id="name"
              name="name"
              autoComplete="name"
              required
              value={name}
              onChange={(event) => setName(event.target.value)}
              className="input"
            />
          </div>
        )}

        <div>
          <label htmlFor="email" className="label">
            {hi ? "ईमेल पता" : "Email address"}
          </label>
          <input
            id="email"
            name="email"
            type="email"
            autoComplete="email"
            required
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            className="input"
          />
        </div>

        <div>
          <div className="flex items-center justify-between gap-3">
            <label htmlFor="password" className="label">
              {hi ? "पासवर्ड" : "Password"}
            </label>
            {!isSignUp && emailDeliveryAvailable ? (
              <Link
                href="/forgot-password"
                className="mb-1.5 text-xs font-semibold text-link hover:underline"
              >
                {hi ? "पासवर्ड भूल गए?" : "Forgot password?"}
              </Link>
            ) : null}
          </div>
          <div className="relative">
            <input
              id="password"
              name="password"
              type={showPassword ? "text" : "password"}
              autoComplete={isSignUp ? "new-password" : "current-password"}
              minLength={8}
              required
              value={password}
              onChange={(event) => setPassword(event.target.value)}
              className="input pr-12"
            />
            <button
              type="button"
              onClick={() => setShowPassword((value) => !value)}
              aria-label={showPassword ? (hi ? "पासवर्ड छिपाएँ" : "Hide password") : hi ? "पासवर्ड दिखाएँ" : "Show password"}
              aria-pressed={showPassword}
              className="absolute inset-y-0 right-0 grid w-11 place-items-center text-ink-soft transition-colors hover:text-ink"
            >
              {showPassword ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>
          {isSignUp && (
            <p className="helper-text">{hi ? "कम से कम 8 अक्षर रखें।" : "Use at least 8 characters."}</p>
          )}
        </div>

        {error && (
          <p
            role="alert"
            className="flex items-start gap-2 rounded-md border border-danger/20 bg-danger-soft p-3 text-sm text-danger"
          >
            <CircleAlert className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" />
            {error}
          </p>
        )}

        <button
          type="submit"
          disabled={loading}
          className="btn btn-primary w-full"
        >
          {loading ? (
            hi ? (
              "कृपया रुकें…"
            ) : (
              "Please wait…"
            )
          ) : isSignUp ? (
            hi ? (
              "खाता बनाएँ"
            ) : (
              "Create account"
            )
          ) : hi ? (
            "साइन इन"
          ) : (
            "Sign in"
          )}
        </button>
      </form>

      {isSignUp ? (
        <p className="mt-4 text-center text-[11px] leading-relaxed text-ink-soft">
          {hi ? "खाता बनाकर आप हमारी " : "By creating an account you agree to our "}
          <Link href="/terms" className="font-semibold text-link hover:underline">
            {hi ? "शर्तें" : "Terms"}
          </Link>{" "}
          {hi ? "और " : "and "}
          <Link href="/privacy" className="font-semibold text-link hover:underline">
            {hi ? "गोपनीयता नीति" : "Privacy Policy"}
          </Link>
          {hi ? " से सहमत होते हैं।" : "."}
        </p>
      ) : null}

      <div className="mt-6 border-t border-line pt-4 text-center text-sm text-ink-soft">
        {isSignUp ? (hi ? "पहले से खाता है?" : "Already have an account?") : hi ? "Make My Home पर नए हैं?" : "New to Make My Home?"}{" "}
        {isSignUp || allowPublicSignUp ? (
          <Link
            href={isSignUp ? "/sign-in" : "/sign-up"}
            className="font-semibold text-link underline underline-offset-4"
          >
            {isSignUp ? (hi ? "साइन इन" : "Sign in") : hi ? "खाता बनाएँ" : "Create account"}
          </Link>
        ) : (
          <span>{hi ? "अभी नया खाता नहीं बन सकता।" : "New account registration is currently unavailable."}</span>
        )}
      </div>

      {!isSignUp && emailDeliveryAvailable && email.trim() ? (
        <div className="mt-3 text-center">
          <button
            type="button"
            onClick={resendVerification}
            className="text-xs font-semibold text-link hover:underline"
          >
            <CheckCircle2 className="mr-1 inline h-3.5 w-3.5" aria-hidden="true" />
            {hi ? "सत्यापन ईमेल फिर भेजें" : "Resend verification email"}
          </button>
        </div>
      ) : null}
      {verificationMessage ? (
        <p role="status" className="mt-3 text-center text-sm text-ink-soft">
          {verificationMessage}
        </p>
      ) : null}

      <p className="mt-6 text-center text-xs text-ink-soft">
        <Link href="/" className="font-semibold text-link hover:underline">
          {hi ? "बिना साइन इन किए खरीदारी देखें" : "Browse without signing in"}
        </Link>
      </p>
    </div>
  );
}
