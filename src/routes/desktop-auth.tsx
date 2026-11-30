import { createFileRoute, redirect } from "@tanstack/react-router";
import { useServerFn } from "@tanstack/react-start";
import { useState } from "react";

import { FlowLogo } from "@/components/flow/flow-logo";
import { Button } from "@/components/ui/button";
import { supabase } from "@/integrations/supabase/client";
import { getDesktopSignInToken } from "@/lib/flow.functions";

/**
 * Opened in the system browser by the desktop app. Handing over the session
 * takes a click on purpose, so no link can sign a desktop app in unprompted.
 */
export const Route = createFileRoute("/desktop-auth")({
  ssr: false,
  beforeLoad: async () => {
    const { data } = await supabase.auth.getSession();
    if (!data.session) throw redirect({ to: "/auth", search: { next: "/desktop-auth" } });
  },
  head: () => ({ meta: [{ title: "Sign in to Flow for Mac" }] }),
  component: DesktopAuthPage,
});

function DesktopAuthPage() {
  const getToken = useServerFn(getDesktopSignInToken);
  const [status, setStatus] = useState<"idle" | "working" | "done" | "failed">("idle");

  async function handOff() {
    setStatus("working");
    try {
      const { tokenHash } = await getToken();
      window.location.href = `flow-notepad://auth?token_hash=${encodeURIComponent(tokenHash)}`;
      setStatus("done");
    } catch {
      setStatus("failed");
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-6 py-16">
      <div className="w-full max-w-sm">
        <h1 className="sr-only">Sign in to Flow for Mac</h1>
        <FlowLogo className="h-10" />
        {status === "done" ? (
          <p className="mt-6 text-[15px] leading-relaxed text-muted-foreground">
            You're signed in on your Mac. You can close this tab.
          </p>
        ) : (
          <>
            <p className="mt-6 text-[15px] leading-relaxed text-muted-foreground">
              Finish signing in to the Flow app on this Mac.
            </p>
            <Button
              className="mt-6 w-full"
              onClick={() => void handOff()}
              disabled={status === "working"}
            >
              {status === "working" ? "Opening…" : "Open Flow"}
            </Button>
            {status === "failed" ? (
              <p className="mt-3 text-sm text-destructive" role="alert">
                Couldn't finish signing in. Try again.
              </p>
            ) : null}
          </>
        )}
      </div>
    </main>
  );
}
