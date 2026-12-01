import type { SupabaseClient } from "@supabase/supabase-js";

import { embedText } from "./ai.server";
import {
  aliasCandidates,
  cadenceDays,
  glossaryFromEdits,
  nudgeAdjustments,
  peopleCandidates,
} from "./learning";

// Memory tables are newer than the generated types; these helpers use them untyped.
type Loose = SupabaseClient;

export type FeedbackKind =
  | "cleanup_edit"
  | "tag_added"
  | "tag_removed"
  | "suggestion_rejected"
  | "undo"
  | "nudge_dismissed"
  | "nudge_accepted"
  | "nudge_snoozed"
  | "nudge_answered";

/** Records one correction. Never throws: learning must not break the action. */
export async function logFeedback(
  supabase: unknown,
  userId: string,
  entry: {
    kind: FeedbackKind;
    conversationId?: string | null;
    messageId?: string | null;
    tagId?: string | null;
    before?: unknown;
    after?: unknown;
  },
): Promise<void> {
  try {
    await (supabase as Loose).from("ai_feedback").insert({
      user_id: userId,
      kind: entry.kind,
      conversation_id: entry.conversationId ?? null,
      message_id: entry.messageId ?? null,
      tag_id: entry.tagId ?? null,
      before: entry.before ?? null,
      after: entry.after ?? null,
    });
  } catch {
    // Feedback is best effort.
  }
}

/** Embeds a note and stores the vector. Silently skipped without an AI key. */
export async function embedMessage(
  supabase: unknown,
  userId: string,
  messageId: string,
): Promise<void> {
  const client = supabase as Loose;
  const { data } = await client
    .from("messages")
    .select("content")
    .eq("id", messageId)
    .eq("user_id", userId)
    .maybeSingle();
  const content = (data as { content?: string } | null)?.content?.trim();
  if (!content) return;
  const vector = await embedText(content);
  if (!vector) return;
  await client
    .from("messages")
    .update({ embedding: JSON.stringify(vector) })
    .eq("id", messageId)
    .eq("user_id", userId);
}

/** Nightly: embed up to `limit` notes that don't have a vector yet. */
export async function backfillEmbeddings(
  admin: Loose,
  userId: string,
  limit = 40,
): Promise<number> {
  const { data } = await admin
    .from("messages")
    .select("id")
    .eq("user_id", userId)
    .is("deleted_at", null)
    .is("embedding", null)
    .order("created_at", { ascending: false })
    .limit(limit);
  let done = 0;
  for (const row of (data ?? []) as Array<{ id: string }>) {
    try {
      await embedMessage(admin, userId, row.id);
      done += 1;
    } catch (error) {
      // A rate limit stops the batch (the next run picks up); any other
      // failure skips just this note so it can't block the rest.
      if (String(error).includes("429")) break;
    }
  }
  return done;
}

function textOf(value: unknown): string {
  if (typeof value === "string") return value;
  if (
    value &&
    typeof value === "object" &&
    typeof (value as { text?: unknown }).text === "string"
  ) {
    return (value as { text: string }).text;
  }
  return "";
}

const uniq = (values: string[], max: number) =>
  [...new Map(values.filter(Boolean).map((v) => [v.toLowerCase(), v])).values()].slice(0, max);

/**
 * Folds a user's unprocessed corrections into their memory:
 * - respelled words from cleanup edits and undos -> glossary
 * - clients the user tagged by hand -> aliases, people, cadence
 * - dismissed nudges -> more patience per client, or a pause for that kind
 */
export async function foldFeedback(admin: Loose, userId: string): Promise<{ processed: number }> {
  const { data: rows } = await admin
    .from("ai_feedback")
    .select("id, kind, conversation_id, tag_id, before, after")
    .eq("user_id", userId)
    .is("processed_at", null)
    .order("created_at", { ascending: true })
    .limit(500);
  const feedback = (rows ?? []) as Array<{
    id: string;
    kind: FeedbackKind;
    conversation_id: string | null;
    tag_id: string | null;
    before: unknown;
    after: unknown;
  }>;
  if (!feedback.length) return { processed: 0 };

  // 1. Glossary from respellings.
  const edits = feedback
    .filter((f) => f.kind === "cleanup_edit" || f.kind === "undo")
    .map((f) => ({ ai: textOf(f.before), user: textOf(f.after) }))
    .filter((e) => e.ai && e.user);
  for (const candidate of glossaryFromEdits(edits)) {
    const { data: existing } = await admin
      .from("glossary")
      .select("id, source, hits")
      .eq("user_id", userId)
      .ilike("term", candidate.term)
      .maybeSingle();
    const row = existing as { id: string; source: string; hits: number } | null;
    if (row?.source === "user") continue; // The user's own entry wins.
    if (row) {
      await admin
        .from("glossary")
        .update({
          expansion: candidate.expansion,
          hits: row.hits + 1,
          updated_at: new Date().toISOString(),
        })
        .eq("id", row.id);
    } else {
      await admin.from("glossary").insert({
        user_id: userId,
        term: candidate.term,
        expansion: candidate.expansion,
        kind: "shorthand",
        source: "learned",
      });
    }
  }

  // 2. Client profiles for clients the user tagged by hand.
  const touched = [
    ...new Set(feedback.filter((f) => f.kind === "tag_added" && f.tag_id).map((f) => f.tag_id!)),
  ];
  // Each client costs about 6 requests; 5 per run keeps the call under the
  // Worker's limit of 50. Any others are re-learned the next time they're tagged.
  for (const tagId of touched.slice(0, 5)) {
    const { data: tag } = await admin
      .from("tags")
      .select("id, name, conversation_id")
      .eq("id", tagId)
      .eq("user_id", userId)
      .maybeSingle();
    const tagRow = tag as { id: string; name: string; conversation_id: string } | null;
    if (!tagRow) continue;
    const { data: links } = await admin
      .from("message_tags")
      .select("message_id")
      .eq("tag_id", tagId)
      .limit(300);
    const ids = ((links ?? []) as Array<{ message_id: string }>).map((l) => l.message_id);
    if (!ids.length) continue;
    const { data: clientNotes } = await admin
      .from("messages")
      .select("content, created_at")
      .in("id", ids)
      .is("deleted_at", null);
    const { data: otherNotes } = await admin
      .from("messages")
      .select("content")
      .eq("user_id", userId)
      .eq("conversation_id", tagRow.conversation_id)
      .is("deleted_at", null)
      .not("id", "in", `(${ids.slice(0, 200).join(",")})`)
      .order("created_at", { ascending: false })
      .limit(200);
    const notes = (clientNotes ?? []) as Array<{ content: string; created_at: string }>;
    const aliases = aliasCandidates(
      tagRow.name,
      notes.map((n) => n.content),
      ((otherNotes ?? []) as Array<{ content: string }>).map((n) => n.content),
    );
    const people = peopleCandidates(
      tagRow.name,
      notes.map((n) => n.content),
    );
    const cadence = cadenceDays(notes.map((n) => n.created_at));

    const { data: profile } = await admin
      .from("client_profiles")
      .select("id, aliases, people, cadence_days")
      .eq("tag_id", tagId)
      .maybeSingle();
    const current = profile as {
      id: string;
      aliases: string[];
      people: string[];
      cadence_days: number | null;
    } | null;
    const next = {
      aliases: uniq([...(current?.aliases ?? []), ...aliases], 12),
      people: uniq([...(current?.people ?? []), ...people], 12),
      cadence_days: cadence ?? current?.cadence_days ?? null,
    };
    if (current) await admin.from("client_profiles").update(next).eq("id", current.id);
    else await admin.from("client_profiles").insert({ user_id: userId, tag_id: tagId, ...next });
  }

  // 3. Nudge dismissals: more patience, or a pause.
  const dismissals = feedback
    .filter((f) => f.kind === "nudge_dismissed")
    .map((f) => ({ kind: textOf(f.before) || "unknown", tagId: f.tag_id }));
  if (dismissals.length) {
    const { data: profiles } = await admin
      .from("client_profiles")
      .select("tag_id, linger_days")
      .eq("user_id", userId);
    const currentLinger = new Map(
      ((profiles ?? []) as Array<{ tag_id: string; linger_days: number | null }>).map((p) => [
        p.tag_id,
        p.linger_days ?? 14,
      ]),
    );
    const { linger, pauseKinds } = nudgeAdjustments(dismissals, currentLinger);
    for (const [tagId, days] of linger) {
      const { data: existing } = await admin
        .from("client_profiles")
        .select("id")
        .eq("tag_id", tagId)
        .maybeSingle();
      if (existing)
        await admin.from("client_profiles").update({ linger_days: days }).eq("tag_id", tagId);
      else
        await admin
          .from("client_profiles")
          .insert({ user_id: userId, tag_id: tagId, linger_days: days });
    }
    if (pauseKinds.length) {
      const { data: prefs } = await admin
        .from("user_preferences")
        .select("settings")
        .eq("user_id", userId)
        .maybeSingle();
      const settings = ((prefs as { settings?: Record<string, unknown> } | null)?.settings ??
        {}) as Record<string, unknown>;
      const paused = { ...((settings["nudgePause"] as Record<string, string>) ?? {}) };
      const until = new Date(Date.now() + 30 * 86_400_000).toISOString();
      for (const kind of pauseKinds) paused[kind] = until;
      await admin
        .from("user_preferences")
        .update({ settings: { ...settings, nudgePause: paused } })
        .eq("user_id", userId);
    }
  }

  await admin
    .from("ai_feedback")
    .update({ processed_at: new Date().toISOString() })
    .in(
      "id",
      feedback.map((f) => f.id),
    );
  return { processed: feedback.length };
}
