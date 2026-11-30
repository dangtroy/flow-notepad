import { createFileRoute } from "@tanstack/react-router";

/** Constant-time comparison, so the secret can't be guessed byte by byte. */
function sameSecret(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

/**
 * Called once a day by Supabase (pg_cron + pg_net) with the shared secret in
 * the x-flow-cron header. Folds corrections into memory, backfills
 * embeddings and refreshes nudges for every user.
 */
export const Route = createFileRoute("/api/internal/nightly")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const expected = process.env["NIGHTLY_SECRET"] ?? "";
        if (!sameSecret(request.headers.get("x-flow-cron") ?? "", expected)) {
          return new Response("Not found", { status: 404 });
        }
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { runNightly } = await import("@/lib/nightly.server");
        // Registers the nudge scan as a nightly step.
        await import("@/lib/nudges.server");
        const report = await runNightly(supabaseAdmin as never);
        return Response.json(report);
      },
    },
  },
});
