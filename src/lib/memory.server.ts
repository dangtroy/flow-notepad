import type { SupabaseClient } from "@supabase/supabase-js";
import type { Database } from "@/integrations/supabase/types";

import { embedText } from "./ai.server";
import { isClientTag } from "./outline";

type Client = SupabaseClient<Database>;
// The memory tables are newer than the generated types; read them untyped.
type Loose = SupabaseClient;

export type MemoryClient = {
  tagId: string;
  name: string;
  color: string | null;
  aliases: string[];
  people: string[];
  products: string[];
  recurringTasks: string[];
  cadenceDays: number | null;
  lingerDays: number | null;
  notes: string;
};

export type GlossaryEntry = {
  id: string;
  term: string;
  expansion: string;
  kind: "client" | "person" | "shorthand";
  tagId: string | null;
  source: "learned" | "user";
};

export type MemoryContext = { clients: MemoryClient[]; glossary: GlossaryEntry[] };

/** Everything Flow knows about the user's clients and shorthand, for prompts. */
export async function loadMemoryContext(
  supabase: Client,
  userId: string,
  notepadId: string,
): Promise<MemoryContext> {
  const loose = supabase as unknown as Loose;
  const [tagsRes, groupsRes, profilesRes, glossaryRes] = await Promise.all([
    supabase
      .from("tags")
      .select("id, name, color, is_client, group_id, message_tags(count)")
      .eq("user_id", userId)
      .eq("conversation_id", notepadId),
    supabase
      .from("tag_groups")
      .select("id, name")
      .eq("user_id", userId)
      .eq("conversation_id", notepadId),
    loose
      .from("client_profiles")
      .select(
        "tag_id, aliases, people, products, recurring_tasks, cadence_days, linger_days, notes",
      )
      .eq("user_id", userId),
    loose
      .from("glossary")
      .select("id, term, expansion, kind, tag_id, source")
      .eq("user_id", userId)
      .order("hits", { ascending: false })
      .limit(200),
  ]);

  const taskGroupIds = new Set(
    (groupsRes.data ?? []).filter((g) => g.name.trim().toLowerCase() === "tasks").map((g) => g.id),
  );
  const profiles = new Map<string, Record<string, unknown>>(
    ((profilesRes.error ? [] : profilesRes.data) ?? []).map((row: Record<string, unknown>) => [
      String(row["tag_id"]),
      row,
    ]),
  );
  const list = (value: unknown) =>
    Array.isArray(value) ? value.filter((v): v is string => typeof v === "string") : [];

  const clients: MemoryClient[] = (tagsRes.data ?? [])
    .filter((tag) => {
      const count =
        (tag.message_tags as unknown as Array<{ count: number }> | null)?.[0]?.count ?? 0;
      return isClientTag(
        { is_client: tag.is_client, group_id: tag.group_id, message_count: count },
        taskGroupIds,
      );
    })
    .map((tag) => {
      const profile = profiles.get(tag.id) ?? {};
      return {
        tagId: tag.id,
        name: tag.name,
        color: tag.color,
        aliases: list(profile["aliases"]),
        people: list(profile["people"]),
        products: list(profile["products"]),
        recurringTasks: list(profile["recurring_tasks"]),
        cadenceDays: (profile["cadence_days"] as number | null) ?? null,
        lingerDays: (profile["linger_days"] as number | null) ?? null,
        notes: String(profile["notes"] ?? ""),
      };
    });

  const glossary: GlossaryEntry[] = ((glossaryRes.error ? [] : glossaryRes.data) ?? []).map(
    (row: Record<string, unknown>) => ({
      id: String(row["id"]),
      term: String(row["term"]),
      expansion: String(row["expansion"]),
      kind: (row["kind"] as GlossaryEntry["kind"]) ?? "shorthand",
      tagId: (row["tag_id"] as string | null) ?? null,
      source: (row["source"] as GlossaryEntry["source"]) ?? "learned",
    }),
  );

  return { clients, glossary };
}

export type SimilarNote = { id: string; content: string; similarity: number; createdAt: string };

const STOP = new Set([
  "the",
  "and",
  "for",
  "with",
  "that",
  "this",
  "need",
  "have",
  "from",
  "about",
  "they",
  "what",
  "will",
  "just",
]);

/**
 * The past notes most like `text`. Uses stored embeddings (pgvector) when
 * they exist; otherwise falls back to notes sharing the rarest words.
 */
export async function findSimilarNotes(
  supabase: Client,
  userId: string,
  notepadId: string,
  text: string,
  k = 6,
): Promise<SimilarNote[]> {
  const loose = supabase as unknown as Loose;
  try {
    const vector = await embedText(text);
    if (vector) {
      const { data, error } = await loose.rpc("match_messages", {
        query_embedding: JSON.stringify(vector),
        p_conversation_id: notepadId,
        match_count: k,
      });
      if (!error && Array.isArray(data) && data.length) {
        return (
          data as Array<{ id: string; content: string; similarity: number; created_at: string }>
        ).map((row) => ({
          id: row.id,
          content: row.content,
          similarity: row.similarity,
          createdAt: row.created_at,
        }));
      }
    }
  } catch {
    // Embeddings unavailable: fall through to word matching.
  }

  const words = [...new Set(text.toLowerCase().match(/[\p{L}\p{N}]{4,}/gu) ?? [])]
    .filter((w) => !STOP.has(w))
    .sort((a, b) => b.length - a.length)
    .slice(0, 4);
  if (!words.length) return [];
  const { data } = await supabase
    .from("messages")
    .select("id, content, created_at")
    .eq("user_id", userId)
    .eq("conversation_id", notepadId)
    .is("deleted_at", null)
    .or(words.map((w) => `content.ilike.%${w.replace(/[%_,()]/g, "")}%`).join(","))
    .order("created_at", { ascending: false })
    .limit(k);
  return (data ?? []).map((row) => ({
    id: row.id,
    content: row.content,
    similarity: 0,
    createdAt: row.created_at,
  }));
}
