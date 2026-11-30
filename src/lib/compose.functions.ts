import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { loadMemoryContext } from "./memory.server";
import { resolveNotepad } from "./notepads.server";
import { htmlToText, isEmptyDocument, sanitizeHtml } from "./rich-text";
import { smartCleanup } from "./smart.server";

/** Smart mode: restructure a draft into notes. Called on send, never per keystroke. */
export const smartCleanupNote = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { html: string; notepadId?: string | null; timeZone?: string }) => {
    const html = sanitizeHtml(input?.html ?? "");
    if (!html || isEmptyDocument(html)) throw new Error("Nothing to clean up");
    let timeZone = "UTC";
    try {
      timeZone = new Intl.DateTimeFormat("en-US", {
        timeZone: input?.timeZone || "UTC",
      }).resolvedOptions().timeZone;
    } catch {
      // Unknown zone name: stay on UTC.
    }
    return { text: htmlToText(html).slice(0, 6000), notepadId: input?.notepadId ?? null, timeZone };
  })
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const notepadId = await resolveNotepad(supabase, userId, data.notepadId);
    return smartCleanup(supabase, userId, notepadId, data.text, data.timeZone);
  });

/** Words that point at a client, for the composer's live "lands on" hint. */
export const getHintTerms = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input?: { notepadId?: string | null }) => ({
    notepadId: input?.notepadId ?? null,
  }))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const notepadId = await resolveNotepad(supabase, userId, data.notepadId);
    const memory = await loadMemoryContext(supabase, userId, notepadId);
    const nameById = new Map(memory.clients.map((c) => [c.tagId, c.name]));
    const terms: Array<{ term: string; label: string }> = [];
    for (const client of memory.clients) {
      terms.push({ term: client.name, label: client.name });
      for (const alias of client.aliases) terms.push({ term: alias, label: client.name });
    }
    for (const entry of memory.glossary) {
      const label = entry.tagId ? nameById.get(entry.tagId) : null;
      if (label) terms.push({ term: entry.term, label });
    }
    return { terms };
  });
