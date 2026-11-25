"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import {
  Eye,
  EyeOff,
  Mail,
  Lock,
  User,
  ChevronRight,
  Loader2,
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { pressStart2P } from "@/lib/fonts";
import { DuelArtwork } from "./duel-artwork";
import "./auth.css";

// ---------------------------------------------------------------------------
// IconInput — input with left icon + optional right toggle
// ---------------------------------------------------------------------------
interface IconInputProps extends React.ComponentProps<"input"> {
  icon: React.ReactNode;
  rightSlot?: React.ReactNode;
}

function IconInput({ icon: _icon, rightSlot, className, ...props }: IconInputProps) {
  void _icon;
  return (
    <div className="relative">
      {/* Input icons are omitted to match the open form design. */}
      <Input
        /* push text past icon + divider (~44 px) */
        className={[
          "pl-[2.75rem] font-mono text-sm",
          rightSlot ? "pr-10" : "",
          className ?? "",
        ].join(" ")}
        {...props}
      />
      {rightSlot && (
        <span className="absolute right-0 inset-y-0 flex items-center pr-2.5">
          {rightSlot}
        </span>
      )}
    </div>
  );
}

// ---------------------------------------------------------------------------
// Eye toggle button (show / hide password)
// ---------------------------------------------------------------------------
function EyeToggle({
  show,
  onToggle,
}: {
  show: boolean;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      onClick={onToggle}
      className="text-muted-foreground hover:text-foreground transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded p-0.5 cursor-pointer"
      aria-label={show ? "Hide password" : "Show password"}
    >
      {show ? (
        <EyeOff className="size-4" aria-hidden="true" />
      ) : (
        <Eye className="size-4" aria-hidden="true" />
      )}
    </button>
  );
}

// ---------------------------------------------------------------------------
// AuthCard
// ---------------------------------------------------------------------------
export function AuthCard() {
  const router = useRouter();
  const supabase = createClient();

  // Tab state: "login" or "signup"
  const [tab, setTab] = useState<string>("login");

  // Form input states
  const [loginEmail, setLoginEmail] = useState("");
  const [loginPassword, setLoginPassword] = useState("");
  const [showLoginPassword, setShowLoginPassword] = useState(false);

  const [signupUsername, setSignupUsername] = useState("");
  const [signupEmail, setSignupEmail] = useState("");
  const [signupPassword, setSignupPassword] = useState("");
  const [showSignupPassword, setShowSignupPassword] = useState(false);

  // Feedback states
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [infoMessage, setInfoMessage] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  // Switch tab and clear feedback messages
  const handleTabChange = (value: string) => {
    setTab(value);
    setErrorMessage(null);
    setInfoMessage(null);
  };

  const showSignUpSuccess = () => {
    setInfoMessage(
      "Account created! Please check your email to confirm your account before logging in."
    );
    setSignupUsername("");
    setSignupEmail("");
    setSignupPassword("");
  };

  const showAuthError = (error: unknown, isSignUp = false) => {
    const authError = error as { code?: unknown; message?: unknown } | null;
    const code = typeof authError?.code === "string" ? authError.code : undefined;
    const message = typeof authError?.message === "string"
      ? authError.message.toLowerCase()
      : "";
    console.error(code ?? "unknown_error");

    if (isSignUp && (
      code === "email_exists" || code === "user_already_exists" ||
      message.includes("already registered")
    )) {
      showSignUpSuccess();
    } else if (isSignUp && (
      message.includes("please use your vsu student email") ||
      message.includes("database error saving new user")
    )) {
      // Supabase Auth can hide a trigger refusal behind a generic database error.
      // Do not infer username availability or expose the private email allowlist.
      setErrorMessage("Please use your VSU student email.");
    } else if (isSignUp && (
      message.includes("profiles_username_key") ||
      message.includes("username is already taken") ||
      (message.includes("unique") && message.includes("username"))
    )) {
      setErrorMessage("Username is already taken. Please choose another username.");
    } else if (!isSignUp && (
      code === "invalid_credentials" || code === "email_not_confirmed" ||
      message.includes("invalid login credentials") || message.includes("email not confirmed")
    )) {
      setErrorMessage("Wrong email or password, or the email is not confirmed yet.");
    } else if (code === "weak_password") {
      setErrorMessage("Password must be at least 8 characters long.");
    } else if (code === "email_address_invalid") {
      setErrorMessage("Please enter a valid email address.");
    } else if (code === "over_request_rate_limit" || code === "over_email_send_rate_limit") {
      setErrorMessage("Too many attempts. Please try again later.");
    } else {
      setErrorMessage("Something went wrong. Please try again.");
    }
  };

  // Handle user login
  const handleLogin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);

    // Pre-flight: check for empty fields before hitting Supabase
    const emailEmpty = loginEmail.trim() === "";
    const passwordEmpty = loginPassword === "";
    if (emailEmpty && passwordEmpty) {
      setErrorMessage("Missing email and password.");
      return;
    }
    if (emailEmpty) {
      setErrorMessage("Missing email.");
      return;
    }
    if (passwordEmpty) {
      setErrorMessage("Missing password.");
      return;
    }

    setLoading(true);

    try {
      const { error } = await supabase.auth.signInWithPassword({
        email: loginEmail.trim(),
        password: loginPassword,
      });
      if (error) throw error;

      // Redirect to lobby after successful login
      router.push("/lobby");
      router.refresh();
    } catch (error) {
      showAuthError(error);
    } finally {
      setLoading(false);
    }
  };

  // Handle user registration
  const handleSignUp = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);

    const trimmedUsername = signupUsername.trim();
    const trimmedEmail = signupEmail.trim();
    const trimmedPassword = signupPassword.trim();

    // Pre-flight: check for empty fields before hitting Supabase
    const missingFields: string[] = [];
    if (!trimmedUsername) missingFields.push("username");
    if (!trimmedEmail) missingFields.push("email");
    if (!trimmedPassword) missingFields.push("password");

    if (missingFields.length === 3) {
      setErrorMessage("Please enter your username, email, and password.");
      return;
    }
    if (missingFields.length === 2) {
      setErrorMessage(`Missing ${missingFields[0]} and ${missingFields[1]}.`);
      return;
    }
    if (missingFields.length === 1) {
      setErrorMessage(`Missing ${missingFields[0]}.`);
      return;
    }

    if (!/^[A-Za-z0-9_]{3,20}$/.test(trimmedUsername)) {
      setErrorMessage("Username must be 3 to 20 characters: letters, numbers, underscore.");
      return;
    }

    if (signupPassword.length < 8) {
      setErrorMessage("Password must be at least 8 characters long.");
      return;
    }

    setLoading(true);

    try {
      // Sign up the user and include username in user metadata
      const { error } = await supabase.auth.signUp({
        email: trimmedEmail,
        password: signupPassword,
        options: {
          data: {
            username: trimmedUsername,
          },
        },
      });
      if (error) throw error;

      // Use the same feedback for new accounts and existing emails.
      showSignUpSuccess();
    } catch (error) {
      showAuthError(error, true);
    } finally {
      setLoading(false);
    }
  };

  const isLogin = tab === "login";

  return (
    /* ── outer wrapper: title + card stacked ───────────────────────────── */
    <main className="auth-page"><div className="auth-layout"><section className="auth-hero" aria-labelledby="arena-title"><p className={`auth-kicker ${pressStart2P.className}`}>THE ARENA AWAITS</p><h1 id="arena-title" className={pressStart2P.className}>READY TO<br />DUEL?</h1><p className="auth-tagline">Code fast. Think sharp. Claim victory.</p><DuelArtwork /></section><div className="auth-form">

      <h2 className={`auth-heading ${pressStart2P.className}`}>{isLogin ? "Welcome back" : "Join the arena"}</h2><p className="auth-intro">{isLogin ? "Log in to enter the arena." : "Create an account to enter the arena."}</p>
      {/* ── main card ─────────────────────────────────────────────────── */}
      <div className="auth-content">

        {/* ── tab bar ───────────────────────────────────────────────── */}
        <div className="auth-tabs">
          {(["login", "signup"] as const).map((t) => {
            const active = tab === t;
            return (
              <button
                key={t}
                type="button"
                onClick={() => handleTabChange(t)}
                disabled={loading}
                className={active ? "active" : ""}
              >
                {t === "login" ? "Log in" : "Sign up"}

              </button>
            );
          })}
        </div>

        {/* ── form inset panel ──────────────────────────────────────── */}
        <div className="auth-panel">

          {/* Error banner */}
          {errorMessage && (
            <div
              role="alert"
              className="rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2.5 font-mono text-xs sm:text-sm text-destructive"
            >
              {errorMessage}
            </div>
          )}

          {/* Info banner */}
          {infoMessage && (
            <div
              role="status"
              className="rounded-md border border-primary/30 bg-primary/10 px-3 py-2.5 font-mono text-xs sm:text-sm text-foreground"
            >
              {infoMessage}
            </div>
          )}

          {/* ── LOGIN FORM ──────────────────────────────────────────── */}
          {isLogin && (
            <form onSubmit={handleLogin} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <Label
                  htmlFor="login-email"
                  className="font-mono text-xs text-muted-foreground font-medium"
                >
                  Email
                </Label>
                <IconInput
                  id="login-email"
                  type="email"
                  placeholder="coder@example.com"
                  value={loginEmail}
                  onChange={(e) => { setLoginEmail(e.target.value); setErrorMessage(null); }}
                  autoComplete="email"
                  disabled={loading}
                  icon={<Mail />}
                />
              </div>

              <div className="space-y-1.5">
                <Label
                  htmlFor="login-password"
                  className="font-mono text-xs text-muted-foreground font-medium"
                >
                  Password
                </Label>
                <IconInput
                  id="login-password"
                  type={showLoginPassword ? "text" : "password"}
                  placeholder="••••••••"
                  value={loginPassword}
                  onChange={(e) => { setLoginPassword(e.target.value); setErrorMessage(null); }}
                  autoComplete="current-password"
                  disabled={loading}
                  icon={<Lock />}
                  rightSlot={
                    <EyeToggle
                      show={showLoginPassword}
                      onToggle={() => setShowLoginPassword((p) => !p)}
                    />
                  }
                />
              </div>

              {/* Submit */}
              <SubmitButton loading={loading} label="Log in" loadingLabel="Logging in…" />
            </form>
          )}

          {/* ── SIGN UP FORM ─────────────────────────────────────────── */}
          {!isLogin && (
            <form onSubmit={handleSignUp} className="space-y-4" noValidate>
              <div className="space-y-1.5">
                <Label
                  htmlFor="signup-username"
                  className="font-mono text-xs text-muted-foreground font-medium"
                >
                  Username
                </Label>
                <IconInput
                  id="signup-username"
                  type="text"
                  placeholder="code_warrior"
                  value={signupUsername}
                  onChange={(e) => { setSignupUsername(e.target.value); setErrorMessage(null); }}
                  autoComplete="username"
                  disabled={loading}
                  icon={<User />}
                />
              </div>

              <div className="space-y-1.5">
                <Label
                  htmlFor="signup-email"
                  className="font-mono text-xs text-muted-foreground font-medium"
                >
                  Email
                </Label>
                <IconInput
                  id="signup-email"
                  type="email"
                  placeholder="coder@example.com"
                  value={signupEmail}
                  onChange={(e) => { setSignupEmail(e.target.value); setErrorMessage(null); }}
                  autoComplete="email"
                  disabled={loading}
                  icon={<Mail />}
                />
              </div>

              <div className="space-y-1.5">
                <Label
                  htmlFor="signup-password"
                  className="font-mono text-xs text-muted-foreground font-medium"
                >
                  Password
                </Label>
                <IconInput
                  id="signup-password"
                  type={showSignupPassword ? "text" : "password"}
                  placeholder="At least 8 characters"
                  value={signupPassword}
                  onChange={(e) => { setSignupPassword(e.target.value); setErrorMessage(null); }}
                  autoComplete="new-password"
                  disabled={loading}
                  icon={<Lock />}
                  rightSlot={
                    <EyeToggle
                      show={showSignupPassword}
                      onToggle={() => setShowSignupPassword((p) => !p)}
                    />
                  }
                />
              </div>

              {/* Submit */}
              <SubmitButton loading={loading} label="Create account" loadingLabel="Creating account…" />
            </form>
          )}
        </div>

        {/* ── footer strip ──────────────────────────────────────────── */}
        <div className="auth-footer">
          <p className="font-mono text-xs text-muted-foreground text-center">
            {isLogin ? (
              <>
                New here?{" "}
                <button
                  type="button"
                  onClick={() => handleTabChange("signup")}
                  disabled={loading}
                  className="text-primary underline-offset-2 hover:underline transition-colors cursor-pointer disabled:pointer-events-none"
                >
                  Create an account
                </button>
              </>
            ) : (
              <>
                Already have an account?{" "}
                <button
                  type="button"
                  onClick={() => handleTabChange("login")}
                  disabled={loading}
                  className="text-primary underline-offset-2 hover:underline transition-colors cursor-pointer disabled:pointer-events-none"
                >
                  Log in
                </button>
              </>
            )}
          </p>
        </div>
      </div>
    </div></div></main>
  );
}

// ---------------------------------------------------------------------------
// Gradient submit button
// ---------------------------------------------------------------------------
function SubmitButton({
  loading,
  label,
  loadingLabel,
}: {
  loading: boolean;
  label: string;
  loadingLabel: string;
}) {
  return (
    <>
      <button
        type="submit"
        disabled={loading}
        aria-busy={loading}
        className={[
          "mt-1 w-full flex items-center justify-center gap-2",
          "rounded-lg border border-primary/40",
          "px-4 py-2.5",
          "font-mono text-sm font-medium",
          "text-primary-foreground",
          "transition-opacity duration-150",
          "disabled:opacity-60 disabled:cursor-not-allowed cursor-pointer",
          "focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring focus-visible:ring-offset-1",
        ].join(" ")}
      >
        <span>{loading ? loadingLabel : label}</span>
        {loading ? (
          <Loader2 className="size-4 shrink-0 motion-safe:animate-spin" aria-hidden="true" />
        ) : (
          <ChevronRight className="size-4" aria-hidden="true" />
        )}
      </button>
      <span className="sr-only" aria-live="polite" aria-atomic="true">
        {loading ? loadingLabel : ""}
      </span>
    </>
  );
}
