import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { resolveNotepad } from "./notepads.server";
import { loadClientsOutline, loadUnreadLinks } from "./views.server";

/** The Clients page: one outline section per client tag. */
export const getClientsOutline = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input?: { notepadId?: string | null }) => ({
    notepadId: input?.notepadId ?? null,
  }))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const notepadId = await resolveNotepad(supabase, userId, data.notepadId);
    return { notepadId, sections: await loadClientsOutline(supabase, userId, notepadId) };
  });

/** Today's "Saved links" card: links not yet opened from Flow. */
export const getUnreadLinks = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input?: { notepadId?: string | null }) => ({
    notepadId: input?.notepadId ?? null,
  }))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const notepadId = await resolveNotepad(supabase, userId, data.notepadId);
    return { links: await loadUnreadLinks(supabase, userId, notepadId) };
  });

/** Opening a link card marks it read, so it leaves the Saved links card. */
export const markLinkOpened = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string }) => {
    if (!input?.id) throw new Error("Missing note");
    return { id: input.id };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { error } = await supabase
      .from("messages")
      .update({ link_opened_at: new Date().toISOString() })
      .eq("id", data.id)
      .eq("user_id", userId);
    if (error) throw error;
    return { ok: true };
  });

/** Settings: mark a tag as a client (or not), overriding the automatic choice. */
export const setTagIsClient = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { tagId: string; isClient: boolean | null }) => {
    if (!input?.tagId) throw new Error("Missing tag");
    return { tagId: input.tagId, isClient: input.isClient };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const { error } = await supabase
      .from("tags")
      .update({ is_client: data.isClient })
      .eq("id", data.tagId)
      .eq("user_id", userId);
    if (error) throw error;
    return { ok: true };
  });
