import { FlowLogo } from "@/components/flow/flow-logo";
import { createFileRoute, useNavigate, useRouter } from "@tanstack/react-router";
import { useEffect, useState } from "react";
import { supabase } from "@/integrations/supabase/client";
import { lovable } from "@/integrations/lovable/index";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { toast } from "sonner";
import { getDesktop, rememberPostAuthPath, safePostAuthPath } from "@/lib/desktop";

export const Route = createFileRoute("/auth")({
  // Auth state is client-only; rendering this on the server hydrates mismatched.
  ssr: false,
  validateSearch: (search: Record<string, unknown>): { next?: "/capture" | "/desktop-auth" } => {
    const next = safePostAuthPath(search["next"]);
    return next === "/" ? {} : { next };
  },
  head: () => ({
    meta: [
      { title: "Sign in to Flow — your continuous thought stream" },
      {
        name: "description",
        content:
          "Sign in to Flow to keep one permanent conversation with yourself, where every thought is saved and quietly organized.",
      },
      { property: "og:title", content: "Sign in to Flow" },
      {
        property: "og:description",
        content: "One permanent conversation for every thought you send.",
      },
      { property: "og:type", content: "website" },
      { name: "twitter:card", content: "summary_large_image" },
    ],
  }),
  component: AuthPage,
});

function AuthPage() {
  const navigate = useNavigate();
  const router = useRouter();
  const [mode, setMode] = useState<"signin" | "signup">("signin");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [busy, setBusy] = useState(false);
  const [waitingForBrowser, setWaitingForBrowser] = useState(false);
  const next = safePostAuthPath(Route.useSearch().next);

  useEffect(() => {
    // The desktop app arrives here with a one-time token after a browser sign-in.
    const tokenHash = new URLSearchParams(window.location.hash.slice(1)).get("desktop_token");
    if (tokenHash) {
      window.history.replaceState(null, "", window.location.pathname + window.location.search);
      setBusy(true);
      void supabase.auth
        .verifyOtp({ token_hash: tokenHash, type: "magiclink" })
        .then(async ({ error }) => {
          if (error) {
            setBusy(false);
            toast.error("That sign-in link didn't work. Try again.");
            return;
          }
          await router.invalidate();
          navigate({ to: next });
        });
      return;
    }
    supabase.auth.getSession().then(({ data }) => {
      if (data.session) navigate({ to: next });
    });
  }, [navigate, next, router]);

  async function handleSubmit(event: React.FormEvent) {
    event.preventDefault();
    setBusy(true);
    try {
      if (mode === "signup") {
        const { data, error } = await supabase.auth.signUp({
          email,
          password,
          options: { emailRedirectTo: `${window.location.origin}/` },
        });
        if (error) throw error;
        if (!data.session) {
          toast.success("Check your email to confirm your account, then sign in.");
          setMode("signin");
          return;
        }
      } else {
        const { error } = await supabase.auth.signInWithPassword({ email, password });
        if (error) throw error;
      }
      await router.invalidate();
      navigate({ to: next });
    } catch (error) {
      toast.error(error instanceof Error ? error.message : "Something went wrong");
    } finally {
      setBusy(false);
    }
  }


  async function handleGoogle() {
    // Google refuses embedded windows, so the desktop app signs in via the browser.
    const desktop = getDesktop();
    if (desktop) {
      desktop.openBrowserSignIn();
      setWaitingForBrowser(true);
      return;
    }
    setBusy(true);
    rememberPostAuthPath(next);

    // Self-hosted: Supabase's own Google provider. Supabase redirects back with
    // the session in the URL, which the client picks up on load.
    if (import.meta.env["VITE_AUTH_PROVIDER"] === "supabase") {
      const { error } = await supabase.auth.signInWithOAuth({
        provider: "google",
        options: { redirectTo: window.location.origin },
      });
      if (error) {
        setBusy(false);
        toast.error("Google sign-in failed. Try again.");
      }
      return;
    }

    const result = await lovable.auth.signInWithOAuth("google", {
      redirect_uri: window.location.origin,
    });
    if (result.error) {
      setBusy(false);
      toast.error("Google sign-in failed. Try again.");
      return;
    }
    if (result.redirected) return;
    rememberPostAuthPath("/");
    navigate({ to: next });
  }

  return (
    <main className="flex min-h-screen items-center justify-center px-6 py-16">
      <div className="w-full max-w-sm">
        <h1 className="sr-only">Flow</h1>
        <FlowLogo className="h-10" />
        <p className="mt-3 text-[15px] leading-relaxed text-muted-foreground">
          One permanent conversation. Send a thought, it stays — and quietly organizes itself.
        </p>

        <form onSubmit={handleSubmit} className="mt-10 space-y-4">
          <div className="space-y-2">
            <Label htmlFor="email">Email</Label>
            <Input
              id="email"
              type="email"
              autoComplete="email"
              required
              value={email}
              onChange={(e) => setEmail(e.target.value)}
            />
          </div>
          <div className="space-y-2">
            <Label htmlFor="password">Password</Label>
            <Input
              id="password"
              type="password"
              autoComplete={mode === "signup" ? "new-password" : "current-password"}
              required
              minLength={6}
              value={password}
              onChange={(e) => setPassword(e.target.value)}
            />
          </div>
          <Button type="submit" className="w-full" disabled={busy}>
            {mode === "signup" ? "Create account" : "Continue"}
          </Button>
        </form>

        <div className="my-6 flex items-center gap-3 text-xs uppercase tracking-widest text-muted-foreground">
          <span className="h-px flex-1 bg-border" />
          or
          <span className="h-px flex-1 bg-border" />
        </div>

        <Button variant="outline" className="w-full" onClick={handleGoogle} disabled={busy}>
          Continue with Google
        </Button>
        {waitingForBrowser ? (
          <p className="mt-3 text-sm text-muted-foreground" role="status">
            Finish signing in with your browser, then click Open Flow there.
          </p>
        ) : null}

        <button
          type="button"
          className="mt-8 text-sm text-muted-foreground underline-offset-4 hover:underline"
          onClick={() => setMode(mode === "signin" ? "signup" : "signin")}
        >
          {mode === "signin" ? "New here? Create an account" : "Already have an account? Sign in"}
        </button>
      </div>
    </main>
  );
}
