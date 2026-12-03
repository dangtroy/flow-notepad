import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { ensurePreferences, setSetting } from "./flow.server";
import { resolveNotepad } from "./notepads.server";
import { updatePadFromDoc } from "./pad.server";
import { htmlToText, sanitizeHtml } from "./rich-text";

/**
 * Doc mode keeps one working doc per notepad. It lives in the user's settings
 * (not as a note) so it never floods Stream and autosaves don't pile up history.
 */
type StoredDoc = { html: string; updatedAt: string };
type Docs = Record<string, StoredDoc>;

const MAX_HTML = 300_000;

type Db = Parameters<typeof ensurePreferences>[0];

async function readSettings(supabase: Db, userId: string) {
  const { data, error } = await supabase
    .from("user_preferences")
    .select("settings")
    .eq("user_id", userId)
    .maybeSingle();
  if (error) throw error;
  return ((data?.settings as Record<string, unknown> | null) ?? {}) as Record<string, unknown>;
}

export const getDoc = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input?: { notepadId?: string | null }) => ({
    notepadId: input?.notepadId ?? null,
  }))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const notepadId = await resolveNotepad(supabase, userId, data.notepadId);
    const settings = await readSettings(supabase, userId);
    const doc = ((settings["docs"] as Docs | undefined) ?? {})[notepadId] ?? null;
    const modes = (settings["notepadModes"] as Record<string, string> | undefined) ?? {};
    return {
      notepadId,
      html: doc?.html ?? "",
      updatedAt: doc?.updatedAt ?? null,
      // The Pad hasn't read the latest version yet (e.g. the tab closed mid-pause).
      needsSync: Boolean(
        doc?.html &&
        (((settings["docSyncedAt"] as Record<string, string> | undefined) ?? {})[notepadId] ?? "") <
          doc.updatedAt,
      ),
      mode: modes[notepadId] === "doc" ? ("doc" as const) : ("stream" as const),
    };
  });

export const saveDoc = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { notepadId?: string | null; html: string }) => ({
    notepadId: input?.notepadId ?? null,
    html: sanitizeHtml(String(input?.html ?? "")).slice(0, MAX_HTML),
  }))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const notepadId = await resolveNotepad(supabase, userId, data.notepadId);
    await ensurePreferences(supabase, userId);
    const updatedAt = new Date().toISOString();
    await setSetting(supabase, userId, ["docs", notepadId], { html: data.html, updatedAt });
    return { updatedAt, chars: htmlToText(data.html).length };
  });

/** Doc or Stream, remembered per notepad. */
export const setNotepadMode = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { notepadId?: string | null; mode: "doc" | "stream" }) => ({
    notepadId: input?.notepadId ?? null,
    mode: input?.mode === "doc" ? ("doc" as const) : ("stream" as const),
  }))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const notepadId = await resolveNotepad(supabase, userId, data.notepadId);
    await ensurePreferences(supabase, userId);
    await setSetting(supabase, userId, ["notepadModes", notepadId], data.mode);
    return { mode: data.mode };
  });

/** After a pause in typing: the whole doc as text, plus the lines that changed. */
export const syncPadFromDoc = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      notepadId?: string | null;
      text: string;
      added: string[];
      removed: string[];
      todos: string[];
    }) => {
      const lines = (value: unknown, max: number) =>
        Array.isArray(value) ? value.map((v) => String(v).slice(0, 1000)).slice(0, max) : [];
      return {
        notepadId: input?.notepadId ?? null,
        text: String(input?.text ?? "").slice(0, 20_000),
        added: lines(input?.added, 80),
        removed: lines(input?.removed, 80),
        todos: lines(input?.todos, 80),
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const notepadId = await resolveNotepad(supabase, userId, data.notepadId);
    const syncedAt = new Date().toISOString();
    const { update, closed } = await updatePadFromDoc(supabase as never, userId, notepadId, data);
    // Remember the Pad has read this version.
    await setSetting(supabase, userId, ["docSyncedAt", notepadId], syncedAt);
    return { update, closed };
  });
