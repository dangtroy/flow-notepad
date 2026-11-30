import type { SupabaseClient } from "@supabase/supabase-js";

import { logFeedback } from "./learning.server";
import { addNightlyStep } from "./nightly.server";
import {
  duplicateTagNudges,
  duplicateTaskNudges,
  followUpNudge,
  lingeringNudges,
  missingDetailNudge,
  rankNudges,
  type NudgeDraft,
  type NudgePayload,
} from "./nudge-rules";
import { textToHtml } from "./rich-text";
import { normalizeTag } from "./tag-normalize";

type Loose = SupabaseClient;

export type Nudge = {
  id: string;
  kind: NudgeDraft["kind"];
  question: string;
  score: number;
  messageId: string | null;
  tagId: string | null;
  relatedIds: string[];
  payload: NudgePayload;
  snoozeUntil: string | null;
};

/** Stores drafts once each; a dismissed nudge's key blocks it from coming back. */
async function saveDrafts(
  client: Loose,
  userId: string,
  conversationId: string,
  drafts: NudgeDraft[],
) {
  if (!drafts.length) return 0;
  const { data } = await client
    .from("nudges")
    .upsert(
      drafts.map((d) => ({
        user_id: userId,
        conversation_id: conversationId,
        kind: d.kind,
        question: d.question,
        dedupe_key: d.dedupeKey,
        score: d.score,
        message_id: d.messageId ?? null,
        tag_id: d.tagId ?? null,
        related_ids: d.relatedIds ?? [],
        payload: d.payload ?? {},
      })),
      { onConflict: "user_id,dedupe_key", ignoreDuplicates: true },
    )
    .select("id");
  return (data ?? []).length;
}

async function taskTagIdsFor(client: Loose, userId: string, notepadId: string) {
  const { data: groups } = await client
    .from("tag_groups")
    .select("id, name")
    .eq("user_id", userId)
    .eq("conversation_id", notepadId);
  const ids = ((groups ?? []) as Array<{ id: string; name: string }>)
    .filter((g) => g.name.trim().toLowerCase() === "tasks")
    .map((g) => g.id);
  if (!ids.length) return new Set<string>();
  const { data: tags } = await client
    .from("tags")
    .select("id")
    .eq("user_id", userId)
    .in("group_id", ids);
  return new Set(((tags ?? []) as Array<{ id: string }>).map((t) => t.id));
}

/** Daily: lingering tasks, duplicate tasks, duplicate tags for one notepad. */
export async function scanNotepad(
  client: Loose,
  userId: string,
  notepadId: string,
): Promise<number> {
  const taskTags = await taskTagIdsFor(client, userId, notepadId);
  const [{ data: tagRows }, { data: groupRows }, { data: profiles }] = await Promise.all([
    client
      .from("tags")
      .select("id, name, group_id, message_tags(count)")
      .eq("user_id", userId)
      .eq("conversation_id", notepadId),
    client
      .from("tag_groups")
      .select("id, name")
      .eq("user_id", userId)
      .eq("conversation_id", notepadId),
    client.from("client_profiles").select("tag_id, linger_days").eq("user_id", userId),
  ]);
  const drafts: NudgeDraft[] = [];

  if (taskTags.size) {
    const { data: tasks } = await client
      .from("messages")
      .select(
        "id, content, updated_at, created_at, due_at, is_completed, message_tags!inner(tag_id), all_tags:message_tags(tag_id)",
      )
      .eq("user_id", userId)
      .eq("conversation_id", notepadId)
      .is("deleted_at", null)
      .eq("is_completed", false)
      .in("message_tags.tag_id", [...taskTags])
      .limit(400);
    const rows = (tasks ?? []) as Array<{
      id: string;
      content: string;
      updated_at: string;
      created_at: string;
      due_at: string | null;
      is_completed: boolean;
      all_tags: Array<{ tag_id: string }>;
    }>;
    const linger = new Map(
      ((profiles ?? []) as Array<{ tag_id: string; linger_days: number | null }>)
        .filter((p) => p.linger_days)
        .map((p) => [p.tag_id, p.linger_days!]),
    );
    drafts.push(
      ...lingeringNudges(
        rows.map((r) => ({
          id: r.id,
          content: r.content,
          updatedAt: r.updated_at,
          isCompleted: r.is_completed,
          clientTagIds: r.all_tags.map((t) => t.tag_id).filter((id) => !taskTags.has(id)),
        })),
        linger,
      ),
      ...duplicateTaskNudges(
        rows.map((r) => ({
          id: r.id,
          content: r.content,
          createdAt: r.created_at,
          dueAt: r.due_at,
          isCompleted: r.is_completed,
        })),
      ),
    );
  }

  drafts.push(
    ...duplicateTagNudges(
      (
        (tagRows ?? []) as Array<{
          id: string;
          name: string;
          group_id: string | null;
          message_tags: Array<{ count: number }>;
        }>
      )
        .filter((t) => !taskTags.has(t.id))
        .map((t) => ({
          id: t.id,
          name: t.name,
          groupId: t.group_id,
          messageCount: t.message_tags?.[0]?.count ?? 0,
        })),
      ((groupRows ?? []) as Array<{ id: string; name: string }>).filter(
        (g) => g.name.trim().toLowerCase() !== "tasks",
      ),
      normalizeTag,
    ),
  );
  return saveDrafts(client, userId, notepadId, drafts);
}

addNightlyStep(async (admin, userId) => {
  const { data } = await admin.from("conversations").select("id").eq("user_id", userId);
  let created = 0;
  for (const notepad of (data ?? []) as Array<{ id: string }>)
    created += await scanNotepad(admin, userId, notepad.id);
  return created;
});

/** On save: does this note need a follow-up answer, or a detail its kind usually has? */
export async function checkNoteOnSave(
  client: Loose,
  userId: string,
  messageId: string,
): Promise<void> {
  const { data } = await client
    .from("messages")
    .select("id, content, conversation_id, due_at, remind_at, embedding, parent_message_id")
    .eq("id", messageId)
    .eq("user_id", userId)
    .maybeSingle();
  const note = data as {
    id: string;
    content: string;
    conversation_id: string;
    due_at: string | null;
    remind_at: string | null;
    embedding: string | null;
    parent_message_id: string | null;
  } | null;
  if (!note || note.parent_message_id) return; // Replies are answers, not new loose ends.

  const { data: profiles } = await client
    .from("client_profiles")
    .select("people")
    .eq("user_id", userId);
  const { data: glossaryPeople } = await client
    .from("glossary")
    .select("expansion")
    .eq("user_id", userId)
    .eq("kind", "person");
  const knownPeople = [
    ...((profiles ?? []) as Array<{ people: string[] }>).flatMap((p) => p.people ?? []),
    ...((glossaryPeople ?? []) as Array<{ expansion: string }>).map((g) => g.expansion),
  ];

  const drafts: NudgeDraft[] = [];
  const followUp = followUpNudge(
    { id: note.id, content: note.content, dueAt: note.due_at, remindAt: note.remind_at },
    knownPeople,
  );
  if (followUp) drafts.push(followUp);

  if (note.embedding) {
    const { data: neighbours } = await client.rpc("match_messages", {
      query_embedding: note.embedding,
      p_conversation_id: note.conversation_id,
      match_count: 8,
      exclude_id: note.id,
    });
    const missing = missingDetailNudge(
      { id: note.id, content: note.content },
      (neighbours ?? []) as Array<{ content: string; similarity: number }>,
    );
    if (missing) drafts.push(missing);
  }
  await saveDrafts(client, userId, note.conversation_id, drafts);
}

/** Open nudges for Today, ranked, at most five; paused kinds and snoozes hidden. */
export async function listOpenNudges(
  client: Loose,
  userId: string,
  notepadId: string,
): Promise<Nudge[]> {
  const [{ data }, { data: prefs }] = await Promise.all([
    client
      .from("nudges")
      .select(
        "id, kind, question, score, message_id, tag_id, related_ids, payload, snooze_until, status",
      )
      .eq("user_id", userId)
      .eq("conversation_id", notepadId)
      .in("status", ["open", "snoozed"])
      .order("score", { ascending: false })
      .limit(40),
    client.from("user_preferences").select("settings").eq("user_id", userId).maybeSingle(),
  ]);
  const paused = (((prefs as { settings?: Record<string, unknown> } | null)?.settings ?? {})[
    "nudgePause"
  ] ?? {}) as Record<string, string>;
  const rows = ((data ?? []) as Array<Record<string, unknown>>).map((row) => ({
    id: String(row["id"]),
    kind: row["kind"] as Nudge["kind"],
    question: String(row["question"]),
    score: Number(row["score"]),
    messageId: (row["message_id"] as string | null) ?? null,
    tagId: (row["tag_id"] as string | null) ?? null,
    relatedIds: (row["related_ids"] as string[] | null) ?? [],
    payload: (row["payload"] as NudgePayload) ?? {},
    snoozeUntil: (row["snooze_until"] as string | null) ?? null,
  }));
  return rankNudges(rows, paused);
}

export type NudgeAction = "accept" | "answer" | "snooze" | "dismiss";

async function addReply(
  client: Loose,
  userId: string,
  parentId: string,
  text: string,
  remindAt: string | null,
) {
  const { data: parent } = await client
    .from("messages")
    .select("conversation_id")
    .eq("id", parentId)
    .eq("user_id", userId)
    .maybeSingle();
  const conversationId = (parent as { conversation_id: string } | null)?.conversation_id;
  if (!conversationId) throw new Error("That note no longer exists");
  const { error } = await client.from("messages").insert({
    user_id: userId,
    conversation_id: conversationId,
    parent_message_id: parentId,
    content: text,
    content_html: textToHtml(text),
    remind_at: remindAt,
  });
  if (error) throw error;
}

/** Accept / answer / snooze / dismiss. Every response teaches Flow (ai_feedback). */
export async function actOnNudge(
  client: Loose,
  userId: string,
  input: {
    id: string;
    action: NudgeAction;
    answer?: string | undefined;
    remindAt?: string | null | undefined;
  },
): Promise<void> {
  const { data } = await client
    .from("nudges")
    .select("*")
    .eq("id", input.id)
    .eq("user_id", userId)
    .maybeSingle();
  const nudge = data as {
    id: string;
    kind: Nudge["kind"];
    message_id: string | null;
    tag_id: string | null;
    related_ids: string[];
    payload: Record<string, unknown>;
    conversation_id: string;
  } | null;
  if (!nudge) throw new Error("That suggestion is gone");

  let status: string = "dismissed";
  let snoozeUntil: string | null = null;

  if (input.action === "snooze") {
    status = "snoozed";
    snoozeUntil = new Date(Date.now() + 7 * 86_400_000).toISOString();
  } else if (input.action === "answer") {
    const answer = (input.answer ?? "").trim();
    if (!answer || !nudge.message_id) throw new Error("Write an answer first");
    await addReply(client, userId, nudge.message_id, answer.slice(0, 2000), input.remindAt ?? null);
    status = "answered";
  } else if (input.action === "accept") {
    status = "accepted";
    if (nudge.kind === "lingering" && nudge.message_id) {
      await client
        .from("messages")
        .update({ is_completed: true, completed_at: new Date().toISOString() })
        .eq("id", nudge.message_id)
        .eq("user_id", userId);
    } else if (
      (nudge.kind === "duplicate_task" || nudge.kind === "conflicting_dates") &&
      nudge.message_id
    ) {
      // Merge: the newer copy is marked done and its text kept as a reply on the older one.
      for (const dupId of nudge.related_ids) {
        const { data: dup } = await client
          .from("messages")
          .select("content")
          .eq("id", dupId)
          .eq("user_id", userId)
          .maybeSingle();
        const text = (dup as { content: string } | null)?.content;
        if (text)
          await addReply(client, userId, nudge.message_id, `Merged duplicate: ${text}`, null);
        await client
          .from("messages")
          .update({ is_completed: true, completed_at: new Date().toISOString() })
          .eq("id", dupId)
          .eq("user_id", userId);
      }
    } else if (nudge.kind === "duplicate_tag" && nudge.tag_id) {
      if (nudge.payload["mode"] === "group" && typeof nudge.payload["groupId"] === "string") {
        await client
          .from("tags")
          .update({ group_id: nudge.payload["groupId"] })
          .eq("id", nudge.tag_id)
          .eq("user_id", userId);
      } else {
        // Merge tags: links move to the kept tag, then the empty duplicates go.
        for (const dupId of nudge.related_ids) {
          const { data: links } = await client
            .from("message_tags")
            .select("message_id, source, status")
            .eq("tag_id", dupId)
            .eq("user_id", userId);
          const rows = (
            (links ?? []) as Array<{ message_id: string; source: string; status: string }>
          ).map((l) => ({
            user_id: userId,
            message_id: l.message_id,
            tag_id: nudge.tag_id,
            source: l.source,
            status: l.status,
          }));
          if (rows.length)
            await client
              .from("message_tags")
              .upsert(rows, { onConflict: "message_id,tag_id", ignoreDuplicates: true });
          await client.from("message_tags").delete().eq("tag_id", dupId).eq("user_id", userId);
          await client.from("tags").delete().eq("id", dupId).eq("user_id", userId);
        }
      }
    }
  }

  await client
    .from("nudges")
    .update({
      status,
      snooze_until: snoozeUntil,
      resolved_at: status === "snoozed" ? null : new Date().toISOString(),
    })
    .eq("id", nudge.id)
    .eq("user_id", userId);

  const feedbackKind = (
    {
      accept: "nudge_accepted",
      answer: "nudge_answered",
      snooze: "nudge_snoozed",
      dismiss: "nudge_dismissed",
    } as const
  )[input.action];
  await logFeedback(client, userId, {
    kind: feedbackKind,
    conversationId: nudge.conversation_id,
    messageId: nudge.message_id,
    tagId: nudge.tag_id,
    before: nudge.kind,
  });
}
