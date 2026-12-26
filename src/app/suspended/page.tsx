"use client";

import { ShieldAlert } from "lucide-react";
import { createClient } from "@/lib/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader } from "@/components/ui/card";

/**
 * P0 admin/client management Part B: the full-screen blocker a
 * suspended/archived business's owner or staff is redirected to by
 * the dashboard shell (src/app/(dashboard)/dashboard-shell.tsx).
 * Deliberately outside the (dashboard) route group — no sidebar, no
 * header, nothing but this message, so there's no chrome implying any
 * part of the app still works. Inbound WhatsApp messages keep being
 * stored and STOP keeps working regardless (enforced server-side in
 * assertBusinessActive's callers) — this page only blocks the
 * logged-in dashboard, not the business's own number.
 */
export default function SuspendedPage() {
  async function handleSignOut() {
    const supabase = createClient();
    await supabase.auth.signOut();
    window.location.href = "/login";
  }

  return (
    <div className="flex min-h-screen items-center justify-center bg-slate-950 px-4">
      <Card className="w-full max-w-md border-slate-800 bg-slate-900">
        <CardHeader className="items-center text-center">
          <ShieldAlert className="mb-2 size-10 text-amber-400" />
        </CardHeader>
        <CardContent className="text-center">
          <p className="text-lg font-semibold text-white">Account suspended</p>
          <p className="mt-2 text-sm text-slate-400">
            This account has been suspended. Contact Home Button to reactivate it.
          </p>

          <div className="my-4 border-t border-slate-800" />

          <p className="text-lg font-semibold text-white">கணக்கு இடைநிறுத்தப்பட்டது</p>
          <p className="mt-2 text-sm text-slate-400">
            இந்தக் கணக்கு இடைநிறுத்தப்பட்டுள்ளது. மீண்டும் இயக்க Home Button-ஐ தொடர்பு கொள்ளவும்.
          </p>

          <Button
            onClick={handleSignOut}
            variant="outline"
            className="mt-6 border-slate-700 bg-transparent text-slate-300 hover:bg-slate-800"
          >
            Sign out
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
