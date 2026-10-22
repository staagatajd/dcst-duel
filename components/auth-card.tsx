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
} from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { pressStart2P } from "@/lib/fonts";

// ---------------------------------------------------------------------------
// Small helper: left-side input adornment (icon + thin vertical divider)
// ---------------------------------------------------------------------------
function InputAdornment({ children }: { children: React.ReactNode }) {
  return (
    <span className="pointer-events-none absolute left-0 inset-y-0 flex items-center pl-3 pr-0">
      <span className="text-muted-foreground [&_svg]:size-[15px]">
        {children}
      </span>
      {/* thin vertical divider */}
      <span
        aria-hidden="true"
        className="ml-2.5 inline-block h-4 w-px bg-border opacity-60"
      />
    </span>
  );
}

// ---------------------------------------------------------------------------
// IconInput — input with left icon + optional right toggle
// ---------------------------------------------------------------------------
interface IconInputProps extends React.ComponentProps<"input"> {
  icon: React.ReactNode;
  rightSlot?: React.ReactNode;
}

function IconInput({ icon, rightSlot, className, ...props }: IconInputProps) {
  return (
    <div className="relative">
      <InputAdornment>{icon}</InputAdornment>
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

    const { error } = await supabase.auth.signInWithPassword({
      email: loginEmail.trim(),
      password: loginPassword,
    });

    if (error) {
      setLoading(false);
      // Display clear error for invalid credentials
      if (
        error.code === "invalid_credentials" ||
        error.message.toLowerCase().includes("invalid login credentials")
      ) {
        setErrorMessage(
          "Wrong password or email. Please check your credentials and try again."
        );
      } else if (
        error.code === "email_not_confirmed" ||
        error.message.toLowerCase().includes("email not confirmed")
      ) {
        setErrorMessage(
          "Please check your email and confirm your account before logging in."
        );
      } else {
        setErrorMessage(error.message);
      }
      return;
    }

    // Redirect to lobby after successful login
    router.push("/lobby");
    router.refresh();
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

    if (trimmedUsername.length < 3) {
      setErrorMessage("Username must be at least 3 characters long.");
      return;
    }

    if (signupPassword.length < 6) {
      setErrorMessage("Password must be at least 6 characters long.");
      return;
    }

    setLoading(true);

    // Sign up the user and include username in user metadata
    const { data, error } = await supabase.auth.signUp({
      email: signupEmail.trim(),
      password: signupPassword,
      options: {
        data: {
          username: trimmedUsername,
        },
      },
    });

    if (error) {
      setLoading(false);
      const lower = error.message.toLowerCase();

      // Detect duplicate username from trigger constraint or database error
      if (
        lower.includes("profiles_username_key") ||
        lower.includes("database error saving new user") ||
        (lower.includes("unique") && lower.includes("username"))
      ) {
        setErrorMessage(
          "Username is already taken. Please choose another username."
        );
      } else if (
        lower.includes("user already registered") ||
        lower.includes("already registered")
      ) {
        setErrorMessage(
          "An account with this email already exists. Please log in instead."
        );
      } else {
        setErrorMessage(error.message);
      }
      return;
    }

    setLoading(false);

    // If email confirmation is enabled, session will be null
    if (!data.session) {
      setInfoMessage(
        "Account created! Please check your email to confirm your account before logging in."
      );
      // Clear signup fields
      setSignupUsername("");
      setSignupEmail("");
      setSignupPassword("");
      return;
    }

    // If confirmation is off or auto-confirmed, redirect straight to lobby
    router.push("/lobby");
    router.refresh();
  };

  const isLogin = tab === "login";

  return (
    /* ── outer wrapper: title + card stacked ───────────────────────────── */
    <div className="flex flex-col items-center gap-6 w-full max-w-sm sm:max-w-md px-4">

      {/* ── DCST DUEL title — outside the card ────────────────────────── */}
      <div className="text-center select-none">
        <h1
          className={`${pressStart2P.className} uppercase tracking-tight text-xl sm:text-2xl leading-snug text-foreground`}
        >
          DCST Duel
        </h1>
        <p className="mt-2 font-mono font-normal text-xs sm:text-sm leading-relaxed text-muted-foreground whitespace-nowrap">
          Enter the arena. Prove your code in 1v1&nbsp;combat.
        </p>
      </div>

      {/* ── main card ─────────────────────────────────────────────────── */}
      <div className="w-full rounded-xl border border-border bg-card shadow-lg overflow-hidden">

        {/* ── tab bar ───────────────────────────────────────────────── */}
        <div className="flex border-b border-border">
          {(["login", "signup"] as const).map((t) => {
            const active = tab === t;
            return (
              <button
                key={t}
                type="button"
                onClick={() => handleTabChange(t)}
                disabled={loading}
                className={[
                  "relative flex-1 py-3.5 font-mono text-sm font-medium transition-colors duration-150 focus:outline-none focus-visible:ring-2 focus-visible:ring-ring cursor-pointer",
                  active
                    ? "text-foreground"
                    : "text-muted-foreground hover:text-foreground/80",
                ].join(" ")}
              >
                {t === "login" ? "Log in" : "Sign up"}

                {/* thin underline on active tab */}
                {active && (
                  <span
                    aria-hidden="true"
                    className="absolute inset-x-6 bottom-0 h-[2px] rounded-full bg-primary"
                  />
                )}

                {/* ONE soft glow — only on the active tab */}
                {active && (
                  <span
                    aria-hidden="true"
                    className="pointer-events-none absolute inset-0 rounded-none"
                    style={{
                      background:
                        "radial-gradient(ellipse 80% 60% at 50% 100%, color-mix(in oklch, var(--primary) 12%, transparent), transparent)",
                    }}
                  />
                )}
              </button>
            );
          })}
        </div>

        {/* ── form inset panel ──────────────────────────────────────── */}
        <div className="bg-muted/30 px-5 py-6 sm:px-7 sm:py-7 space-y-4">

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
              <SubmitButton loading={loading} label="Log in" loadingLabel="Signing in…" />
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
                  placeholder="At least 6 characters"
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
        <div className="border-t border-border px-5 py-3.5 sm:px-7 flex items-center justify-center">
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
    </div>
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
    <button
      type="submit"
      disabled={loading}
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
      style={{
        background:
          "linear-gradient(135deg, color-mix(in oklch, var(--primary) 80%, transparent) 0%, color-mix(in oklch, var(--primary) 60%, transparent) 100%)",
      }}
    >
      <span>{loading ? loadingLabel : label}</span>
      {!loading && <ChevronRight className="size-4" aria-hidden="true" />}
    </button>
  );
}
