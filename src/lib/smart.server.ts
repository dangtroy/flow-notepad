import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

import { chatCompletion, parseJsonObject } from "./ai.server";
import { normalizeSmartNotes, type SmartNote } from "./cleanup-modes";
import { loadMemoryContext, findSimilarNotes } from "./memory.server";
import { normalizeTag } from "./tag-normalize";

type Client = SupabaseClient<Database>;

export type SmartResult = {
  notes: Array<SmartNote & { tagIds: string[] }>;
};

/**
 * Smart cleanup: one call to the stronger model, on send only. It sees the
 * user's clients (with aliases), their shorthand glossary and a few similar
 * past notes, and returns the draft restructured into separate notes.
 */
export async function smartCleanup(
  supabase: Client,
  userId: string,
  notepadId: string,
  text: string,
  timeZone: string,
): Promise<SmartResult> {
  const [memory, similar] = await Promise.all([
    loadMemoryContext(supabase, userId, notepadId),
    findSimilarNotes(supabase, userId, notepadId, text, 6),
  ]);

  const localNow = new Date().toLocaleString("en-US", {
    timeZone,
    weekday: "long",
    year: "numeric",
    month: "long",
    day: "numeric",
    hour: "numeric",
    minute: "2-digit",
  });

  const clientLines = memory.clients
    .map((c) => {
      const extra = [
        c.aliases.length ? `aliases: ${c.aliases.join(", ")}` : "",
        c.people.length ? `people: ${c.people.join(", ")}` : "",
        c.products.length ? `products: ${c.products.join(", ")}` : "",
      ]
        .filter(Boolean)
        .join("; ");
      return `- ${c.name}${extra ? ` (${extra})` : ""}`;
    })
    .join("\n");
  const glossaryLines = memory.glossary.map((g) => `- "${g.term}" means ${g.expansion}`).join("\n");
  const similarLines = similar.map((note) => `- ${note.content.slice(0, 240)}`).join("\n");

  const system = [
    "You turn one fast, messy jot into clean notes for a personal notes app. The writer types quickly; your job is structure, not rewriting their meaning.",
    "Rules:",
    "- Never invent facts, names, dates or tasks that aren't in the jot. Never drop a detail: every URL, number, order number, code, amount and name must appear in some output note, unchanged.",
    "- Split the jot into separate notes only where it holds clearly separate thoughts. Lines about the same client stay together in one note.",
    "- A line that is something the writer must do becomes its own note with is_task true, written as a short imperative.",
    "- Fix spelling, capitals and punctuation. Keep the writer's voice; don't make it formal.",
    "- Expand shorthand ONLY using the clients, aliases and glossary below. If unsure, leave the word as written.",
    "- clients: names from the client list below that the note is about. Use the exact client name. Empty if none.",
    "- due_at: ISO 8601 with offset, only when the jot states a time or date. Resolve relative dates against the current time below. due_is_fuzzy true for vague ones ('next week', 'soon').",
    "- entities: people, amounts (with currency), order_numbers, codes (promo codes, SKUs).",
    `Current time for the writer: ${localNow} (${timeZone}).`,
    "Clients:",
    clientLines || "(none yet)",
    "Glossary (the writer's shorthand):",
    glossaryLines || "(none yet)",
    "Similar past notes, for context only (do not copy them):",
    similarLines || "(none)",
    'Respond with JSON only: {"notes":[{"text":"...","is_task":false,"due_at":null,"due_is_fuzzy":false,"clients":[],"entities":{"people":[],"amounts":[],"order_numbers":[],"codes":[]}}]}',
  ].join("\n");

  const reply = await chatCompletion(
    [
      { role: "system", content: system },
      { role: "user", content: text.slice(0, 6000) },
    ],
    { tier: "smart", timeoutMs: 25_000 },
  );

  const notes = normalizeSmartNotes(parseJsonObject(reply), text);

  // Client names -> tag ids, through names, aliases and glossary terms.
  const byName = new Map<string, string>();
  for (const client of memory.clients) {
    byName.set(normalizeTag(client.name), client.tagId);
    for (const alias of client.aliases) byName.set(normalizeTag(alias), client.tagId);
  }
  for (const entry of memory.glossary) {
    if (entry.tagId) byName.set(normalizeTag(entry.term), entry.tagId);
  }

  return {
    notes: notes.map((note) => {
      const tagIds = [
        ...new Set(
          note.clients.map((name) => byName.get(normalizeTag(name))).filter(Boolean) as string[],
        ),
      ];
      const nameById = new Map(memory.clients.map((c) => [c.tagId, c.name]));
      return {
        ...note,
        clients: tagIds.map((id) => nameById.get(id) ?? "").filter(Boolean),
        tagIds,
      };
    }),
  };
}
