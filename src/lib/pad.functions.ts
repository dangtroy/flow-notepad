import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { resolveNotepad } from "./notepads.server";
import { LIST_SECTIONS, type ListSection } from "./pad-rules";
import {
  addPadItem,
  editPadItem,
  loadPad,
  rebuildPad,
  undoPadUpdate,
  updatePadFromNote,
} from "./pad.server";

const STATUSES = new Set(["open", "done", "dismissed"]);

export const getPad = createServerFn({ method: "GET" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input?: { notepadId?: string | null }) => ({
    notepadId: input?.notepadId ?? null,
  }))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const notepadId = await resolveNotepad(supabase, userId, data.notepadId);
    return { notepadId, ...(await loadPad(supabase as never, userId, notepadId)) };
  });

/** Called after a note is saved and organised. Returns the change set, if any. */
export const updatePadFromNoteFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string }) => {
    if (!input?.id) throw new Error("Missing note");
    return { id: input.id };
  })
  .handler(async ({ data, context }) => {
    const update = await updatePadFromNote(context.supabase as never, context.userId, data.id);
    return { update };
  });

export const rebuildPadFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input?: { notepadId?: string | null }) => ({
    notepadId: input?.notepadId ?? null,
  }))
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const notepadId = await resolveNotepad(supabase, userId, data.notepadId);
    const update = await rebuildPad(supabase as never, userId, notepadId);
    return { update };
  });

export const undoPadUpdateFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator((input: { id: string }) => {
    if (!input?.id) throw new Error("Missing update");
    return { id: input.id };
  })
  .handler(async ({ data, context }) =>
    undoPadUpdate(context.supabase as never, context.userId, data.id),
  );

export const editPadItemFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: { id: string; body?: string; status?: "open" | "done" | "dismissed" }) => {
      if (!input?.id) throw new Error("Missing line");
      if (input.status && !STATUSES.has(input.status)) throw new Error("Unknown status");
      return {
        id: input.id,
        body: typeof input.body === "string" ? input.body : undefined,
        status: input.status,
      };
    },
  )
  .handler(async ({ data, context }) =>
    editPadItem(context.supabase as never, context.userId, {
      id: data.id,
      ...(data.body !== undefined ? { body: data.body } : {}),
      ...(data.status ? { status: data.status } : {}),
    }),
  );

export const addPadItemFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: { notepadId?: string | null; section: ListSection | "now"; body: string }) => {
      if (
        input?.section !== "now" &&
        !(LIST_SECTIONS as readonly string[]).includes(input?.section)
      ) {
        throw new Error("Unknown section");
      }
      if (typeof input.body !== "string" || !input.body.trim())
        throw new Error("A line can't be empty");
      return { notepadId: input.notepadId ?? null, section: input.section, body: input.body };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const notepadId = await resolveNotepad(supabase, userId, data.notepadId);
    return addPadItem(supabase as never, userId, notepadId, {
      section: data.section,
      body: data.body,
    });
  });
