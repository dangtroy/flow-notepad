import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

import { chatCompletion } from "./ai.server";
import { findSimilarNotes } from "./memory.server";

type Client = SupabaseClient<Database>;
type Loose = SupabaseClient;

export type AskTurn = { role: "user" | "assistant"; content: string };
export type AskSource = { id: string; content: string; createdAt: string };
export type AskAnswer = { answer: string; sources: AskSource[] };

type Note = { id: string; content: string; created_at: string; tags: string[] };

const MAX_NOTES = 70;

/** Notes worth reading for this question: similar ones, recent ones, and (when scoped) the client's. */
async function gatherNotes(
  supabase: Client,
  userId: string,
  notepadId: string,
  question: string,
  tagId: string | null,
): Promise<Note[]> {
  const db = supabase as unknown as Loose;
  const recentQuery = tagId
    ? db
        .from("messages")
        .select(
          "id, content, created_at, message_tags!inner(tag_id), all_tags:message_tags(tags(name))",
        )
        .eq("user_id", userId)
        .eq("conversation_id", notepadId)
        .is("deleted_at", null)
        .eq("message_tags.tag_id", tagId)
        .order("created_at", { ascending: false })
        .limit(60)
    : db
        .from("messages")
        .select("id, content, created_at, all_tags:message_tags(tags(name))")
        .eq("user_id", userId)
        .eq("conversation_id", notepadId)
        .is("deleted_at", null)
        .order("created_at", { ascending: false })
        .limit(40);

  const [recent, similar] = await Promise.all([
    recentQuery,
    tagId
      ? Promise.resolve([])
      : findSimilarNotes(supabase, userId, notepadId, question, 20).catch(() => []),
  ]);

  const byId = new Map<string, Note>();
  type Row = {
    id: string;
    content: string;
    created_at: string;
    all_tags?: Array<{ tags: { name: string } | null }> | null;
  };
  for (const row of (recent.data as Row[] | null) ?? []) {
    byId.set(row.id, {
      id: row.id,
      content: row.content,
      created_at: row.created_at,
      tags: (row.all_tags ?? []).map((t) => t.tags?.name).filter((n): n is string => Boolean(n)),
    });
  }
  for (const note of similar) {
    if (!byId.has(note.id)) {
      byId.set(note.id, {
        id: note.id,
        content: note.content,
        created_at: note.createdAt,
        tags: [],
      });
    }
  }
  return [...byId.values()]
    .filter((n) => n.content.trim())
    .sort((a, b) => b.created_at.localeCompare(a.created_at))
    .slice(0, MAX_NOTES);
}

async function gatherContext(supabase: Client, userId: string, notepadId: string) {
  const db = supabase as unknown as Loose;
  const [tasks, pad] = await Promise.all([
    db
      .from("task_messages")
      .select("id, content, due_at, metadata")
      .eq("user_id", userId)
      .eq("conversation_id", notepadId)
      .eq("is_completed", false)
      .order("due_at", { ascending: true, nullsFirst: false })
      .limit(40),
    db
      .from("pad_items")
      .select("section, body")
      .eq("user_id", userId)
      .eq("conversation_id", notepadId)
      .eq("status", "open")
      .in("section", ["now", "questions", "about"])
      .limit(60),
  ]);
  const openTasks = (
    (tasks.data as Array<{
      id: string;
      content: string;
      due_at: string | null;
      metadata: unknown;
    }> | null) ?? []
  ).map((t) => {
    const label = (t.metadata as Record<string, unknown> | null)?.["task_label"];
    return {
      id: t.id,
      text: (typeof label === "string" && label.trim() ? label : t.content).slice(0, 160),
      due: t.due_at ? t.due_at.slice(0, 10) : null,
    };
  });
  const padLines = ((pad.data as Array<{ section: string; body: string }> | null) ?? []).map(
    (p) => `${p.section}: ${p.body}`,
  );
  return { openTasks, padLines };
}

const SYSTEM = `You are Flow, answering questions about the person's own notes. You work for someone who runs online stores for many clients.

Rules:
- Answer only from the notes, tasks and pad lines given. If they don't say, say you don't see it in their notes. Never invent names, dates, numbers or facts.
- Be brief and concrete: one direct sentence first, then at most 8 short bullets, under about 150 words unless asked for more detail. No preamble, no restating the question.
- Pad lines are background only: never cite them and never write [Pad].
- After each fact, cite the notes it came from like [n3] or [n3][n7]. Tasks are notes too and have their own n-ids.
- Keep order numbers, amounts and links exactly as written.
- Today is {today}. Use dates to say what's overdue or coming up.`;

/** Answers a question from the person's notes, with the notes it relied on. */
export async function askFlow(
  supabase: Client,
  userId: string,
  notepadId: string,
  input: { question: string; tagId: string | null; tagName: string | null; history: AskTurn[] },
): Promise<AskAnswer> {
  const [notes, context] = await Promise.all([
    gatherNotes(supabase, userId, notepadId, input.question, input.tagId),
    gatherContext(supabase, userId, notepadId),
  ]);

  // Short ids keep the prompt small and the citations easy to check.
  const short = new Map<string, string>();
  const real = new Map<
    string,
    Note | { id: string; content: string; created_at: string; tags: string[] }
  >();
  let i = 0;
  const label = (note: { id: string; content: string; created_at: string; tags: string[] }) => {
    const existing = short.get(note.id);
    if (existing) return existing;
    const key = `n${++i}`;
    short.set(note.id, key);
    real.set(key, note);
    return key;
  };
  const noteLines = notes.map(
    (n) =>
      `[${label(n)}] ${n.created_at.slice(0, 10)}${n.tags.length ? ` (${n.tags.join(", ")})` : ""}: ${n.content.slice(0, 500)}`,
  );
  const taskLines = context.openTasks.map(
    (t) =>
      `[${label({ id: t.id, content: t.text, created_at: "", tags: [] })}] ${t.text}${t.due ? ` — due ${t.due}` : ""}`,
  );

  const today = new Date().toISOString().slice(0, 10);
  const scope = input.tagName
    ? `\nThe person is asking about the client "${input.tagName}" only.`
    : "";
  const contextBlock = [
    `NOTES (newest first):\n${noteLines.join("\n") || "(none)"}`,
    `OPEN TASKS:\n${taskLines.join("\n") || "(none)"}`,
    `PAD (Flow's summary of them):\n${context.padLines.join("\n") || "(empty)"}`,
  ].join("\n\n");

  const history = input.history.slice(-6).map((turn) => ({
    role: turn.role,
    content: turn.content.slice(0, 2000),
  }));

  const answer = await chatCompletion(
    [
      { role: "system", content: SYSTEM.replace("{today}", today) + scope },
      { role: "user", content: contextBlock },
      { role: "assistant", content: "I have your notes. What would you like to know?" },
      ...history,
      { role: "user", content: input.question.slice(0, 2000) },
    ],
    { tier: "smart", timeoutMs: 40_000 },
  );

  const cited = [...new Set(answer.match(/\[n\d+\]/g) ?? [])].map((m) => m.slice(1, -1));
  const sources: AskSource[] = [];
  for (const key of cited) {
    const note = real.get(key);
    if (note && !sources.some((s) => s.id === note.id)) {
      const full = notes.find((n) => n.id === note.id);
      sources.push({
        id: note.id,
        content: (full?.content ?? note.content).slice(0, 400),
        createdAt: full?.created_at ?? note.created_at,
      });
    }
  }
  // Swap the model's short ids for stable source numbers the page can link: [n7] -> [2].
  let text = answer.trim().replace(/\s*\[pad\]/gi, "");
  for (const key of cited) {
    const note = real.get(key);
    const index = note ? sources.findIndex((s) => s.id === note.id) : -1;
    text = text.split(`[${key}]`).join(index >= 0 ? `[${index + 1}]` : "");
  }
  return { answer: text, sources };
}
