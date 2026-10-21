"use client";

import { useState } from "react";
import { useRouter } from "next/navigation";
import { Eye, EyeOff } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import {
  Card,
  CardHeader,
  CardTitle,
  CardDescription,
  CardContent,
} from "@/components/ui/card";
import { Tabs, TabsList, TabsTrigger, TabsContent } from "@/components/ui/tabs";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Button } from "@/components/ui/button";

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
  const handleTabChange = (value: string | number | null) => {
    if (typeof value === "string") {
      setTab(value);
    }
    setErrorMessage(null);
    setInfoMessage(null);
  };

  // Handle user login
  const handleLogin = async (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    setErrorMessage(null);
    setInfoMessage(null);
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
        setErrorMessage("Wrong password or email. Please check your credentials and try again.");
      } else if (
        error.code === "email_not_confirmed" ||
        error.message.toLowerCase().includes("email not confirmed")
      ) {
        setErrorMessage("Please check your email and confirm your account before logging in.");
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
    if (!trimmedUsername) {
      setErrorMessage("Please provide a username.");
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
        setErrorMessage("Username is already taken. Please choose another username.");
      } else if (
        lower.includes("user already registered") ||
        lower.includes("already registered")
      ) {
        setErrorMessage("An account with this email already exists. Please log in instead.");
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

  return (
    <Card className="w-full max-w-md border-border bg-card shadow-xl">
      <CardHeader className="text-center space-y-2 pt-8 pb-6">
        {/* Title uses the project's Geist Mono (font-mono), tighter tracking */}
        <CardTitle className="font-mono font-extrabold uppercase tracking-[0.06em] text-[2.5rem] sm:text-[3.25rem] leading-none text-foreground select-none">
          DCST Duel
        </CardTitle>
        {/* Readable monospace subtitle with IBM Plex Mono Regular */}
        <CardDescription className="font-mono font-normal text-sm sm:text-base leading-relaxed text-muted-foreground">
          Enter the arena. Prove your code in 1v1 combat.
        </CardDescription>
      </CardHeader>

      <CardContent>
        {/* Error notification banner */}
        {errorMessage && (
          <div
            role="alert"
            className="mb-4 rounded-md border border-destructive/30 bg-destructive/10 p-3 font-mono text-xs sm:text-sm text-destructive"
          >
            {errorMessage}
          </div>
        )}

        {/* Email confirmation info message */}
        {infoMessage && (
          <div
            role="status"
            className="mb-4 rounded-md border border-primary/30 bg-primary/10 p-3 font-mono text-xs sm:text-sm text-foreground"
          >
            {infoMessage}
          </div>
        )}

        <Tabs value={tab} onValueChange={handleTabChange} className="w-full">
          <TabsList className="grid w-full grid-cols-2 mb-5">
            <TabsTrigger value="login" className="font-mono text-xs uppercase tracking-wider font-medium">
              Log In
            </TabsTrigger>
            <TabsTrigger value="signup" className="font-mono text-xs uppercase tracking-wider font-medium">
              Sign Up
            </TabsTrigger>
          </TabsList>

          {/* Log In Form */}
          <TabsContent value="login">
            <form onSubmit={handleLogin} className="space-y-4">
              <div className="space-y-1.5">
                <Label
                  htmlFor="login-email"
                  className="font-mono text-xs uppercase tracking-wider text-muted-foreground font-medium"
                >
                  Email
                </Label>
                <Input
                  id="login-email"
                  type="email"
                  placeholder="coder@example.com"
                  value={loginEmail}
                  onChange={(e) => setLoginEmail(e.target.value)}
                  required
                  autoComplete="email"
                  disabled={loading}
                  className="font-mono text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <Label
                  htmlFor="login-password"
                  className="font-mono text-xs uppercase tracking-wider text-muted-foreground font-medium"
                >
                  Password
                </Label>
                <div className="relative">
                  <Input
                    id="login-password"
                    type={showLoginPassword ? "text" : "password"}
                    placeholder="••••••••"
                    value={loginPassword}
                    onChange={(e) => setLoginPassword(e.target.value)}
                    required
                    autoComplete="current-password"
                    disabled={loading}
                    className="font-mono text-sm pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowLoginPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded p-0.5 cursor-pointer"
                    aria-label={showLoginPassword ? "Hide password" : "Show password"}
                  >
                    {showLoginPassword ? (
                      <EyeOff className="size-4" aria-hidden="true" />
                    ) : (
                      <Eye className="size-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <Button
                type="submit"
                className="w-full font-mono text-xs sm:text-sm uppercase tracking-wider font-semibold"
                disabled={loading}
              >
                {loading ? "Signing In..." : "Log In"}
              </Button>
            </form>
          </TabsContent>

          {/* Sign Up Form */}
          <TabsContent value="signup">
            <form onSubmit={handleSignUp} className="space-y-4">
              <div className="space-y-1.5">
                <Label
                  htmlFor="signup-username"
                  className="font-mono text-xs uppercase tracking-wider text-muted-foreground font-medium"
                >
                  Username
                </Label>
                <Input
                  id="signup-username"
                  type="text"
                  placeholder="code_warrior"
                  value={signupUsername}
                  onChange={(e) => setSignupUsername(e.target.value)}
                  required
                  autoComplete="username"
                  disabled={loading}
                  className="font-mono text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <Label
                  htmlFor="signup-email"
                  className="font-mono text-xs uppercase tracking-wider text-muted-foreground font-medium"
                >
                  Email
                </Label>
                <Input
                  id="signup-email"
                  type="email"
                  placeholder="coder@example.com"
                  value={signupEmail}
                  onChange={(e) => setSignupEmail(e.target.value)}
                  required
                  autoComplete="email"
                  disabled={loading}
                  className="font-mono text-sm"
                />
              </div>

              <div className="space-y-1.5">
                <Label
                  htmlFor="signup-password"
                  className="font-mono text-xs uppercase tracking-wider text-muted-foreground font-medium"
                >
                  Password
                </Label>
                <div className="relative">
                  <Input
                    id="signup-password"
                    type={showSignupPassword ? "text" : "password"}
                    placeholder="At least 6 characters"
                    value={signupPassword}
                    onChange={(e) => setSignupPassword(e.target.value)}
                    required
                    autoComplete="new-password"
                    disabled={loading}
                    className="font-mono text-sm pr-10"
                  />
                  <button
                    type="button"
                    onClick={() => setShowSignupPassword((prev) => !prev)}
                    className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-ring rounded p-0.5 cursor-pointer"
                    aria-label={showSignupPassword ? "Hide password" : "Show password"}
                  >
                    {showSignupPassword ? (
                      <EyeOff className="size-4" aria-hidden="true" />
                    ) : (
                      <Eye className="size-4" aria-hidden="true" />
                    )}
                  </button>
                </div>
              </div>

              <Button
                type="submit"
                className="w-full font-mono text-xs sm:text-sm uppercase tracking-wider font-semibold"
                disabled={loading}
              >
                {loading ? "Creating Account..." : "Sign Up"}
              </Button>
            </form>
          </TabsContent>
        </Tabs>
      </CardContent>
    </Card>
  );
}
