import { createFileRoute } from "@tanstack/react-router";

/**
 * Email into Flow. The person's own Gmail (a small Apps Script in their
 * Google account, set up from Settings → Email to Flow) posts labelled
 * emails here with their private key: Authorization: Bearer flw_…
 */
export const Route = createFileRoute("/api/inbound/email")({
  server: {
    handlers: {
      POST: async ({ request }) => {
        const key = (request.headers.get("authorization") ?? "").replace(/^Bearer\s+/i, "").trim();
        const { supabaseAdmin } = await import("@/integrations/supabase/client.server");
        const { userForKey, ingestEmail } = await import("@/lib/inbound.server");
        const { validateInbound } = await import("@/lib/inbound-rules");

        const userId = key ? await userForKey(supabaseAdmin as never, key) : null;
        if (!userId) return Response.json({ error: "Unknown key" }, { status: 401 });

        const email = validateInbound(await request.json().catch(() => null));
        if (!email)
          return Response.json({ error: "Expected id, subject and text" }, { status: 400 });

        const result = await ingestEmail(supabaseAdmin as never, userId, email);
        if (result.status === "limited") {
          return Response.json({ error: "Too many emails this hour" }, { status: 429 });
        }
        return Response.json(result);
      },
    },
  },
});
