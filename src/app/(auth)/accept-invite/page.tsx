"use client";

import { Suspense, useEffect, useState } from "react";
import { useRouter, useSearchParams } from "next/navigation";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import {
  Card,
  CardContent,
  CardDescription,
  CardHeader,
  CardTitle,
} from "@/components/ui/card";
import { MessageSquare, Loader2 } from "lucide-react";

/**
 * Landing page for a Supabase invite-email link (owner/staff invite,
 * M1-2). Handles both link formats Supabase can produce for this
 * redirect explicitly — PKCE `?code=` (exchangeCodeForSession) and
 * implicit `#access_token=&refresh_token=` (setSession) — rather than
 * relying on supabase-js's automatic hash detection, which only runs
 * once at client construction and can silently miss a hash that
 * appears via client-side navigation, or worse, leave whatever
 * session already existed in this browser (e.g. an admin testing
 * their own invite link) looking like a valid one. Every resolution
 * path's error is captured and shown — never falls through to "looks
 * like there's a session" without having actually established one
 * itself.
 *
 * The actual password + email-confirmation write happens server-side
 * (/api/auth/accept-invite) via the service-role Admin API, keyed off
 * the session's user id re-validated with Supabase — not the
 * session-bound `updateUser()` call this page used to make directly.
 */
export default function AcceptInvitePage() {
  return (
    <Suspense fallback={null}>
      <AcceptInviteForm />
    </Suspense>
  );
}

type SessionState =
  | { status: "checking" }
  | { status: "ready"; email: string | null }
  | { status: "invalid"; reason: string };

function parseHashParams(): URLSearchParams | null {
  if (typeof window === "undefined" || !window.location.hash) return null;
  return new URLSearchParams(window.location.hash.slice(1));
}

function AcceptInviteForm() {
  const router = useRouter();
  const searchParams = useSearchParams();
  const supabase = createClient();

  const [session, setSession] = useState<SessionState>({ status: "checking" });
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    (async () => {
      const hash = parseHashParams();

      // Supabase appends error/error_description to the hash instead of
      // establishing a session at all when the link itself is invalid,
      // expired, or already used — surface that directly rather than
      // falling through to "no session found".
      const hashError = hash?.get("error_description") ?? hash?.get("error");
      if (hashError) {
        setSession({ status: "invalid", reason: decodeURIComponent(hashError) });
        return;
      }

      const code = searchParams.get("code");
      if (code) {
        const { data, error } = await supabase.auth.exchangeCodeForSession(code);
        if (error) {
          setSession({ status: "invalid", reason: error.message });
          return;
        }
        setSession({ status: "ready", email: data.session?.user.email ?? null });
        return;
      }

      const accessToken = hash?.get("access_token");
      const refreshToken = hash?.get("refresh_token");
      if (accessToken && refreshToken) {
        const { data, error } = await supabase.auth.setSession({
          access_token: accessToken,
          refresh_token: refreshToken,
        });
        // Strip the tokens from the URL regardless of outcome — they're
        // single-use and shouldn't linger in browser history.
        window.history.replaceState(null, "", window.location.pathname);
        if (error) {
          setSession({ status: "invalid", reason: error.message });
          return;
        }
        setSession({ status: "ready", email: data.session?.user.email ?? null });
        return;
      }

      // Neither a code nor hash tokens — only valid if a session from
      // an earlier step on this exact page load still exists (e.g. a
      // refresh immediately after the above already consumed them).
      const { data, error } = await supabase.auth.getSession();
      if (error || !data.session) {
        setSession({
          status: "invalid",
          reason: "This invite link is invalid or has expired. Ask whoever invited you to send a new one.",
        });
        return;
      }
      setSession({ status: "ready", email: data.session.user.email ?? null });
    })();
    // Runs once on mount — the code/token exchange is a one-time step.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSetPassword = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);

    if (password !== confirmPassword) {
      setError("Passwords do not match");
      return;
    }
    if (password.length < 6) {
      setError("Password must be at least 6 characters");
      return;
    }

    setLoading(true);
    try {
      const res = await fetch("/api/auth/accept-invite", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ password }),
      });
      const resBody = await res.json().catch(() => ({}));
      if (!res.ok) {
        setError(resBody?.error ?? `Something went wrong (HTTP ${res.status}). Please try again.`);
        setLoading(false);
        return;
      }
      // Only reached once the server has confirmed the password (and
      // email) were actually set — never redirect on a guess.
      router.push("/dashboard");
    } catch {
      setError("Network error — please try again.");
      setLoading(false);
    }
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4">
      <Card className="w-full max-w-md border-slate-800 bg-slate-900">
        <CardHeader className="items-center text-center">
          <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10">
            <MessageSquare className="h-6 w-6 text-primary" />
          </div>
          <CardTitle className="text-xl text-white">
            {session.status === "checking" ? "Finding your invite…" : "Set your password"}
          </CardTitle>
          <CardDescription className="text-slate-400">
            {session.status === "checking"
              ? "One moment"
              : session.status === "ready" && session.email
                ? `Choose a password for ${session.email} to finish setting up your account.`
                : "Choose a password to finish setting up your account."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {session.status === "checking" ? (
            <div className="flex justify-center py-6">
              <Loader2 className="size-6 animate-spin text-slate-400" />
            </div>
          ) : session.status === "invalid" ? (
            <p className="text-sm text-red-400">{session.reason}</p>
          ) : (
            <form onSubmit={handleSetPassword} className="flex flex-col gap-4">
              {error && <p className="text-sm text-red-400">{error}</p>}
              <div className="flex flex-col gap-2">
                <Label htmlFor="password">Password</Label>
                <Input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                />
              </div>
              <div className="flex flex-col gap-2">
                <Label htmlFor="confirmPassword">Confirm password</Label>
                <Input
                  id="confirmPassword"
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                />
              </div>
              <Button type="submit" disabled={loading}>
                {loading ? "Saving…" : "Set password and continue"}
              </Button>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
