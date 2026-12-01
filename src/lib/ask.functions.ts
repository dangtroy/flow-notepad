import { createServerFn } from "@tanstack/react-start";
import { requireSupabaseAuth } from "@/integrations/supabase/auth-middleware";

import { askFlow, type AskTurn } from "./ask.server";
import { resolveNotepad } from "./notepads.server";

/** Ask Flow: a question about your notes, answered with the notes it used. */
export const askFlowFn = createServerFn({ method: "POST" })
  .middleware([requireSupabaseAuth])
  .inputValidator(
    (input: {
      question: string;
      notepadId?: string | null;
      tagId?: string | null;
      tagName?: string | null;
      history?: AskTurn[];
    }) => {
      const question = typeof input?.question === "string" ? input.question.trim() : "";
      if (!question) throw new Error("Ask a question first");
      const history = Array.isArray(input.history)
        ? input.history
            .filter(
              (turn): turn is AskTurn =>
                Boolean(turn) &&
                (turn.role === "user" || turn.role === "assistant") &&
                typeof turn.content === "string",
            )
            .slice(-6)
        : [];
      return {
        question: question.slice(0, 2000),
        notepadId: input.notepadId ?? null,
        tagId: input.tagId ?? null,
        tagName: input.tagName ?? null,
        history,
      };
    },
  )
  .handler(async ({ data, context }) => {
    const { supabase, userId } = context;
    const notepadId = await resolveNotepad(supabase, userId, data.notepadId);
    return askFlow(supabase, userId, notepadId, {
      question: data.question,
      tagId: data.tagId,
      tagName: data.tagName,
      history: data.history,
    });
  });
