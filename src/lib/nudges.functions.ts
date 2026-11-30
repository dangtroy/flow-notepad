import type { SupabaseClient } from "@supabase/supabase-js";
import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { resolveNotepad } from "./notepads.server";
import { actOnNudge, listOpenNudges, scanNotepad, type NudgeAction } from "./nudges.server";

type Loose = SupabaseClient;

/** Today's "Flow noticed": up to five, most important first. */
export const listNudges = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input?: { notepadId?: string | null; scan?: boolean }) => ({
    notepadId: input?.notepadId ?? null,
    scan: Boolean(input?.scan),
  }))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const loose = supabase as unknown as Loose;
    const notepadId = await resolveNotepad(supabase, userId, data.notepadId);
    // The daily scan also runs on demand when Today first opens.
    if (data.scan) await scanNotepad(loose, userId, notepadId).catch(() => 0);
    return { nudges: await listOpenNudges(loose, userId, notepadId) };
  });

export const respondToNudge = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: { id: string; action: NudgeAction; answer?: string; remindAt?: string | null }) => {
      if (!input?.id) throw new Error("Missing suggestion");
      if (!["accept", "answer", "snooze", "dismiss"].includes(input.action))
        throw new Error("Unknown action");
      return {
        id: input.id,
        action: input.action,
        answer: input.answer?.slice(0, 2000),
        remindAt: input.remindAt ?? null,
      };
    },
  )
  .handler(async ({ data, context }) => {
    await actOnNudge(context.supabase as unknown as Loose, context.userId, data);
    return { ok: true };
  });
