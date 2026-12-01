import { createFileRoute } from "@tanstack/react-router";

/** Constant-time comparison, so the secret can't be guessed byte by byte. */
function sameSecret(a: string, b: string) {
  if (!a || !b || a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}

const TASKS = new Set(["fold", "embed", "nudges", "pad"]);
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Background work, called by Supabase (pg_cron + pg_net) with the shared
 * secret in the x-flow-cron header and {"userId", "task"} in the body.
 * Tasks: fold (learn from corrections), embed (10 notes), nudges (scan),
 * pad (tidy the living pad).
 */
export const Route = createFileRoute("/api/internal/nightly")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const expected = process.env["NIGHTLY_SECRET"] ?? "";
        if (!sameSecret(request.headers.get("x-flow-cron") ?? "", expected)) {
          return new Response("Not found", { status: 404 });
        }
        const body = (await request.json().catch(() => ({}))) as { userId?: string; task?: string };
        if (!body.userId || !UUID.test(body.userId) || !body.task || !TASKS.has(body.task)) {
          return Response.json(
            { error: "userId and task (fold, embed, nudges, pad) are required" },
            { status: 400 },
          );
        }
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { runTask } = await import("@/lib/nightly.server");
        // Registers the nudge scan as a step.
        await import("@/lib/nudges.server");
        const done = await runTask(supabaseAdmin as never, body.userId, body.task as never);
        return Response.json({ userId: body.userId, task: body.task, done });
      },
    },
  },
});
