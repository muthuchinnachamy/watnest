"use client";

import { useEffect, useState } from "react";
import { useRouter } from "next/navigation";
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
import { CheckCircle, Loader2 } from "lucide-react";

/**
 * Lands here only via /auth/confirm?next=/reset-password after a
 * successful token_hash verification (supabase/email-templates/
 * reset-password.html's link, verified by /auth/confirm's
 * verifyOtp) — by the time this renders, updateUser({ password }) has
 * a real (recovery) session to act on, set server-side via cookies by
 * that route.
 *
 * Checks for that session up front (rather than only finding out via
 * a confusing 401 after the user fills the form) so a stale/expired
 * link, or a direct visit that skipped the callback entirely, shows
 * a clear error immediately.
 */
export default function ResetPasswordPage() {
  const router = useRouter();
  const supabase = createClient();

  const [checkingSession, setCheckingSession] = useState(true);
  const [hasSession, setHasSession] = useState(false);
  const [password, setPassword] = useState("");
  const [confirmPassword, setConfirmPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [success, setSuccess] = useState(false);

  useEffect(() => {
    (async () => {
      const { data, error } = await supabase.auth.getSession();
      setHasSession(!error && !!data.session);
      setCheckingSession(false);
    })();
    // Runs once on mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSubmit = async (e: React.FormEvent) => {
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
    const { error } = await supabase.auth.updateUser({ password });
    if (error) {
      setError(error.message);
      setLoading(false);
      return;
    }

    setSuccess(true);
    setLoading(false);
    setTimeout(() => router.push("/dashboard"), 1500);
  };

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4">
      <Card className="w-full max-w-md border-slate-800 bg-slate-900">
        <CardHeader className="items-center text-center">
          {success ? (
            <div className="mb-2 flex h-12 w-12 items-center justify-center rounded-xl bg-primary/10">
              <CheckCircle className="h-6 w-6 text-primary" />
            </div>
          ) : (
            // eslint-disable-next-line @next/next/no-img-element
            <img src="/watnest-logo.svg" alt="Watnest" className="mb-2 h-12 w-12 rounded-xl" />
          )}
          <CardTitle className="text-xl text-white">
            {checkingSession ? "Checking your link…" : success ? "Password updated" : "Set a new password"}
          </CardTitle>
          <CardDescription className="text-slate-400">
            {checkingSession
              ? "One moment"
              : success
                ? "Taking you to your dashboard…"
                : hasSession
                  ? "Choose a new password for your account."
                  : "This link is invalid or has expired. Request a new one from the sign-in page."}
          </CardDescription>
        </CardHeader>
        {checkingSession ? (
          <CardContent>
            <div className="flex justify-center py-6">
              <Loader2 className="size-6 animate-spin text-slate-400" />
            </div>
          </CardContent>
        ) : !hasSession ? null : !success && (
          <CardContent>
            <form onSubmit={handleSubmit} className="flex flex-col gap-4">
              {error && (
                <div className="rounded-lg border border-red-500/20 bg-red-500/10 px-4 py-3 text-sm text-red-400">
                  {error}
                </div>
              )}

              <div className="flex flex-col gap-2">
                <Label htmlFor="password" className="text-slate-300">
                  New password
                </Label>
                <Input
                  id="password"
                  type="password"
                  value={password}
                  onChange={(e) => setPassword(e.target.value)}
                  required
                  className="border-slate-700 bg-slate-800 text-white placeholder:text-slate-500 focus-visible:border-primary focus-visible:ring-primary/20"
                />
              </div>

              <div className="flex flex-col gap-2">
                <Label htmlFor="confirmPassword" className="text-slate-300">
                  Confirm password
                </Label>
                <Input
                  id="confirmPassword"
                  type="password"
                  value={confirmPassword}
                  onChange={(e) => setConfirmPassword(e.target.value)}
                  required
                  className="border-slate-700 bg-slate-800 text-white placeholder:text-slate-500 focus-visible:border-primary focus-visible:ring-primary/20"
                />
              </div>

              <Button
                type="submit"
                disabled={loading}
                className="mt-2 h-10 w-full bg-primary text-primary-foreground hover:bg-primary/90 disabled:opacity-50"
              >
                {loading ? "Saving…" : "Save new password"}
              </Button>
            </form>
          </CardContent>
        )}
      </Card>
    </div>
  );
}
